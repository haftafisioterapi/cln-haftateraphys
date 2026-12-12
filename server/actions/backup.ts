'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { appSettings, auditLogs, backupJobs, backupRestores, backupSchedules } from '@/db/schema';
import { requireSession } from '@/lib/auth/require-session';
import { createAuditLog } from '@/lib/audit';
import { hasPermission, PERMISSIONS, type Permission } from '@/lib/permissions';
import { getIpAddress } from '@/lib/ip';
import { consumeRateLimit } from '@/lib/security/rate-limit';
import { createPresignedGetUrl, iterateObjects } from '@/lib/storage/r2';
import {
  readBackupR2Config,
  readDocumentR2Config,
  getDirectDatabaseUrl,
  isBackupWorkerConfigured,
} from '@/lib/backup/config';
import { describeDatabaseTarget } from '@/lib/backup/postgres';
import { sanitizeBackupError } from '@/lib/backup/errors';
import { dispatchBackupWorker } from '@/lib/backup/dispatch';
import { createBackupJob, getBackupJob, requestCancel } from '@/lib/backup/jobs';
import { deleteBackupObjects, loadManifest } from '@/lib/backup/storage';
import { getBackupJobDetail, getBackupHistory } from '@/server/queries/backup';
import { computeNextRun, getScheduleById, runBackupScheduler } from '@/lib/backup/scheduler';
import {
  applyRetentionPolicy,
  loadRetentionPolicy,
  normalizePolicy,
  type RetentionApplyResult,
  type BackupRetentionPolicy,
} from '@/lib/backup/retention';
import { notifyBackupOperators } from '@/lib/backup/notifications';
import {
  createBackupSchema,
  deleteBackupSchema,
  downloadBackupSchema,
  exportHistorySchema,
  jobIdSchema,
  restoreDecisionSchema,
  restoreRequestSchema,
  retentionPolicySchema,
  retryBackupSchema,
  runRetentionSchema,
  saveScheduleSchema,
  toggleScheduleSchema,
} from '@/lib/validators/backup';

export type BackupActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string; code?: string };

const BACKUP_PATH = '/dashboard/backup-recovery';
const SCHEDULE_CONFLICT = {
  ok: false,
  code: 'SCHEDULE_CHANGED',
  error: 'Jadwal telah berubah. Coba lagi setelah dimuat ulang.',
} as const;

function sessionAgeMinutes(session: unknown): number | null {
  const root = session as { session?: { createdAt?: Date | string } } | null;
  const createdAt = root?.session?.createdAt;
  if (!createdAt) return null;
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return (Date.now() - date.getTime()) / 60_000;
}

async function authorizeBackup(permission: Permission) {
  const { session, role } = await requireSession({ redirectToLogin: false });
  if (!hasPermission(role, permission)) {
    await createAuditLog({
      action: 'backup.unauthorized',
      targetType: 'backup',
      userId: session.user.id,
      meta: { permission, role },
    });
    throw new Error('Anda tidak memiliki izin untuk operasi backup ini.');
  }
  return session;
}

async function rateLimit(userId: string, scope: string, limit = 10, windowMs = 60_000) {
  const result = await consumeRateLimit(`user:${userId}:backup:${scope}`, { limit, windowMs });
  if (!result.allowed) {
    throw new Error(`Terlalu banyak permintaan. Coba lagi dalam ${result.retryAfterSeconds} detik.`);
  }
}

function referenceNow(prefix: string) {
  const date = new Date();
  const datePart = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return `${prefix}-${datePart}-${random}`;
}

export async function requestBackupAction(input: unknown): Promise<
  BackupActionResult<{
    jobId: string;
    reference: string;
    workerConfigured: boolean;
  }>
> {
  const parsed = createBackupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Data backup tidak valid.' };

  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_CREATE);
    await rateLimit(session.user.id, 'create', 5);
    const ip = await getIpAddress();
    const { job, created } = await createBackupJob({
      type: parsed.data.type,
      trigger: 'MANUAL',
      requestedBy: session.user.id,
      idempotencyKey: parsed.data.idempotencyKey,
      notes: parsed.data.notes || null,
      requestedByIp: ip,
      maxRetries: 3,
    });

    if (created) {
      await createAuditLog({
        action: 'backup.requested',
        targetType: 'backup',
        targetId: job.id,
        userId: session.user.id,
        meta: { reference: job.reference, type: job.type },
      });
      after(async () => {
        await dispatchBackupWorker(job.id);
      });
    }

    revalidatePath(BACKUP_PATH);
    return {
      ok: true,
      data: {
        jobId: job.id,
        reference: job.reference,
        workerConfigured: isBackupWorkerConfigured(),
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Backup gagal diantrekan.' };
  }
}

export async function cancelBackupAction(
  input: unknown,
): Promise<BackupActionResult<{ status: 'CANCELLED' | 'CANCEL_REQUESTED' }>> {
  const parsed = jobIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'ID backup tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_CANCEL);
    await rateLimit(session.user.id, 'cancel', 10);
    const { job, changed } = await requestCancel(parsed.data.jobId);
    const status = job.status === 'CANCELLED' ? 'CANCELLED' : 'CANCEL_REQUESTED';
    if (changed) {
      await createAuditLog({
        action: status === 'CANCELLED' ? 'backup.cancelled' : 'backup.cancel.requested',
        targetType: 'backup',
        targetId: job.id,
        userId: session.user.id,
        meta: { reference: job.reference, status },
      });
    }
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: { status } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Pembatalan gagal.' };
  }
}

export async function retryBackupAction(
  input: unknown,
): Promise<BackupActionResult<{ jobId: string; reference: string }>> {
  const parsed = retryBackupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data retry tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_RETRY);
    await rateLimit(session.user.id, 'retry', 10);
    const source = await getBackupJob(parsed.data.jobId);
    if (!source) return { ok: false, error: 'Backup tidak ditemukan.' };
    if (source.operation !== 'BACKUP' || !['FAILED', 'CANCELLED'].includes(source.status)) {
      return { ok: false, error: 'Retry hanya tersedia untuk backup yang gagal atau dibatalkan.' };
    }
    if (source.deletedAt) return { ok: false, error: 'Backup sudah dihapus.' };

    const { job } = await createBackupJob({
      type: source.type,
      trigger: 'MANUAL',
      requestedBy: session.user.id,
      idempotencyKey: parsed.data.idempotencyKey,
      notes: source.notes,
      metadata: { retryOfJobId: source.id, retryOfReference: source.reference },
      maxRetries: source.maxRetries,
    });
    await createAuditLog({
      action: 'backup.retried',
      targetType: 'backup',
      targetId: job.id,
      userId: session.user.id,
      meta: { reference: job.reference, retryOf: source.reference },
    });
    after(async () => {
      await dispatchBackupWorker(job.id);
    });
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: { jobId: job.id, reference: job.reference } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Retry gagal.' };
  }
}

export async function verifyBackupAction(input: unknown): Promise<BackupActionResult<{ jobId: string }>> {
  const parsed = retryBackupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data verifikasi tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_VERIFY);
    await rateLimit(session.user.id, 'verify', 10);
    const source = await getBackupJob(parsed.data.jobId);
    if (!source) return { ok: false, error: 'Backup tidak ditemukan.' };
    if (source.status !== 'COMPLETED' || source.deletedAt) {
      return { ok: false, error: 'Hanya backup COMPLETED yang dapat diverifikasi.' };
    }

    const db = getDb();
    const existing = await db
      .select({ id: backupJobs.id })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.operation, 'VERIFY'),
          inArray(backupJobs.status, [
            'QUEUED',
            'PROCESSING',
            'DUMPING',
            'COMPRESSING',
            'ENCRYPTING',
            'UPLOADING',
            'VERIFYING',
            'CANCEL_REQUESTED',
          ]),
          sql`${backupJobs.metadata}->>'sourceJobId' = ${source.id}`,
        ),
      )
      .limit(1);
    if (existing[0]) return { ok: false, error: 'Verifikasi untuk backup ini sedang berjalan.' };

    const { job } = await createBackupJob({
      type: source.type,
      trigger: 'MANUAL',
      operation: 'VERIFY',
      requestedBy: session.user.id,
      idempotencyKey: parsed.data.idempotencyKey,
      metadata: { sourceJobId: source.id, sourceReference: source.reference },
      maxRetries: 1,
    });
    await createAuditLog({
      action: 'backup.verify.requested',
      targetType: 'backup',
      targetId: source.id,
      userId: session.user.id,
      meta: { reference: source.reference, verifyJobId: job.id },
    });
    after(async () => {
      await dispatchBackupWorker(job.id);
    });
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: { jobId: job.id } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Verifikasi gagal diantrekan.' };
  }
}

export async function downloadBackupAction(
  input: unknown,
): Promise<BackupActionResult<{ url: string; expiresSeconds: number }>> {
  const parsed = downloadBackupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'ID backup tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_DOWNLOAD);
    await rateLimit(session.user.id, 'download', 5);
    const age = sessionAgeMinutes(session);
    if (age === null || age > 30) {
      return {
        ok: false,
        code: 'REAUTH_REQUIRED',
        error: 'Sesi login tidak dapat diverifikasi sebagai sesi terbaru. Login ulang sebelum mengunduh backup.',
      };
    }
    const job = await getBackupJob(parsed.data.jobId);
    if (!job || job.deletedAt) return { ok: false, error: 'Backup tidak ditemukan.' };
    if (job.status !== 'COMPLETED' || job.verificationStatus !== 'VERIFIED') {
      return { ok: false, error: 'Hanya backup terverifikasi yang dapat diunduh.' };
    }
    if (!job.archiveObjectKey) {
      return {
        ok: false,
        error: 'Backup dokumen terdiri dari banyak objek terenkripsi dan tidak disediakan sebagai satu arsip.',
      };
    }
    const config = readBackupR2Config();
    if (!config) return { ok: false, error: 'Penyimpanan backup belum dikonfigurasi.' };

    const presigned = await createPresignedGetUrl(config, job.archiveObjectKey, 60);
    await createAuditLog({
      action: 'backup.downloaded',
      targetType: 'backup',
      targetId: job.id,
      userId: session.user.id,
      meta: { reference: job.reference, expiresSeconds: presigned.expiresSeconds },
    });
    return { ok: true, data: presigned };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Unduhan gagal.' };
  }
}

export async function deleteBackupAction(input: unknown): Promise<BackupActionResult> {
  const parsed = deleteBackupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data penghapusan tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_DELETE);
    await rateLimit(session.user.id, 'delete', 5);
    const age = sessionAgeMinutes(session);
    if (age === null || age > 30) {
      return { ok: false, code: 'REAUTH_REQUIRED', error: 'Login ulang sebelum menghapus backup.' };
    }
    const job = await getBackupJob(parsed.data.jobId);
    if (!job || job.deletedAt || job.operation !== 'BACKUP') return { ok: false, error: 'Backup tidak ditemukan.' };
    if (parsed.data.confirmation !== job.reference) {
      return { ok: false, error: 'Ketik ulang referensi backup untuk konfirmasi.' };
    }
    if (
      [
        'QUEUED',
        'PROCESSING',
        'DUMPING',
        'COMPRESSING',
        'ENCRYPTING',
        'UPLOADING',
        'VERIFYING',
        'CANCEL_REQUESTED',
      ].includes(job.status)
    ) {
      return { ok: false, error: 'Backup masih berjalan dan tidak dapat dihapus.' };
    }
    const metadata = (job.metadata ?? {}) as Record<string, unknown>;
    if (metadata.legalHold === true) {
      return { ok: false, error: 'Backup berada dalam legal hold.' };
    }

    const db = getDb();
    const [activeRestore] = await db
      .select({ id: backupRestores.id })
      .from(backupRestores)
      .where(
        and(
          eq(backupRestores.backupJobId, job.id),
          inArray(backupRestores.status, ['REQUESTED', 'APPROVED', 'RUNNING']),
        ),
      )
      .limit(1);
    if (activeRestore) return { ok: false, error: 'Backup sedang digunakan oleh proses recovery.' };

    const minimum = await loadRetentionPolicy({ strict: true });
    const [otherVerified] = await db
      .select({ total: count() })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.type, job.type),
          eq(backupJobs.operation, 'BACKUP'),
          eq(backupJobs.verificationStatus, 'VERIFIED'),
          eq(backupJobs.status, 'COMPLETED'),
          isNull(backupJobs.deletedAt),
          sql`${backupJobs.id} <> ${job.id}`,
        ),
      );
    const requiredCopies = job.verificationStatus === 'VERIFIED' && job.status === 'COMPLETED'
      ? minimum.minimumVerifiedCopies
      : 1;
    if ((otherVerified?.total ?? 0) < requiredCopies) {
      return {
        ok: false,
        error: 'Penghapusan akan melanggar batas minimum backup terverifikasi untuk tipe ini.',
      };
    }

    let documentKeys: string[] = [];
    if ((job.type === 'DOCUMENTS' || job.type === 'FULL_SYSTEM') && job.manifestObjectKey) {
      try {
        const loaded = await loadManifest(job);
        documentKeys = loaded.manifest.documents.inventory.map((entry) => entry.backupKey);
      } catch {
        return { ok: false, error: 'Manifest tidak dapat dibaca; penghapusan dibatalkan.' };
      }
    }

    const results = await deleteBackupObjects(job, documentKeys);
    const failed = results.filter((result) => !result.ok);
    if (failed.length > 0) {
      return { ok: false, error: `${failed.length} objek backup gagal dihapus. Coba lagi.` };
    }

    const now = new Date();
    await db
      .update(backupJobs)
      .set({
        deletedAt: now,
        deletedBy: session.user.id,
        metadata: {
          ...metadata,
          deletedManually: { at: now.toISOString(), by: session.user.id, objects: results.length },
        },
        updatedAt: now,
      })
      .where(and(eq(backupJobs.id, job.id), isNull(backupJobs.deletedAt)));

    await createAuditLog({
      action: 'backup.deleted',
      targetType: 'backup',
      targetId: job.id,
      userId: session.user.id,
      meta: { reference: job.reference, type: job.type, objects: results.length },
    });
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Penghapusan gagal.' };
  }
}

export async function saveScheduleAction(input: unknown): Promise<BackupActionResult<{ id: string }>> {
  const parsed = saveScheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Jadwal tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_SCHEDULE_MANAGE);
    await rateLimit(session.user.id, 'schedule', 20);
    if (parsed.data.enabled && !parsed.data.acknowledgeActivation) {
      return {
        ok: false,
        error: 'Konfirmasi bahwa jadwal production sudah ditinjau sebelum diaktifkan.',
      };
    }
    const db = getDb();
    const existing = parsed.data.id ? await getScheduleById(parsed.data.id) : null;
    if (parsed.data.id && !existing) return { ok: false, error: 'Jadwal tidak ditemukan.' };
    if (existing && existing.updatedAt.toISOString() !== parsed.data.updatedAt) return SCHEDULE_CONFLICT;
    const nextRunAt = parsed.data.enabled
      ? computeNextRun({
          frequency: parsed.data.frequency,
          hour: parsed.data.hour,
          weekday: parsed.data.weekday,
          timezone: 'Asia/Jakarta',
        })
      : null;

    let id: string;
    if (existing) {
      const [updated] = await db
        .update(backupSchedules)
        .set({
          name: parsed.data.name,
          type: parsed.data.type,
          frequency: parsed.data.frequency,
          hour: parsed.data.hour,
          weekday: parsed.data.weekday,
          enabled: parsed.data.enabled,
          retentionDays: parsed.data.retentionDays,
          timezone: 'Asia/Jakarta',
          nextRunAt,
          updatedBy: session.user.id,
          updatedAt: new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1)),
        })
        .where(and(
          eq(backupSchedules.id, existing.id),
          sql`date_trunc('milliseconds', ${backupSchedules.updatedAt}) = ${parsed.data.updatedAt}::timestamptz`,
        ))
        .returning({ id: backupSchedules.id });
      if (!updated) return SCHEDULE_CONFLICT;
      id = updated.id;
    } else {
      const [created] = await db
        .insert(backupSchedules)
        .values({
          name: parsed.data.name,
          type: parsed.data.type,
          frequency: parsed.data.frequency,
          hour: parsed.data.hour,
          weekday: parsed.data.weekday,
          enabled: parsed.data.enabled,
          retentionDays: parsed.data.retentionDays,
          timezone: 'Asia/Jakarta',
          nextRunAt,
          createdBy: session.user.id,
          updatedBy: session.user.id,
        })
        .returning({ id: backupSchedules.id });
      id = created.id;
    }

    await createAuditLog({
      action: existing ? 'backup.schedule.updated' : 'backup.schedule.created',
      targetType: 'backup_schedule',
      targetId: id,
      userId: session.user.id,
      meta: {
        name: parsed.data.name,
        type: parsed.data.type,
        frequency: parsed.data.frequency,
        enabled: parsed.data.enabled,
        nextRunAt: nextRunAt?.toISOString() ?? null,
      },
    });
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: { id } };
  } catch (error) {
    const message = error instanceof Error ? sanitizeBackupError(error) : 'Jadwal gagal disimpan.';
    if (message.includes('duplicate key')) return { ok: false, error: 'Nama jadwal sudah digunakan.' };
    return { ok: false, error: message };
  }
}

export async function toggleScheduleAction(input: unknown): Promise<
  BackupActionResult<{ enabled: boolean; nextRunAt: string | null; updatedAt: string }>
> {
  const parsed = toggleScheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data jadwal tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_SCHEDULE_MANAGE);
    await rateLimit(session.user.id, 'schedule', 20);
    if (parsed.data.enabled && !parsed.data.acknowledgeActivation) {
      return { ok: false, error: 'Konfirmasi peninjauan jadwal sebelum mengaktifkan.' };
    }
    const schedule = await getScheduleById(parsed.data.id);
    if (!schedule) return { ok: false, error: 'Jadwal tidak ditemukan.' };
    if (schedule.updatedAt.toISOString() !== parsed.data.updatedAt) return SCHEDULE_CONFLICT;
    const enabled = parsed.data.enabled;
    const nextRunAt = enabled ? computeNextRun(schedule, new Date()) : null;
    const updatedAt = new Date(Math.max(Date.now(), schedule.updatedAt.getTime() + 1)).toISOString();
    const action = enabled ? 'backup.schedule.enabled' : 'backup.schedule.disabled';
    const ipAddress = await getIpAddress();
    const result = await getDb().execute(sql`
      with changed as (
        update ${backupSchedules}
        set enabled = ${enabled}, next_run_at = ${nextRunAt?.toISOString() ?? null},
            updated_by = ${session.user.id}, updated_at = ${updatedAt}
        where id = ${schedule.id}
          and date_trunc('milliseconds', updated_at) = ${parsed.data.updatedAt}::timestamptz
        returning id
      ), audited as (
        insert into ${auditLogs} (actor_user_id, action, target_type, target_id, ip_address, meta)
        select ${session.user.id}::uuid, ${action}, 'backup_schedule', id::text, ${ipAddress},
               ${JSON.stringify({ name: schedule.name, type: schedule.type })}::jsonb
        from changed
      )
      select id from changed
    `);
    if (result.rows.length === 0) return SCHEDULE_CONFLICT;
    return { ok: true, data: { enabled, nextRunAt: nextRunAt?.toISOString() ?? null, updatedAt } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Jadwal gagal diubah.' };
  }
}

export async function runSchedulerAction(): Promise<
  BackupActionResult<{
    due: number;
    enqueued: number;
    skipped: number;
    missed: number;
  }>
> {
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_SCHEDULE_MANAGE);
    await rateLimit(session.user.id, 'scheduler', 5);
    const result = await runBackupScheduler();
    await createAuditLog({
      action: 'backup.scheduler.run',
      targetType: 'backup_scheduler',
      targetId: 'manual',
      userId: session.user.id,
      meta: {
        due: result.due,
        enqueued: result.enqueued.length,
        skipped: result.skipped.length,
        missed: result.missed.length,
      },
    });
    revalidatePath(BACKUP_PATH);
    return {
      ok: true,
      data: {
        due: result.due,
        enqueued: result.enqueued.length,
        skipped: result.skipped.length,
        missed: result.missed.length,
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Scheduler gagal dijalankan.' };
  }
}

export async function saveRetentionPolicyAction(
  input: unknown,
): Promise<BackupActionResult<{ policy: BackupRetentionPolicy }>> {
  const parsed = retentionPolicySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Kebijakan tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_RETENTION_MANAGE);
    if (parsed.data.confirmation.trim().toUpperCase() !== 'RETENSI') {
      return { ok: false, error: 'Ketik "RETENSI" untuk mengonfirmasi perubahan kebijakan.' };
    }
    const policy = normalizePolicy(parsed.data);
    await getDb()
      .insert(appSettings)
      .values({
        key: 'backup_retention_policy',
        value: JSON.stringify(policy),
        updatedBy: session.user.id,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: JSON.stringify(policy), updatedBy: session.user.id, updatedAt: new Date() },
      });
    await createAuditLog({
      action: 'backup.retention.updated',
      targetType: 'backup_policy',
      targetId: 'retention',
      userId: session.user.id,
      meta: { ...policy },
    });
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: { policy } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Kebijakan gagal disimpan.' };
  }
}

export async function runRetentionAction(input: unknown): Promise<
  BackupActionResult<{
    dryRun: boolean;
    deleted: number;
    failed: number;
    skipped: number;
    jobId?: string;
    reference?: string;
    preview?: RetentionApplyResult['preview'];
  }>
> {
  const parsed = runRetentionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data retensi tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_RETENTION_MANAGE);
    await rateLimit(session.user.id, 'retention', 3);
    if (!parsed.data.dryRun && parsed.data.confirmation.trim().toUpperCase() !== 'HAPUS') {
      return { ok: false, error: 'Ketik "HAPUS" untuk menjalankan retensi destruktif.' };
    }
    if (parsed.data.dryRun) {
      const result = await applyRetentionPolicy({ dryRun: true, actorUserId: session.user.id });
      await createAuditLog({
        action: 'backup.retention.dry-run',
        targetType: 'backup_policy',
        targetId: 'retention',
        userId: session.user.id,
        meta: { considered: result.considered, wouldDelete: result.preview?.eligible.length ?? 0 },
      });
      return {
        ok: true,
        data: { dryRun: true, deleted: 0, failed: 0, skipped: 0, preview: result.preview },
      };
    }

    const { job } = await createBackupJob({
      type: 'DATABASE',
      trigger: 'MANUAL',
      operation: 'RETENTION',
      requestedBy: session.user.id,
      idempotencyKey: `retention:${crypto.randomUUID()}`,
      metadata: { requestedByUserId: session.user.id },
      maxRetries: 1,
    });
    await createAuditLog({
      action: 'backup.retention.requested',
      targetType: 'backup',
      targetId: job.id,
      userId: session.user.id,
      meta: { reference: job.reference },
    });
    after(async () => {
      await dispatchBackupWorker(job.id);
    });
    revalidatePath(BACKUP_PATH);
    return {
      ok: true,
      data: { dryRun: false, deleted: 0, failed: 0, skipped: 0, jobId: job.id, reference: job.reference },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Retensi gagal dijalankan.' };
  }
}

export async function requestRestoreAction(input: unknown): Promise<
  BackupActionResult<{
    restoreId: string;
    reference: string;
    kind: 'TEST' | 'PRODUCTION';
  }>
> {
  const parsed = restoreRequestSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Permintaan recovery tidak valid.' };
  try {
    const permission =
      parsed.data.kind === 'TEST' ? PERMISSIONS.BACKUP_RESTORE_TEST : PERMISSIONS.BACKUP_RESTORE_REQUEST;
    const session = await authorizeBackup(permission);
    await rateLimit(session.user.id, 'restore-request', 5);
    const db = getDb();
    const job = await getBackupJob(parsed.data.backupJobId);
    if (!job || job.deletedAt) return { ok: false, error: 'Backup tidak ditemukan.' };
    if (job.operation !== 'BACKUP' || job.status !== 'COMPLETED' ||
      job.verificationStatus !== 'VERIFIED' || !job.manifestObjectKey) {
      return { ok: false, error: 'Pemulihan memerlukan backup selesai dan terverifikasi yang memiliki manifest.' };
    }
    if (parsed.data.kind === 'TEST' && job.type === 'DOCUMENTS') {
      return { ok: false, error: 'Test restore database membutuhkan backup database atau full system.' };
    }
    if (!job.archiveObjectKey && parsed.data.kind === 'TEST') {
      return { ok: false, error: 'Backup tidak memiliki arsip database.' };
    }
    if (parsed.data.kind === 'TEST' && process.env.BACKUP_TEST_RESTORE_ENABLED !== 'true') {
      return {
        ok: false,
        code: 'TEST_RESTORE_DISABLED',
        error: 'Test restore belum diaktifkan pada environment ini (BACKUP_TEST_RESTORE_ENABLED).',
      };
    }

    const [existing] = await db
      .select({ id: backupRestores.id })
      .from(backupRestores)
      .where(
        and(
          eq(backupRestores.backupJobId, job.id),
          eq(backupRestores.kind, parsed.data.kind),
          inArray(backupRestores.status, ['REQUESTED', 'APPROVED', 'RUNNING']),
        ),
      )
      .limit(1);
    if (existing) return { ok: false, error: 'Sudah ada permintaan recovery aktif untuk backup ini.' };

    const targetUrl = parsed.data.kind === 'TEST' ? process.env.BACKUP_TEST_DATABASE_URL?.trim() : null;
    if (parsed.data.kind === 'TEST' && !targetUrl) {
      return { ok: false, error: 'BACKUP_TEST_DATABASE_URL belum dikonfigurasi.' };
    }

    const reference = referenceNow(parsed.data.kind === 'TEST' ? 'RST-T' : 'RST-P');
    const [restore] = await db
      .insert(backupRestores)
      .values({
        reference,
        backupJobId: job.id,
        kind: parsed.data.kind,
        status: 'REQUESTED',
        requestedBy: session.user.id,
        requestReason: parsed.data.reason,
        targetType: parsed.data.kind === 'TEST' ? 'ISOLATED_TEST_DATABASE' : 'PRODUCTION_CUTOVER',
        targetIdentifier: targetUrl ? describeDatabaseTarget(targetUrl) : null,
      })
      .returning({ id: backupRestores.id, reference: backupRestores.reference });

    if (parsed.data.kind === 'TEST') {
      const { job: restoreJob } = await createBackupJob({
        type: job.type,
        trigger: 'MANUAL',
        operation: 'TEST_RESTORE',
        requestedBy: session.user.id,
        idempotencyKey: parsed.data.idempotencyKey,
        metadata: { sourceJobId: job.id, restoreId: restore.id, targetType: 'ISOLATED_TEST' },
        maxRetries: 1,
      });
      after(async () => {
        await dispatchBackupWorker(restoreJob.id);
      });
    }

    await createAuditLog({
      action: 'restore.requested',
      targetType: 'backup_restore',
      targetId: restore.id,
      userId: session.user.id,
      meta: { reference: restore.reference, backupReference: job.reference, kind: parsed.data.kind },
    });
    if (parsed.data.kind === 'PRODUCTION') {
      await notifyBackupOperators({
        title: 'Production recovery diajukan',
        message: `Permintaan ${restore.reference} untuk backup ${job.reference} menunggu approval Superadmin lain.`,
        dedupeWindowMs: 10 * 60_000,
      });
    }
    revalidatePath(BACKUP_PATH);
    return {
      ok: true,
      data: { restoreId: restore.id, reference: restore.reference, kind: parsed.data.kind },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Permintaan recovery gagal.' };
  }
}

export async function decideRestoreAction(input: unknown): Promise<BackupActionResult> {
  const parsed = restoreDecisionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data approval tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_RESTORE_APPROVE);
    const db = getDb();
    const [restore] = await db
      .select()
      .from(backupRestores)
      .where(eq(backupRestores.id, parsed.data.restoreId))
      .limit(1);
    if (!restore) return { ok: false, error: 'Permintaan recovery tidak ditemukan.' };
    if (restore.kind !== 'PRODUCTION') {
      return { ok: false, error: 'Approval hanya berlaku untuk production recovery.' };
    }
    if (restore.status !== 'REQUESTED') {
      return { ok: false, error: 'Permintaan recovery sudah diproses.' };
    }
    if (restore.requestedBy === session.user.id) {
      return { ok: false, error: 'Operator yang mengajukan tidak dapat menyetujui permintaannya sendiri.' };
    }

    const now = new Date();
    if (parsed.data.decision === 'APPROVE') {
      await db
        .update(backupRestores)
        .set({ status: 'APPROVED', approvedBy: session.user.id, approvedAt: now, updatedAt: now })
        .where(and(eq(backupRestores.id, restore.id), eq(backupRestores.status, 'REQUESTED')));
      await createAuditLog({
        action: 'restore.approved',
        targetType: 'backup_restore',
        targetId: restore.id,
        userId: session.user.id,
        meta: { reference: restore.reference },
      });
      await notifyBackupOperators({
        title: 'Production recovery disetujui',
        message: `Permintaan ${restore.reference} disetujui. Eksekusi tetap mengikuti runbook dan approval cutover.`,
        dedupeWindowMs: 10 * 60_000,
      });
    } else {
      await db
        .update(backupRestores)
        .set({
          status: 'REJECTED',
          rejectedBy: session.user.id,
          rejectedAt: now,
          rejectionReason: parsed.data.reason || null,
          updatedAt: now,
        })
        .where(and(eq(backupRestores.id, restore.id), eq(backupRestores.status, 'REQUESTED')));
      await createAuditLog({
        action: 'restore.rejected',
        targetType: 'backup_restore',
        targetId: restore.id,
        userId: session.user.id,
        meta: { reference: restore.reference },
      });
    }
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Approval gagal.' };
  }
}

export async function getBackupDetailAction(jobId: string) {
  try {
    await authorizeBackup(PERMISSIONS.BACKUP_VIEW);
    const parsed = jobIdSchema.safeParse({ jobId });
    if (!parsed.success) return { ok: false as const, error: 'ID backup tidak valid.' };
    const detail = await getBackupJobDetail(parsed.data.jobId);
    if (!detail) return { ok: false as const, error: 'Backup tidak ditemukan.' };
    return { ok: true as const, data: detail };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? sanitizeBackupError(error) : 'Detail tidak dapat dibuka.' };
  }
}

export async function getBackupEstimateAction(type: 'DATABASE' | 'DOCUMENTS' | 'FULL_SYSTEM') {
  try {
    await authorizeBackup(PERMISSIONS.BACKUP_CREATE);
    let databaseBytes: number | null = null;
    let documentBytes: number | null = null;
    let documentObjects: number | null = null;
    let truncated = false;

    if (type === 'DATABASE' || type === 'FULL_SYSTEM') {
      try {
        const result = await getDb().execute(sql`select pg_database_size(current_database())::bigint as bytes`);
        const raw = result as unknown as { rows?: { bytes?: string | number }[] } | { bytes?: string | number }[];
        const rows = Array.isArray(raw) ? raw : (raw.rows ?? []);
        const value = rows[0]?.bytes;
        databaseBytes = value === undefined ? null : Number(value);
      } catch {
        databaseBytes = null;
      }
    }

    if (type === 'DOCUMENTS' || type === 'FULL_SYSTEM') {
      const config = readDocumentR2Config();
      if (config) {
        try {
          let total = 0;
          let count = 0;
          for await (const object of iterateObjects(config)) {
            if (object.key.startsWith('_system-checks/')) continue;
            total += object.size;
            count += 1;
            if (count >= 5_000) {
              truncated = true;
              break;
            }
          }
          documentBytes = total;
          documentObjects = count;
        } catch {
          documentBytes = null;
        }
      }
    }

    return {
      ok: true as const,
      data: {
        available: databaseBytes !== null || documentBytes !== null,
        databaseBytes,
        documentBytes,
        documentObjects,
        truncated,
        directDatabaseConfigured: Boolean(getDirectDatabaseUrl()),
      },
    };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? sanitizeBackupError(error) : 'Estimasi tidak tersedia.' };
  }
}

export async function exportBackupHistoryAction(input: unknown) {
  try {
    await authorizeBackup(PERMISSIONS.BACKUP_VIEW);
    const parsed = exportHistorySchema.safeParse(input ?? {});
    const limit = parsed.success ? parsed.data.limit : 200;
    const perPage = 100;
    const items: Awaited<ReturnType<typeof getBackupHistory>>['items'] = [];
    for (let page = 1; items.length < limit; page += 1) {
      const result = await getBackupHistory({
        page,
        perPage,
      });
      items.push(...result.items.slice(0, limit - items.length));
      if (page >= result.totalPages) break;
    }
    const rows = [
      ['reference', 'type', 'status', 'trigger', 'createdAt', 'completedAt', 'sizeBytes', 'verification'],
      ...items.map((job) => [
        job.reference,
        job.type,
        job.status,
        job.trigger,
        job.createdAt,
        job.completedAt ?? '',
        String(job.fileSizeBytes ?? ''),
        job.verificationStatus,
      ]),
    ];
    return {
      ok: true as const,
      data: {
        csv: rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n'),
        filename: `hafta-backup-history-${new Date().toISOString().slice(0, 10)}.csv`,
      },
    };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? sanitizeBackupError(error) : 'Ekspor gagal.' };
  }
}

export async function getRetentionPolicyAction() {
  try {
    await authorizeBackup(PERMISSIONS.BACKUP_RETENTION_MANAGE);
    return { ok: true as const, data: await loadRetentionPolicy() };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? sanitizeBackupError(error) : 'Kebijakan tidak dapat dibaca.' };
  }
}
