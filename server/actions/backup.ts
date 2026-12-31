'use server';

import { createHash, createHmac } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { headers } from 'next/headers';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { appSettings, auditLogs, backupJobs, backupSchedules } from '@/db/schema';
import { requireSession } from '@/lib/auth/require-session';
import { getAuth } from '@/lib/auth';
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
  resolveTestRestoreTargets,
  TestRestoreTargetError,
  verifyTestRestoreR2Access,
  getProductionRecoveryPolicy,
} from '@/lib/backup/config';
import { generateBackupReference } from '@/lib/backup/state';
import { getRecoverySourcePrerequisite, inspectRecoverySource } from '@/lib/backup/restore';
import { RECOVERY_SOURCE_LABEL } from '@/lib/backup/readiness';
import { sanitizeBackupError } from '@/lib/backup/errors';
import { dispatchBackupWorker } from '@/lib/backup/dispatch';
import { createBackupJob, createLinkedBackupRetry, getBackupJob, requestCancel } from '@/lib/backup/jobs';
import { recoveryCoordinationLock, recoveryFreezeInactive, recoveryQuarantineInactive } from '@/lib/backup/recovery-coordination';
import { removeUnreferencedBackup } from '@/lib/backup/storage';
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
import { getEmergencyRecoveryPolicy } from '@/lib/backup/emergency';
import {
  createBackupSchema,
  deleteBackupSchema,
  deleteScheduleSchema,
  downloadBackupSchema,
  exportHistorySchema,
  jobIdSchema,
  restoreDecisionSchema,
  revokeRestoreApprovalSchema,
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
): Promise<BackupActionResult<{ jobId: string; reference: string; created: boolean; alreadyQueued: boolean }>> {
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

    const retry = await createLinkedBackupRetry({
      source,
      requestedBy: session.user.id,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    if (retry.created) {
      await createAuditLog({
        action: 'backup.retried',
        targetType: 'backup',
        targetId: retry.job.id,
        userId: session.user.id,
        meta: { reference: retry.job.reference, retryOf: source.reference },
      });
      after(async () => {
        await dispatchBackupWorker(retry.job.id);
      });
    }
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: {
      jobId: retry.job.id,
      reference: retry.job.reference,
      created: retry.created,
      alreadyQueued: retry.alreadyQueued,
    } };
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

    const minimum = await loadRetentionPolicy({ strict: true });
    const requiredCopies = job.verificationStatus === 'VERIFIED' && job.status === 'COMPLETED'
      ? minimum.minimumVerifiedCopies
      : 1;

    await removeUnreferencedBackup({
      job, actorId: session.user.id, minimumVerifiedCopies: requiredCopies, reason: 'manual',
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
    const [, result] = await getDb().batch([
      getDb().execute(recoveryCoordinationLock),
      getDb().execute(sql`
      with changed as (
        update ${backupSchedules}
        set enabled = ${enabled}, next_run_at = ${nextRunAt?.toISOString() ?? null},
            updated_by = ${session.user.id}, updated_at = ${updatedAt}
        where id = ${schedule.id}
          and date_trunc('milliseconds', updated_at) = ${parsed.data.updatedAt}::timestamptz
          and (${!enabled} or (${recoveryFreezeInactive} and ${recoveryQuarantineInactive}))
        returning id
      ), audited as (
        insert into ${auditLogs} (actor_user_id, action, target_type, target_id, ip_address, meta)
        select ${session.user.id}::uuid, ${action}, 'backup_schedule', id::text, ${ipAddress},
               ${JSON.stringify({ name: schedule.name, type: schedule.type })}::jsonb
        from changed
      )
      select id from changed
    `),
    ]);
    if (result.rows.length === 0) return SCHEDULE_CONFLICT;
    return { ok: true, data: { enabled, nextRunAt: nextRunAt?.toISOString() ?? null, updatedAt } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Jadwal gagal diubah.' };
  }
}

export async function deleteScheduleAction(input: unknown): Promise<BackupActionResult<{ id: string }>> {
  const parsed = deleteScheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Data jadwal tidak valid.' };
  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_SCHEDULE_MANAGE);
    await rateLimit(session.user.id, 'schedule', 20);
    const schedule = await getScheduleById(parsed.data.id);
    if (!schedule) return { ok: false, error: 'Jadwal tidak ditemukan.' };
    if (schedule.updatedAt.toISOString() !== parsed.data.updatedAt) return SCHEDULE_CONFLICT;
    const ipAddress = await getIpAddress();
    const [, result] = await getDb().batch([
      getDb().execute(recoveryCoordinationLock),
      getDb().execute(sql`
        with candidate as (
          select s.id, s.name, s.type, s.enabled, s.frequency, s.hour
          from ${backupSchedules} s
          where s.id = ${schedule.id}::uuid
            and date_trunc('milliseconds', s.updated_at) = ${parsed.data.updatedAt}::timestamptz
            and not exists (
              select 1 from ${backupJobs} j
              where j.operation = 'BACKUP'
                and j.status in ('QUEUED','PROCESSING','DUMPING','COMPRESSING','ENCRYPTING','UPLOADING','VERIFYING','CANCEL_REQUESTED')
                and (j.id = s.last_job_id or j.metadata->>'scheduleId' = s.id::text)
            )
          for update
        ), removed as (
          delete from ${backupSchedules} s using candidate c
          where s.id = c.id returning s.id, c.name, c.type, c.enabled, c.frequency, c.hour
        ), audited as (
          insert into ${auditLogs} (actor_user_id, action, target_type, target_id, ip_address, meta)
          select ${session.user.id}::uuid, 'backup.schedule.deleted', 'backup_schedule', id::text,
            ${ipAddress}, jsonb_build_object('name', name, 'type', type, 'enabled', enabled,
              'frequency', frequency, 'hour', hour, 'backupHistoryRetained', true)
          from removed returning target_id
        ) select id from removed
      `),
    ]);
    const removed = result.rows[0] as { id?: string } | undefined;
    if (!removed?.id) {
      const latest = await getScheduleById(parsed.data.id);
      if (!latest) return { ok: false, error: 'Jadwal tidak ditemukan.' };
      if (latest.updatedAt.toISOString() !== parsed.data.updatedAt) return SCHEDULE_CONFLICT;
      return { ok: false, error: 'Jadwal memiliki backup aktif dan tidak dapat dihapus.' };
    }
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: { id: removed.id } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Jadwal gagal dihapus.' };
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
    const prerequisite = getRecoverySourcePrerequisite(job);
    if (prerequisite !== 'AVAILABLE') return { ok: false, code: prerequisite, error: RECOVERY_SOURCE_LABEL[prerequisite] };
    const kind = parsed.data.kind;
    const isTest = kind === 'TEST';
    if (!isTest && getProductionRecoveryPolicy() !== 'DUAL_APPROVAL') {
      return { ok: false, error: 'Kebijakan pemulihan produksi belum didukung oleh konfigurasi autentikasi.' };
    }
    const target = isTest ? resolveTestRestoreTargets(job.type) : null;
    const productionTargetIdentifier = isTest ? null : getEmergencyRecoveryPolicy()?.targetIdentifier ?? null;
    if (!isTest && !productionTargetIdentifier) {
      return { ok: false, error: 'Identitas target pemulihan belum tersedia dari konfigurasi server yang valid.' };
    }
    if (target?.documents) await verifyTestRestoreR2Access(target.documents);
    if (isTest) {
      const evidence = await inspectRecoverySource(job);
      if (evidence.code !== 'AVAILABLE') {
        return { ok: false, code: evidence.code, error: RECOVERY_SOURCE_LABEL[evidence.code] };
      }
    }
    const restoreId = crypto.randomUUID();
    const reference = referenceNow(isTest ? 'RST-T' : 'RST-P');
    const queueId = isTest ? crypto.randomUUID() : null;
    const targetType = isTest ? `ISOLATED_TEST_${job.type}` : 'PRODUCTION_CUTOVER';
    const targetIdentifier = target?.identity ?? productionTargetIdentifier;
    const idempotencyKey = 'restore:' + createHash('sha256')
      .update(JSON.stringify([session.user.id, job.id, kind, targetIdentifier, parsed.data.idempotencyKey])).digest('hex');
    const queue = isTest ? sql`
      insert into backup_jobs (id, reference, idempotency_key, type, operation, trigger, status, stage,
        requested_by, metadata, max_retries)
      select ${queueId}::uuid, ${generateBackupReference()}, ${idempotencyKey}, ${job.type}::backup_type,
        'TEST_RESTORE', 'MANUAL', 'QUEUED', 'Menunggu worker', ${session.user.id}::uuid,
        jsonb_build_object('sourceJobId', ${job.id}::text, 'restoreId', created.id::text), 0
      from created
    ` : sql`select 1 from created`;

    const [, , result] = await db.batch([
      db.execute(recoveryCoordinationLock),
      db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`backup-artifacts:${job.id}`}, 0))`),
      db.execute<{ id: string; reference: string; created: boolean }>(sql`
        with previous as (
          select r.id, r.reference from backup_restores r
          where r.backup_job_id = ${job.id}::uuid and r.kind = ${kind}::backup_restore_kind
            and r.requested_by = ${session.user.id}::uuid and r.result_summary->>'requestKey' = ${idempotencyKey}
        ), created as (
          insert into backup_restores (id, reference, backup_job_id, kind, status, requested_by,
            request_reason, target_type, target_identifier, result_summary)
          select ${restoreId}::uuid, ${reference}, id, ${kind}::backup_restore_kind, 'REQUESTED',
            ${session.user.id}::uuid, ${parsed.data.reason}, ${targetType}, ${targetIdentifier},
            jsonb_build_object('requestKey', ${idempotencyKey}::text)
          from backup_jobs where id = ${job.id}::uuid and operation = 'BACKUP' and status = 'COMPLETED'
            and verification_status = 'VERIFIED' and deleted_at is null and manifest_object_key is not null
            and not (coalesce(metadata, '{}'::jsonb) ? 'artifactDeletion')
            and ${recoveryFreezeInactive} and ${recoveryQuarantineInactive}
            and not exists (select 1 from previous)
            and not exists (
              select 1 from backup_restores where backup_job_id = ${job.id}::uuid
              and kind = ${kind}::backup_restore_kind and status in ('REQUESTED', 'APPROVED', 'RUNNING')
            )
          returning id, reference
        ), queued as (${queue}), audited as (
          insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
          select ${session.user.id}::uuid, 'restore.requested', 'backup_restore', id::text,
            jsonb_build_object('reference', reference, 'backupReference', ${job.reference}::text, 'kind', ${kind}::text)
          from created
        )
        select id, reference, true as created from created
        union all select id, reference, false as created from previous
      `),
    ]);
    const [restore] = result.rows;
    if (!restore) return { ok: false, error: 'Backup tidak lagi memenuhi syarat atau sudah memiliki permintaan pemulihan aktif.' };
    if (restore.created && queueId) {
      after(async () => {
        await dispatchBackupWorker(queueId);
      });
    }
    if (restore.created && !isTest) {
      await notifyBackupOperators({
        title: `Pemulihan produksi diajukan · ${restore.reference}`,
        message: `Permintaan ${restore.reference} untuk backup ${job.reference} menunggu persetujuan Super Admin lain.`,
        actionUrl: `${BACKUP_PATH}?tab=recovery`,
      });
    }

    revalidatePath(BACKUP_PATH);
    return {
      ok: true,
      data: { restoreId: restore.id, reference: restore.reference, kind: parsed.data.kind },
    };
  } catch (error) {
    if (error instanceof TestRestoreTargetError) return { ok: false, code: error.code, error: error.message };
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Permintaan recovery gagal.' };
  }
}

export async function decideRestoreAction(input: unknown): Promise<BackupActionResult> {
  const parsed = restoreDecisionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Keputusan tidak valid.' };
  try {
    const { decision, restoreId, reason } = parsed.data;
    const cancelling = decision === 'CANCEL';
    const session = await authorizeBackup(cancelling ? PERMISSIONS.BACKUP_RESTORE_REQUEST : PERMISSIONS.BACKUP_RESTORE_APPROVE);
    if (decision === 'APPROVE' && getProductionRecoveryPolicy() !== 'DUAL_APPROVAL') {
      return { ok: false, error: 'Kebijakan pemulihan produksi belum didukung oleh konfigurasi autentikasi.' };
    }
    const actorId = session.user.id;
    await rateLimit(actorId, 'restore-decision');
    const status = cancelling ? 'CANCELLED' : decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const action = cancelling ? 'restore.cancelled' : decision === 'APPROVE' ? 'restore.approved' : 'restore.rejected';
    const actorCheck = cancelling
      ? sql`requested_by = ${actorId}::uuid`
      : sql`requested_by is not null and requested_by <> ${actorId}::uuid`;
    const eligible = decision === 'APPROVE' ? sql`
      and target_type = 'PRODUCTION_CUTOVER' and target_identifier is not null
      and (select count(*) from (
        select p.user_id from profiles p join users u on u.id = p.user_id
        where p.user_id in (backup_restores.requested_by, ${actorId}::uuid)
          and p.account_type = 'SUPER_ADMIN' and u.suspended_at is null
        for share of p, u
      ) active_admins) = 2
      and exists (select 1 from backup_jobs where id = backup_restores.backup_job_id and operation = 'BACKUP'
        and status = 'COMPLETED' and verification_status = 'VERIFIED' and deleted_at is null and manifest_object_key is not null
        and not (coalesce(metadata, '{}'::jsonb) ? 'artifactDeletion'))
    ` : sql``;
    const patch = cancelling
      ? sql`completed_at = now(), result_summary = coalesce(result_summary, '{}'::jsonb) || jsonb_build_object('cancellationReason', ${reason}::text)`
      : decision === 'APPROVE'
        ? sql`approved_by = ${actorId}::uuid, approved_at = now()`
        : sql`rejected_by = ${actorId}::uuid, rejected_at = now(), rejection_reason = ${reason}`;

    // The decision and audit log commit together. Row rechecking also makes
    // cancellation and independent approval mutually exclusive.
    const db = getDb();
    const [, result] = await db.batch([
      db.execute(sql`select pg_advisory_xact_lock(119049324, 3)`),
      db.execute<{ reference: string }>(sql`
      with changed as (
        update backup_restores
        set status = ${status}::backup_restore_status, updated_at = now(), ${patch}
        where id = ${restoreId}::uuid and kind = 'PRODUCTION' and status = 'REQUESTED' and ${actorCheck} ${eligible}
        returning id, reference, backup_job_id, target_type, target_identifier
      ), audited as (
        insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
        select ${actorId}::uuid, ${action}, 'backup_restore', id::text,
          jsonb_build_object('reference', reference, 'backupJobId', backup_job_id, 'targetType', target_type, 'targetIdentifier', target_identifier,
            'reason', ${reason}::text, 'previousStatus', 'REQUESTED', 'status', ${status}::text)
        from changed
      )
      select reference from changed
      `),
    ]);
    const [changed] = result.rows;
    if (!changed) {
      return { ok: false, code: 'RESTORE_DECISION_CONFLICT', error: cancelling
        ? 'Hanya pemohon yang dapat menarik permintaan yang masih menunggu persetujuan.'
        : 'Periksa status permintaan, identitas target, kelayakan backup, dan persyaratan Super Admin lain.' };
    }

    const label = cancelling ? 'ditarik' : decision === 'APPROVE' ? 'disetujui' : 'ditolak';
    await notifyBackupOperators({
      title: `Pemulihan produksi ${label} · ${changed.reference}`,
      message: `Permintaan ${changed.reference} ${label}.`,
      actionUrl: `${BACKUP_PATH}?tab=recovery`,
    });
    revalidatePath(BACKUP_PATH);
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Keputusan pemulihan gagal.' };
  }
}

/** Revoke an ordinary dual-approval decision without starting recovery work. */
export async function revokeRestoreApprovalAction(input: unknown): Promise<BackupActionResult> {
  const parsed = revokeRestoreApprovalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Pencabutan persetujuan tidak valid.' };

  try {
    const session = await authorizeBackup(PERMISSIONS.BACKUP_RESTORE_APPROVE);
    if (getProductionRecoveryPolicy() !== 'DUAL_APPROVAL') {
      return { ok: false, code: 'RESTORE_REVOKE_POLICY_DISABLED', error: 'Pencabutan persetujuan dual approval tidak tersedia pada kebijakan saat ini.' };
    }
    const actorId = session.user.id;
    const sessionId = session.session.id;
    const sessionToken = session.session.token;
    if (!sessionId || !sessionToken || !session.user.email) {
      return { ok: false, code: 'RESTORE_REVOKE_REAUTH_REQUIRED', error: 'Sesi autentikasi ulang tidak tersedia.' };
    }
    const sessionCreatedAt = new Date(session.session.createdAt).getTime();
    if (!Number.isFinite(sessionCreatedAt) || Date.now() - sessionCreatedAt < 90_000) {
      return { ok: false, code: 'RESTORE_REVOKE_FRESH_MFA_REQUIRED', error: 'Tunggu 90 detik setelah login, lalu gunakan kode autentikator baru.' };
    }
    await rateLimit(actorId, 'restore-revoke', 5);

    const authSecret = process.env.BETTER_AUTH_SECRET?.trim();
    if (!authSecret || authSecret.length < 32) {
      return { ok: false, code: 'RESTORE_REVOKE_REAUTH_UNAVAILABLE', error: 'Autentikasi ulang belum tersedia.' };
    }

    const db = getDb();
    const credential = await db.execute<{ stamp: string | null }>(sql`
      select encode(sha256(convert_to(jsonb_build_array(a.password, m.id, m.updated_at)::text, 'UTF8')), 'hex') as stamp
      from accounts a join "twoFactor" m on m.user_id = a.user_id
      join profiles p on p.user_id = a.user_id join users u on u.id = a.user_id
      join sessions s on s.user_id = u.id
      where a.user_id = ${actorId}::uuid and a.provider_id = 'credential' and a.password is not null
        and p.account_type = 'SUPER_ADMIN' and u.suspended_at is null and u.two_factor_enabled
        and m.verified is true and (m.locked_until is null or m.locked_until <= clock_timestamp())
        and s.id = ${sessionId}::uuid and s.token = ${sessionToken} and s.expires_at > clock_timestamp()
      limit 1
    `);
    const credentialStamp = credential.rows[0]?.stamp;
    if (!credentialStamp) {
      return { ok: false, code: 'RESTORE_REVOKE_REAUTH_REQUIRED', error: 'Akun memerlukan MFA terverifikasi untuk tindakan ini.' };
    }

    const proofStartedAt = Date.now();
    const auth = getAuth();
    const requestHeaders = await headers();
    try {
      const password = await auth.api.verifyPassword({ headers: requestHeaders, body: { password: parsed.data.password } });
      if (!password.status) throw new Error('Invalid password');
      const totp = await auth.api.verifyTOTP({ headers: requestHeaders, body: { code: parsed.data.code, trustDevice: false } });
      if (totp.user.id !== actorId || totp.token !== sessionToken) throw new Error('Invalid MFA proof');
    } catch {
      await createAuditLog({
        action: 'restore.revoke_step_up_failed',
        targetType: 'backup_restore',
        targetId: parsed.data.restoreId,
        userId: actorId,
      });
      return { ok: false, code: 'RESTORE_REVOKE_REAUTH_FAILED', error: 'Autentikasi ulang gagal.' };
    }

    const proofKey = createHmac('sha256', authSecret)
      .update(`backup-restore-revoke:${actorId}:${parsed.data.code}`)
      .digest('hex');
    const proofScope = `backup-restore-revoke-totp:${actorId}`;
    const freshProof = sql`
      ${credentialStamp} = (
        select encode(sha256(convert_to(jsonb_build_array(a.password, m.id, m.updated_at)::text, 'UTF8')), 'hex')
        from accounts a join "twoFactor" m on m.user_id = a.user_id
        where a.user_id = ${actorId}::uuid and a.provider_id = 'credential' and a.password is not null
          and m.verified is true limit 1
      )
      and clock_timestamp() < to_timestamp(${proofStartedAt / 1000}::double precision) + interval '90 seconds'
      and not exists (select 1 from verifications where identifier = ${proofScope}
        and value = ${proofKey} and expires_at > clock_timestamp())
    `;
    const replayGuard = sql`
      insert into verifications (identifier, value, expires_at)
      select ${proofScope}, ${proofKey}, clock_timestamp() + interval '3 minutes' from changed
    `;

    const [, , result] = await db.batch([
      db.execute(sql`lock table accounts, profiles, sessions, "twoFactor", users in share row exclusive mode`),
      db.execute(sql`select pg_advisory_xact_lock(119049324, 3)`),
      db.execute<{ id: string; reference: string; requester: string | null; approver: string | null }>(sql`
        with changed as (
          update backup_restores r set status = 'REVOKED'::backup_restore_status,
            updated_at = clock_timestamp(),
            result_summary = coalesce(r.result_summary, '{}'::jsonb) || jsonb_build_object('revocation',
              jsonb_build_object('actor', ${actorId}::text, 'revokedAt', clock_timestamp(),
                'reason', ${parsed.data.reason}::text, 'previousStatus', 'APPROVED', 'resultingStatus', 'REVOKED'))
          where r.id = ${parsed.data.restoreId}::uuid and r.kind = 'PRODUCTION' and r.status = 'APPROVED'
            and r.approved_by = ${actorId}::uuid and r.approved_at is not null
            and r.requested_by is not null and r.requested_by <> ${actorId}::uuid
            and r.started_at is null and r.completed_at is null
            and not (coalesce(r.result_summary, '{}'::jsonb) ? 'emergencyGrant')
            and r.result_summary->>'authorizationMode' is distinct from 'SINGLE_ADMIN_EMERGENCY'
            and not (coalesce(r.result_summary, '{}'::jsonb) ? 'outcome')
            and not exists (select 1 from backup_jobs safety
              where safety.idempotency_key = 'recovery-safety:' || r.id::text)
            and not exists (select 1 from backup_jobs execution
              where execution.operation = 'TEST_RESTORE' and execution.metadata->>'restoreId' = r.id::text)
            and exists (select 1 from profiles p join users u on u.id = p.user_id
              join sessions current_session on current_session.user_id = u.id
              join "twoFactor" active_mfa on active_mfa.user_id = u.id
              where p.user_id = ${actorId}::uuid and p.account_type = 'SUPER_ADMIN'
                and u.suspended_at is null and u.two_factor_enabled
                and current_session.id = ${sessionId}::uuid and current_session.token = ${sessionToken}
                and current_session.expires_at > clock_timestamp() and active_mfa.verified is true
                and (active_mfa.locked_until is null or active_mfa.locked_until <= clock_timestamp()))
            and ${freshProof}
          returning r.id, r.reference, r.requested_by, r.approved_by
        ), replay_guard as (${replayGuard}), audited as (
          insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
          select ${actorId}::uuid, 'restore.approval_revoked', 'backup_restore', changed.id::text,
            jsonb_build_object('reference', changed.reference, 'reason', ${parsed.data.reason}::text,
              'previousStatus', 'APPROVED', 'status', 'REVOKED', 'requesterId', changed.requested_by,
              'approverId', changed.approved_by)
          from changed
        ), notified as (
          insert into notifications (user_id, title, message, action_url)
          select recipient.id, 'Persetujuan pemulihan dicabut · ' || changed.reference,
            'Persetujuan untuk ' || changed.reference || ' dicabut oleh pemberi persetujuan. Tidak ada proses restore yang dimulai.',
            ${`${BACKUP_PATH}?tab=recovery`}
          from changed join users recipient on recipient.id in (changed.requested_by, changed.approved_by)
          where recipient.suspended_at is null and not exists (
            select 1 from notifications existing where existing.user_id = recipient.id
              and existing.title = 'Persetujuan pemulihan dicabut · ' || changed.reference
          )
          returning id
        ), expired_proofs as (
          delete from verifications where identifier = ${proofScope} and expires_at <= clock_timestamp()
          returning identifier
        )
        select id, reference, requested_by as requester, approved_by as approver from changed
      `),
    ]);

    const revoked = result.rows[0];
    if (!revoked) {
      return { ok: false, code: 'RESTORE_REVOKE_CONFLICT', error: 'Persetujuan tidak dapat dicabut: status berubah, pelaksanaannya telah dimulai, atau bukti otorisasi tidak lagi memenuhi syarat.' };
    }

    revalidatePath(BACKUP_PATH);
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? sanitizeBackupError(error) : 'Pencabutan persetujuan gagal.' };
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
