import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, like, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '@/db';
import {
  auditLogs,
  backupJobEvents,
  backupJobs,
  backupRestores,
  backupSchedules,
  backupVerifications,
  users,
} from '@/db/schema';
import { listObjectsFrom } from '@/lib/storage/r2';
import {
  BACKUP_RPO_HOURS,
  BACKUP_TEST_RESTORE_MAX_AGE_DAYS,
  BACKUP_TIMEZONE,
  getBackupConfigStatus,
  getBackupWorkerUrl,
  readBackupR2Config,
  type BackupConfigStatus,
} from '@/lib/backup/config';
import { getSchedulerHeartbeat } from '@/lib/backup/scheduler';
import { getWorkerHeartbeat } from '@/lib/backup/dispatch';
import { computeRecoveryReadiness, computeScheduleHealth, type ReadinessResult } from '@/lib/backup/readiness';
import type { BackupJobType } from '@/lib/backup/jobs';

type HealthStatus = 'CONNECTED' | 'DISCONNECTED' | 'DEGRADED' | 'UNKNOWN';

export type BackupJobView = {
  id: string;
  reference: string;
  type: BackupJobType;
  operation: string;
  trigger: string;
  status: string;
  stage: string | null;
  requestedByName: string | null;
  requestedBy: string | null;
  requestedAt: string;
  recoveryPointAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  fileSizeBytes: number | null;
  checksumSha256: string | null;
  archiveObjectKey: string | null;
  manifestObjectKey: string | null;
  manifestChecksumSha256: string | null;
  encryptionKeyId: string | null;
  encryptionAlgorithm: string | null;
  compression: string | null;
  formatVersion: string | null;
  verificationStatus: string;
  verificationCheckedAt: string | null;
  verifiedAt: string | null;
  consistencyStatus: string;
  consistencyCheckedAt: string | null;
  databaseTableCount: number | null;
  databaseObjectCount: number | null;
  documentObjectCount: number | null;
  documentTotalBytes: number | null;
  sourceEnvironment: string | null;
  applicationVersion: string | null;
  gitCommitSha: string | null;
  migrationVersion: string | null;
  postgresVersion: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  retryCount: number;
  maxRetries: number;
  attempt: number;
  notes: string | null;
  metadata: Record<string, unknown> | null;
  cancelRequestedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
};

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

type JobRow = typeof backupJobs.$inferSelect;

function toJobView(job: JobRow, requestedByName: string | null = null): BackupJobView {
  return {
    id: job.id,
    reference: job.reference,
    type: job.type,
    operation: job.operation,
    trigger: job.trigger,
    status: job.status,
    stage: job.stage,
    requestedByName,
    requestedBy: job.requestedBy,
    requestedAt: job.requestedAt.toISOString(),
    recoveryPointAt: iso(job.recoveryPointAt),
    startedAt: iso(job.startedAt),
    completedAt: iso(job.completedAt),
    durationMs: job.durationMs,
    fileSizeBytes: job.fileSizeBytes,
    checksumSha256: job.checksumSha256,
    archiveObjectKey: job.archiveObjectKey,
    manifestObjectKey: job.manifestObjectKey,
    manifestChecksumSha256: job.manifestChecksumSha256,
    encryptionKeyId: job.encryptionKeyId,
    encryptionAlgorithm: job.encryptionAlgorithm,
    compression: job.compression,
    formatVersion: job.formatVersion,
    verificationStatus: job.verificationStatus,
    verificationCheckedAt: iso(job.verificationCheckedAt),
    verifiedAt: iso(job.verifiedAt),
    consistencyStatus: job.consistencyStatus,
    consistencyCheckedAt: iso(job.consistencyCheckedAt),
    databaseTableCount: job.databaseTableCount,
    databaseObjectCount: job.databaseObjectCount,
    documentObjectCount: job.documentObjectCount,
    documentTotalBytes: job.documentTotalBytes,
    sourceEnvironment: job.sourceEnvironment,
    applicationVersion: job.applicationVersion,
    gitCommitSha: job.gitCommitSha,
    migrationVersion: job.migrationVersion,
    postgresVersion: job.postgresVersion,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    retryCount: job.retryCount,
    maxRetries: job.maxRetries,
    attempt: job.attempt,
    notes: job.notes,
    metadata: job.metadata && typeof job.metadata === 'object' ? (job.metadata as Record<string, unknown>) : null,
    cancelRequestedAt: iso(job.cancelRequestedAt),
    deletedAt: iso(job.deletedAt),
    createdAt: job.createdAt.toISOString(),
  };
}

async function getDatabaseHealth(): Promise<{ status: HealthStatus; latencyMs: number | null; detail: string }> {
  // Dua sampel: sampel pertama bisa mencakup cold connection (Neon HTTP),
  // sampel kedua menggambarkan latensi hangat yang lebih representatif.
  // Tetap bounded (4 dtk per sampel) dan hanya read-only `select 1`.
  const samples: number[] = [];
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const started = Date.now();
      await Promise.race([
        getDb().execute(sql`select 1 as ok`),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4_000)),
      ]);
      samples.push(Date.now() - started);
    }
    const latencyMs = Math.min(...samples);
    return {
      status: latencyMs > 1_500 ? 'DEGRADED' : 'CONNECTED',
      latencyMs,
      detail: latencyMs > 1_500 ? 'Koneksi database lambat.' : 'Koneksi database berhasil.',
    };
  } catch {
    return { status: 'DISCONNECTED', latencyMs: null, detail: 'Koneksi database gagal.' };
  }
}

type StorageStats = {
  status: HealthStatus;
  latencyMs: number | null;
  objectCount: number;
  totalBytes: number;
  truncated: boolean;
  detail: string;
  checkedAt: string;
};

let storageCache: { at: number; value: StorageStats } | null = null;

async function getBackupStorageHealth(force = false): Promise<StorageStats> {
  if (!force && storageCache && Date.now() - storageCache.at < 60_000) {
    return storageCache.value;
  }
  const config = (() => {
    try {
      return readBackupR2Config();
    } catch {
      return null;
    }
  })();
  if (!config) {
    const value: StorageStats = {
      status: 'UNKNOWN',
      latencyMs: null,
      objectCount: 0,
      totalBytes: 0,
      truncated: false,
      detail: 'Bucket backup belum dikonfigurasi.',
      checkedAt: new Date().toISOString(),
    };
    storageCache = { at: Date.now(), value };
    return value;
  }

  const started = Date.now();
  try {
    let token: string | undefined;
    let objectCount = 0;
    let totalBytes = 0;
    let truncated = false;
    const maxObjects = 5_000;
    for (;;) {
      const page = await listObjectsFrom(config, {
        continuationToken: token,
        maxKeys: 1_000,
      });
      objectCount += page.objects.length;
      totalBytes += page.objects.reduce((total, object) => total + object.size, 0);
      if (!page.isTruncated || !page.nextContinuationToken) break;
      if (objectCount >= maxObjects) {
        truncated = true;
        break;
      }
      token = page.nextContinuationToken;
    }
    const latencyMs = Date.now() - started;
    const value: StorageStats = {
      status: latencyMs > 3_000 ? 'DEGRADED' : 'CONNECTED',
      latencyMs,
      objectCount,
      totalBytes,
      truncated,
      detail: truncated
        ? `Daftar objek dibatasi ${maxObjects} objek pada pemeriksaan ini.`
        : 'Bucket backup dapat diakses.',
      checkedAt: new Date().toISOString(),
    };
    storageCache = { at: Date.now(), value };
    return value;
  } catch {
    const value: StorageStats = {
      status: 'DISCONNECTED',
      latencyMs: null,
      objectCount: 0,
      totalBytes: 0,
      truncated: false,
      detail: 'Bucket backup tidak dapat diakses dengan kredensial saat ini.',
      checkedAt: new Date().toISOString(),
    };
    storageCache = { at: Date.now(), value };
    return value;
  }
}

export type BackupOverview = {
  database: { status: HealthStatus; latencyMs: number | null; detail: string };
  storage: StorageStats;
  lastSuccessful: BackupJobView | null;
  latestCompleted: BackupJobView | null;
  latestVerified: BackupJobView | null;
  nextScheduled: {
    id: string;
    name: string;
    type: string;
    nextRunAt: string;
    enabled: boolean;
    health: string;
  } | null;
  readiness: ReadinessResult;
  worker: { healthy: boolean; lastHeartbeatAt: string | null; workerId: string | null };
  scheduler: { healthy: boolean; lastHeartbeatAt: string | null };
  config: BackupConfigStatus;
  counts: {
    total: number;
    completed: number;
    failed: number;
    active: number;
    verified: number;
    pendingVerification: number;
  };
  metrics: {
    windowDays: number;
    successRate: number | null;
    averageDurationMs: number | null;
    p95DurationMs: number | null;
    failedLast7Days: number;
    lastRecoveryPointAgeHours: number | null;
  };
  testRestore: {
    lastCompletedAt: string | null;
    lastStatus: 'COMPLETED' | 'FAILED' | null;
    lastReference: string | null;
  };
  timezone: string;
  rpoHours: number;
  rtoHours: number;
};

export async function getBackupOverview(options?: { forceStorage?: boolean }): Promise<BackupOverview> {
  const db = getDb();
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);

  const [
    databaseHealth,
    storageHealth,
    lastCompletedRows,
    latestVerifiedRows,
    nextScheduleRows,
    workerHeartbeat,
    schedulerHeartbeat,
    totalCount,
    completedCount,
    failedCount,
    activeCount,
    verifiedCount,
    pendingVerificationCount,
    recentJobs,
    failedRecent,
    lastTestRestoreRows,
  ] = await Promise.all([
    getDatabaseHealth(),
    getBackupStorageHealth(options?.forceStorage),
    db
      .select()
      .from(backupJobs)
      .where(and(eq(backupJobs.status, 'COMPLETED'), isNull(backupJobs.deletedAt)))
      .orderBy(desc(backupJobs.completedAt))
      .limit(1),
    db
      .select()
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.status, 'COMPLETED'),
          eq(backupJobs.verificationStatus, 'VERIFIED'),
          isNull(backupJobs.deletedAt),
        ),
      )
      .orderBy(desc(backupJobs.verifiedAt))
      .limit(1),
    db
      .select()
      .from(backupSchedules)
      .where(eq(backupSchedules.enabled, true))
      .orderBy(backupSchedules.nextRunAt)
      .limit(1),
    getWorkerHeartbeat(),
    getSchedulerHeartbeat(),
    db.select({ value: count() }).from(backupJobs).where(isNull(backupJobs.deletedAt)),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(eq(backupJobs.status, 'COMPLETED'), isNull(backupJobs.deletedAt))),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(eq(backupJobs.status, 'FAILED'), isNull(backupJobs.deletedAt))),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(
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
      ),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(eq(backupJobs.verificationStatus, 'VERIFIED'), isNull(backupJobs.deletedAt))),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.status, 'COMPLETED'),
          inArray(backupJobs.verificationStatus, ['PENDING', 'UNKNOWN', 'VERIFYING']),
          isNull(backupJobs.deletedAt),
        ),
      ),
    db
      .select({ durationMs: backupJobs.durationMs, status: backupJobs.status })
      .from(backupJobs)
      .where(
        and(
          inArray(backupJobs.status, ['COMPLETED', 'FAILED', 'CANCELLED']),
          isNull(backupJobs.deletedAt),
          sql`${backupJobs.createdAt} >= ${thirtyDaysAgo}`,
        ),
      ),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.status, 'FAILED'),
          isNull(backupJobs.deletedAt),
          sql`${backupJobs.createdAt} >= ${sevenDaysAgo}`,
        ),
      ),
    db
      .select({
        status: backupRestores.status,
        completedAt: backupRestores.completedAt,
        reference: backupRestores.reference,
      })
      .from(backupRestores)
      .where(eq(backupRestores.kind, 'TEST'))
      .orderBy(desc(backupRestores.requestedAt))
      .limit(10),
  ]);

  const latestCompleted = lastCompletedRows[0] ?? null;
  const latestVerified = latestVerifiedRows[0] ?? null;
  const nextSchedule = nextScheduleRows[0] ?? null;
  const workerHealthy = Boolean(workerHeartbeat.at && now.getTime() - workerHeartbeat.at.getTime() < 15 * 60_000);
  const schedulerHealthy = Boolean(
    schedulerHeartbeat && now.getTime() - schedulerHeartbeat.getTime() < 3 * 60 * 60_000,
  );

  const lastTestRestore = lastTestRestoreRows[0] ?? null;
  const lastCompletedTest = lastTestRestoreRows.find((row) => row.status === 'COMPLETED' && row.completedAt) ?? null;
  const lastFailedTest = lastTestRestoreRows.find((row) => row.status === 'FAILED') ?? null;
  const lastTestStatus =
    lastCompletedTest?.completedAt &&
    (!lastFailedTest || lastCompletedTest.completedAt.getTime() >= (lastFailedTest.completedAt?.getTime() ?? 0))
      ? 'COMPLETED'
      : lastFailedTest
        ? 'FAILED'
        : null;

  const readiness = computeRecoveryReadiness({
    now,
    latestCompletedAt: latestCompleted?.completedAt ?? null,
    latestVerifiedAt: latestVerified?.recoveryPointAt ?? latestVerified?.verifiedAt ?? null,
    latestTestRestoreAt: lastCompletedTest?.completedAt ?? null,
    latestTestRestoreStatus: lastTestStatus,
    rpoHours: BACKUP_RPO_HOURS,
    testRestoreMaxAgeDays: BACKUP_TEST_RESTORE_MAX_AGE_DAYS,
    storageAvailable: storageHealth.status === 'CONNECTED' || storageHealth.status === 'DEGRADED',
    encryptionAvailable: getBackupConfigStatus().encryptionConfigured,
    workerHealthy,
    schedulerHealthy,
  });

  const terminalJobs = recentJobs;
  const completed = terminalJobs.filter((job) => job.status === 'COMPLETED').length;
  const successRate = terminalJobs.length > 0 ? (completed / terminalJobs.length) * 100 : null;
  const durations = terminalJobs
    .filter((job) => job.status === 'COMPLETED' && typeof job.durationMs === 'number')
    .map((job) => job.durationMs as number)
    .sort((a, b) => a - b);
  const averageDurationMs =
    durations.length > 0 ? Math.round(durations.reduce((total, value) => total + value, 0) / durations.length) : null;
  const p95DurationMs =
    durations.length > 0
      ? (durations[Math.min(durations.length - 1, Math.ceil(durations.length * 0.95) - 1)] ?? null)
      : null;

  const requestedByName = latestCompleted
    ? ((
        await db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, latestCompleted.requestedBy ?? ''))
          .limit(1)
      )[0]?.name ?? null)
    : null;

  return {
    database: databaseHealth,
    storage: storageHealth,
    lastSuccessful: latestCompleted ? toJobView(latestCompleted, requestedByName) : null,
    latestCompleted: latestCompleted ? toJobView(latestCompleted, requestedByName) : null,
    latestVerified: latestVerified ? toJobView(latestVerified) : null,
    nextScheduled: nextSchedule?.nextRunAt
      ? {
          id: nextSchedule.id,
          name: nextSchedule.name,
          type: nextSchedule.type,
          nextRunAt: nextSchedule.nextRunAt.toISOString(),
          enabled: nextSchedule.enabled,
          health: computeScheduleHealth(nextSchedule.nextRunAt, now, nextSchedule.enabled),
        }
      : null,
    readiness,
    worker: {
      healthy: workerHealthy,
      lastHeartbeatAt: iso(workerHeartbeat.at),
      workerId: workerHeartbeat.workerId,
    },
    scheduler: {
      healthy: schedulerHealthy,
      lastHeartbeatAt: iso(schedulerHeartbeat),
    },
    config: { ...getBackupConfigStatus(), workerConfigured: Boolean(getBackupWorkerUrl()) },
    counts: {
      total: totalCount[0]?.value ?? 0,
      completed: completedCount[0]?.value ?? 0,
      failed: failedCount[0]?.value ?? 0,
      active: activeCount[0]?.value ?? 0,
      verified: verifiedCount[0]?.value ?? 0,
      pendingVerification: pendingVerificationCount[0]?.value ?? 0,
    },
    metrics: {
      windowDays: 30,
      successRate,
      averageDurationMs,
      p95DurationMs,
      failedLast7Days: failedRecent[0]?.value ?? 0,
      lastRecoveryPointAgeHours: latestVerified?.recoveryPointAt
        ? (now.getTime() - latestVerified.recoveryPointAt.getTime()) / 3_600_000
        : null,
    },
    testRestore: {
      lastCompletedAt: iso(lastCompletedTest?.completedAt ?? null),
      lastStatus: lastTestStatus,
      lastReference: lastCompletedTest?.reference ?? lastFailedTest?.reference ?? null,
    },
    timezone: BACKUP_TIMEZONE,
    rpoHours: BACKUP_RPO_HOURS,
    rtoHours: 2,
  };
}

export type BackupHistoryFilters = {
  page?: number;
  perPage?: number;
  type?: string;
  status?: string;
  trigger?: string;
  integrity?: string;
  from?: string;
  to?: string;
  sort?: string;
  search?: string;
};

function parseJakartaDate(value: string | undefined, endOfDay = false): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const TYPES = ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const;
const STATUSES = [
  'QUEUED',
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'COMPLETED',
  'FAILED',
  'CANCEL_REQUESTED',
  'CANCELLED',
] as const;
const TRIGGERS = ['MANUAL', 'SCHEDULED', 'SYSTEM', 'RECOVERY_SAFETY'] as const;
const INTEGRITY = ['PENDING', 'VERIFYING', 'VERIFIED', 'FAILED', 'UNKNOWN'] as const;

export async function getBackupHistory(filters: BackupHistoryFilters = {}) {
  const page = Math.max(1, Math.trunc(filters.page ?? 1));
  const perPage = Math.min(100, Math.max(5, Math.trunc(filters.perPage ?? 20)));
  const conditions = [isNull(backupJobs.deletedAt)];
  if (filters.type && TYPES.includes(filters.type as (typeof TYPES)[number])) {
    conditions.push(eq(backupJobs.type, filters.type as (typeof TYPES)[number]));
  }
  if (filters.status && STATUSES.includes(filters.status as (typeof STATUSES)[number])) {
    conditions.push(eq(backupJobs.status, filters.status as (typeof STATUSES)[number]));
  }
  if (filters.trigger && TRIGGERS.includes(filters.trigger as (typeof TRIGGERS)[number])) {
    conditions.push(eq(backupJobs.trigger, filters.trigger as (typeof TRIGGERS)[number]));
  }
  if (filters.integrity && INTEGRITY.includes(filters.integrity as (typeof INTEGRITY)[number])) {
    conditions.push(eq(backupJobs.verificationStatus, filters.integrity as (typeof INTEGRITY)[number]));
  }
  if (filters.search?.trim()) {
    conditions.push(ilike(backupJobs.reference, `%${filters.search.trim()}%`));
  }
  const fromDate = parseJakartaDate(filters.from);
  if (fromDate) conditions.push(gte(backupJobs.createdAt, fromDate));
  const toDate = parseJakartaDate(filters.to, true);
  if (toDate) conditions.push(lte(backupJobs.createdAt, toDate));

  const where = and(...conditions);
  const db = getDb();
  const orderBy =
    filters.sort === 'oldest'
      ? asc(backupJobs.createdAt)
      : filters.sort === 'largest'
        ? desc(sql`${backupJobs.fileSizeBytes} NULLS LAST`)
        : filters.sort === 'smallest'
          ? asc(sql`${backupJobs.fileSizeBytes} NULLS LAST`)
          : desc(backupJobs.createdAt);
  const [totalRows, rows] = await Promise.all([
    db.select({ value: count() }).from(backupJobs).where(where),
    db
      .select({ job: backupJobs, requestedByName: users.name })
      .from(backupJobs)
      .leftJoin(users, eq(users.id, backupJobs.requestedBy))
      .where(where)
      .orderBy(orderBy)
      .limit(perPage)
      .offset((page - 1) * perPage),
  ]);

  const total = totalRows[0]?.value ?? 0;
  return {
    items: rows.map((row) => toJobView(row.job, row.requestedByName)),
    total,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

export async function getBackupJobDetail(jobId: string) {
  const db = getDb();
  const [row] = await db
    .select({ job: backupJobs, requestedByName: users.name })
    .from(backupJobs)
    .leftJoin(users, eq(users.id, backupJobs.requestedBy))
    .where(eq(backupJobs.id, jobId))
    .limit(1);
  if (!row) return null;

  const [events, verifications, restores] = await Promise.all([
    db.select().from(backupJobEvents).where(eq(backupJobEvents.jobId, jobId)).orderBy(backupJobEvents.createdAt),
    db
      .select()
      .from(backupVerifications)
      .where(eq(backupVerifications.jobId, jobId))
      .orderBy(desc(backupVerifications.checkedAt))
      .limit(20),
    db
      .select()
      .from(backupRestores)
      .where(eq(backupRestores.backupJobId, jobId))
      .orderBy(desc(backupRestores.requestedAt))
      .limit(10),
  ]);

  return {
    job: toJobView(row.job, row.requestedByName),
    events: events.map((event) => ({
      id: event.id,
      status: event.status,
      stage: event.stage,
      message: event.message,
      createdAt: event.createdAt.toISOString(),
    })),
    verifications: verifications.map((verification) => ({
      id: verification.id,
      status: verification.status,
      method: verification.method,
      checksumExpected: verification.checksumExpected,
      checksumActual: verification.checksumActual,
      details: verification.details,
      checkedBy: verification.checkedBy,
      checkedAt: verification.checkedAt.toISOString(),
    })),
    restores: restores.map((restore) => ({
      id: restore.id,
      reference: restore.reference,
      kind: restore.kind,
      status: restore.status,
      requestedAt: restore.requestedAt.toISOString(),
      completedAt: iso(restore.completedAt),
      errorMessage: restore.errorMessage,
    })),
  };
}

export type BackupRestoreView = {
  id: string;
  reference: string;
  backupJobId: string;
  backupReference: string;
  backupType: string;
  backupVerification: string;
  kind: 'TEST' | 'PRODUCTION';
  status: string;
  requestedByName: string | null;
  requestedById: string | null;
  requestedAt: string;
  requestReason: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  targetType: string | null;
  targetIdentifier: string | null;
  startedAt: string | null;
  completedAt: string | null;
  resultSummary: Record<string, unknown> | null;
  errorMessage: string | null;
};

export async function getBackupRestores(limit = 50): Promise<BackupRestoreView[]> {
  const db = getDb();
  const requestedUser = alias(users, 'requested_user');
  const approvedUser = alias(users, 'approved_user');
  const rows = await db
    .select({
      restore: backupRestores,
      backupReference: backupJobs.reference,
      backupType: backupJobs.type,
      backupVerification: backupJobs.verificationStatus,
      requestedByName: requestedUser.name,
      approvedByName: approvedUser.name,
    })
    .from(backupRestores)
    .innerJoin(backupJobs, eq(backupJobs.id, backupRestores.backupJobId))
    .leftJoin(requestedUser, eq(requestedUser.id, backupRestores.requestedBy))
    .leftJoin(approvedUser, eq(approvedUser.id, backupRestores.approvedBy))
    .orderBy(desc(backupRestores.requestedAt))
    .limit(Math.min(200, Math.max(1, limit)));

  return rows.map(({ restore, backupReference, backupType, backupVerification, requestedByName, approvedByName }) => ({
    id: restore.id,
    reference: restore.reference,
    backupJobId: restore.backupJobId,
    backupReference,
    backupType,
    backupVerification,
    kind: restore.kind,
    status: restore.status,
    requestedByName,
    requestedById: restore.requestedBy,
    requestedAt: restore.requestedAt.toISOString(),
    requestReason: restore.requestReason,
    approvedByName,
    approvedAt: iso(restore.approvedAt),
    rejectedAt: iso(restore.rejectedAt),
    rejectionReason: restore.rejectionReason,
    targetType: restore.targetType,
    targetIdentifier: restore.targetIdentifier,
    startedAt: iso(restore.startedAt),
    completedAt: iso(restore.completedAt),
    resultSummary:
      restore.resultSummary && typeof restore.resultSummary === 'object'
        ? (restore.resultSummary as Record<string, unknown>)
        : null,
    errorMessage: restore.errorMessage,
  }));
}

export async function getBackupAuditLogs(limit = 100) {
  const db = getDb();
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      meta: auditLogs.meta,
      createdAt: auditLogs.createdAt,
      actorName: users.name,
      actorEmail: users.email,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(
      or(like(auditLogs.action, 'backup.%'), like(auditLogs.action, 'backup_%'), like(auditLogs.action, 'restore.%')),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(200, Math.max(1, limit)));

  return rows.map((row) => ({
    ...row,
    meta: row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function getVerifiedBackups(limit = 50): Promise<BackupJobView[]> {
  const db = getDb();
  const rows = await db
    .select({ job: backupJobs, requestedByName: users.name })
    .from(backupJobs)
    .leftJoin(users, eq(users.id, backupJobs.requestedBy))
    .where(
      and(
        eq(backupJobs.status, 'COMPLETED'),
        eq(backupJobs.verificationStatus, 'VERIFIED'),
        isNull(backupJobs.deletedAt),
      ),
    )
    .orderBy(desc(backupJobs.completedAt))
    .limit(Math.min(100, Math.max(1, limit)));
  return rows.map((row) => toJobView(row.job, row.requestedByName));
}
