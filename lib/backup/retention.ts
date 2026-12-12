import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { appSettings, auditLogs, backupJobs, backupRestores } from '@/db/schema';
import { BACKUP_DEFAULT_RETENTION_DAYS } from './config';
import type { BackupJob } from './jobs';
import { deleteBackupObjects, loadManifest } from './storage';
import { notifyBackupOperators } from './notifications';
import { RETENTION_LIMITS } from '@/lib/validators/backup';

export type BackupRetentionPolicy = {
  dailyDays: number;
  weeklyWeeks: number;
  monthlyMonths: number;
  minimumVerifiedCopies: number;
  failedArtifactDays: number;
};

export const DEFAULT_RETENTION_POLICY: BackupRetentionPolicy = {
  dailyDays: BACKUP_DEFAULT_RETENTION_DAYS,
  weeklyWeeks: 12,
  monthlyMonths: 12,
  minimumVerifiedCopies: 1,
  failedArtifactDays: 7,
};

const SETTINGS_KEY = 'backup_retention_policy';

export async function loadRetentionPolicy(options?: { strict?: boolean }): Promise<BackupRetentionPolicy> {
  try {
    const [row] = await getDb()
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SETTINGS_KEY))
      .limit(1);
    if (!row) return DEFAULT_RETENTION_POLICY;
    const parsed = JSON.parse(row.value) as Partial<BackupRetentionPolicy>;
    return normalizePolicy(parsed);
  } catch (error) {
    if (options?.strict) throw error;
    return DEFAULT_RETENTION_POLICY;
  }
}

export function normalizePolicy(input: Partial<BackupRetentionPolicy>): BackupRetentionPolicy {
  const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.trunc(parsed)));
  };
  return {
    dailyDays: clampInt(input.dailyDays, 1, RETENTION_LIMITS.dailyDays, DEFAULT_RETENTION_POLICY.dailyDays),
    weeklyWeeks: clampInt(input.weeklyWeeks, 1, RETENTION_LIMITS.weeklyWeeks, DEFAULT_RETENTION_POLICY.weeklyWeeks),
    monthlyMonths: clampInt(input.monthlyMonths, 1, RETENTION_LIMITS.monthlyMonths, DEFAULT_RETENTION_POLICY.monthlyMonths),
    minimumVerifiedCopies: clampInt(input.minimumVerifiedCopies, 1, RETENTION_LIMITS.minimumVerifiedCopies, DEFAULT_RETENTION_POLICY.minimumVerifiedCopies),
    failedArtifactDays: clampInt(input.failedArtifactDays, 1, RETENTION_LIMITS.failedArtifactDays, DEFAULT_RETENTION_POLICY.failedArtifactDays),
  };
}

function isoWeekKey(date: Date): string {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function ageDays(date: Date, now: Date): number {
  return (now.getTime() - date.getTime()) / 86_400_000;
}

/**
 * Pure retention decision. The newest verified backup per type is always kept,
 * as is any backup referenced by an active restore or legal hold.
 */
export function selectDeletableBackups(
  jobs: BackupJob[],
  options: {
    policy: BackupRetentionPolicy;
    now: Date;
    protectedJobIds?: Set<string>;
  },
): { keep: BackupJob[]; delete: BackupJob[]; reasons: Record<string, string> } {
  const { policy, now } = options;
  const protectedIds = new Set(options.protectedJobIds ?? []);
  const reasons: Record<string, string> = {};

  const completed = jobs
    .filter((job) => job.status === 'COMPLETED' && !job.deletedAt)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  for (const type of ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const) {
    const verified = completed.filter((job) => job.type === type && job.verificationStatus === 'VERIFIED');
    verified.slice(0, policy.minimumVerifiedCopies).forEach((job) => protectedIds.add(job.id));
  }

  const firstOfWeek = new Set<string>();
  const firstOfMonth = new Set<string>();
  for (const job of [...completed].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const age = ageDays(job.createdAt, now);
    if (age > policy.weeklyWeeks * 7 && age > policy.monthlyMonths * 30.4375) continue;
    const week = `${job.type}:${isoWeekKey(job.createdAt)}`;
    const month = `${job.type}:${monthKey(job.createdAt)}`;
    if (age <= policy.weeklyWeeks * 7 && !firstOfWeek.has(week)) {
      firstOfWeek.add(week);
      protectedIds.add(job.id);
    }
    if (age <= policy.monthlyMonths * 30.4375 && !firstOfMonth.has(month)) {
      firstOfMonth.add(month);
      protectedIds.add(job.id);
    }
  }

  const deletable: BackupJob[] = [];
  const kept: BackupJob[] = [];

  for (const job of jobs) {
    if (job.deletedAt) {
      kept.push(job);
      continue;
    }
    if (
      job.metadata &&
      typeof job.metadata === 'object' &&
      (job.metadata as Record<string, unknown>).legalHold === true
    ) {
      reasons[job.id] = 'Legal hold aktif.';
      kept.push(job);
      continue;
    }
    if (protectedIds.has(job.id)) {
      reasons[job.id] = 'Dilindungi oleh retensi minimum, tier mingguan/bulanan, atau recovery aktif.';
      kept.push(job);
      continue;
    }
    if (job.status === 'FAILED' || job.status === 'CANCELLED') {
      if (ageDays(job.createdAt, now) >= policy.failedArtifactDays) {
        reasons[job.id] = 'Artefak job gagal atau dibatalkan melewati masa simpan.';
        deletable.push(job);
      } else {
        reasons[job.id] = 'Artefak job gagal atau dibatalkan masih dalam masa simpan.';
        kept.push(job);
      }
      continue;
    }
    if (job.status !== 'COMPLETED') {
      reasons[job.id] = 'Job belum mencapai status akhir.';
      kept.push(job);
      continue;
    }

    const age = ageDays(job.createdAt, now);
    const withinDaily = age <= policy.dailyDays;
    const withinWeekly = age <= policy.weeklyWeeks * 7;
    const withinMonthly = age <= policy.monthlyMonths * 30.4375;
    if (withinDaily || withinWeekly || withinMonthly) {
      reasons[job.id] = 'Masih dalam jendela retensi.';
      kept.push(job);
      continue;
    }

    reasons[job.id] = 'Melewati seluruh jendela retensi.';
    deletable.push(job);
  }

  return { keep: kept, delete: deletable, reasons };
}

async function activeRestoreJobIds(): Promise<Set<string>> {
  const rows = await getDb()
    .select({ backupJobId: backupRestores.backupJobId })
    .from(backupRestores)
    .where(inArray(backupRestores.status, ['REQUESTED', 'APPROVED', 'RUNNING']));
  return new Set(rows.map((row) => row.backupJobId));
}

export type RetentionApplyResult = {
  considered: number;
  deleted: number;
  failed: number;
  skipped: number;
  dryRun: boolean;
  details: { jobId: string; reference: string; ok: boolean; reason: string }[];
  preview?: {
    limited: boolean;
    eligible: { reference: string; reason: string }[];
    protected: { reference: string; reason: string }[];
  };
};

export async function applyRetentionPolicy(options: {
  dryRun: boolean;
  actorUserId?: string | null;
  now?: Date;
}): Promise<RetentionApplyResult> {
  const now = options.now ?? new Date();
  const policy = await loadRetentionPolicy({ strict: true });
  const db = getDb();

  const jobs = await db
    .select()
    .from(backupJobs)
    .where(and(eq(backupJobs.operation, 'BACKUP'), isNull(backupJobs.deletedAt)))
    .orderBy(desc(backupJobs.createdAt))
    .limit(2_000);

  const protectedIds = await activeRestoreJobIds();
  const decision = selectDeletableBackups(jobs, { policy, now, protectedJobIds: protectedIds });
  if (options.dryRun) {
    const summarize = (job: BackupJob) => ({ reference: job.reference, reason: decision.reasons[job.id] });
    return {
      considered: jobs.length,
      deleted: 0,
      failed: 0,
      skipped: 0,
      dryRun: true,
      details: [],
      preview: {
        limited: jobs.length === 2_000,
        eligible: decision.delete.map(summarize),
        protected: decision.keep.map(summarize),
      },
    };
  }

  const details: RetentionApplyResult['details'] = [];
  let deleted = 0;
  let failed = 0;
  let skipped = 0;
  const toDelete = decision.delete;

  for (const job of toDelete) {
    try {
      let documentKeys: string[] = [];
      if ((job.type === 'DOCUMENTS' || job.type === 'FULL_SYSTEM') && job.manifestObjectKey) {
        try {
          const loaded = await loadManifest(job);
          documentKeys = loaded.manifest.documents.inventory.map((entry) => entry.backupKey);
        } catch {
          // Without the manifest we cannot enumerate document objects. Do not
          // mark the backup deleted because that would orphan encrypted data.
          throw new Error('Manifest tidak dapat dibaca; artefak dokumen tidak dapat dibersihkan.');
        }
      }
      const results = await deleteBackupObjects(job, documentKeys);
      const failedKeys = results.filter((result) => !result.ok);
      if (failedKeys.length > 0) {
        throw new Error(`${failedKeys.length} objek gagal dihapus.`);
      }

      const [updated] = await db
        .update(backupJobs)
        .set({
          deletedAt: now,
          deletedBy: options.actorUserId ?? null,
          updatedAt: now,
          metadata: {
            ...((job.metadata as Record<string, unknown> | null) ?? {}),
            retention: {
              deletedAt: now.toISOString(),
              reason: decision.reasons[job.id] ?? 'retention',
              policy,
            },
          },
        })
        .where(and(eq(backupJobs.id, job.id), isNull(backupJobs.deletedAt)))
        .returning({ id: backupJobs.id });

      if (!updated) {
        skipped += 1;
        details.push({ jobId: job.id, reference: job.reference, ok: false, reason: 'Sudah dihapus.' });
        continue;
      }

      await db.insert(auditLogs).values({
        actorUserId: options.actorUserId ?? null,
        action: 'backup.deleted',
        targetType: 'backup',
        targetId: job.id,
        meta: {
          reference: job.reference,
          type: job.type,
          reason: decision.reasons[job.id] ?? 'retention',
          objectCount: results.length,
        },
      });
      deleted += 1;
      details.push({ jobId: job.id, reference: job.reference, ok: true, reason: 'deleted' });
    } catch (error) {
      failed += 1;
      details.push({
        jobId: job.id,
        reference: job.reference,
        ok: false,
        reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
      });
    }
  }

  if (deleted > 0) {
    await notifyBackupOperators({
      title: 'Retensi backup dijalankan',
      message: `${deleted} backup lama dihapus sesuai kebijakan retensi. ${failed} gagal dibersihkan.`,
    });
  }

  return {
    considered: jobs.length,
    deleted,
    failed,
    skipped,
    dryRun: options.dryRun,
    details,
  };
}
