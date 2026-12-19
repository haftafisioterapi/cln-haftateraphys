import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, like, lt, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '@/db';
import {
  auditLogs,
  backupJobEvents,
  backupJobs,
  backupRestores,
  backupSchedules,
  backupVerifications,
  backupStatusEnum,
  backupTriggerEnum,
  backupTypeEnum,
  backupVerificationStatusEnum,
  users,
} from '@/db/schema';
import { listObjectsFrom } from '@/lib/storage/r2';
import {
  BACKUP_RPO_HOURS,
  BACKUP_RTO_HOURS,
  BACKUP_TEST_RESTORE_MAX_AGE_DAYS,
  BACKUP_TIMEZONE,
  getBackupConfigStatus,
  getTestRestoreAvailability,
  readBackupR2Config,
  resolveTestRestoreTargets,
  type BackupConfigStatus,
  type TestRestoreAvailability,
} from '@/lib/backup/config';
import { loadManifest } from '@/lib/backup/storage';
import { inspectRecoverySource } from '@/lib/backup/restore';
import { getSchedulerHeartbeat } from '@/lib/backup/scheduler';
import { getWorkerHeartbeat } from '@/lib/backup/dispatch';
import { computeRecoveryReadiness, computeScheduleHealth, RECOVERY_SOURCE_LABEL, type ReadinessResult, type RecoverySourceCode } from '@/lib/backup/readiness';
import type { BackupJobType } from '@/lib/backup/jobs';
import { isCancellable } from '@/lib/backup/state';
import { validateBackupHistoryDates } from '@/lib/validators/backup';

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
  testRestoreSourceCode?: RecoverySourceCode;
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
    metadata: job.metadata && typeof job.metadata === 'object' && 'pgDumpClient' in job.metadata &&
      typeof job.metadata.pgDumpClient === 'string' ? { pgDumpClient: job.metadata.pgDumpClient } : null,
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
  status: HealthStatus | 'NOT_CONFIGURED';
  latencyMs: number | null;
  objectCount: number | null;
  totalBytes: number | null;
  truncated: boolean;
  detail: string;
  checkedAt: string | null;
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
      status: 'NOT_CONFIGURED',
      latencyMs: null,
      objectCount: null,
      totalBytes: null,
      truncated: false,
      detail: 'Bucket backup belum dikonfigurasi.',
      checkedAt: null,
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
    const maxPages = 5;
    const signal = AbortSignal.timeout(8_000);
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const page = await listObjectsFrom(config, {
        continuationToken: token,
        maxKeys: 1_000,
        signal,
      });
      objectCount += page.objects.length;
      totalBytes += page.objects.reduce((total, object) => total + object.size, 0);
      if (!page.isTruncated) break;
      if (!page.nextContinuationToken || page.nextContinuationToken === token) {
        throw new Error('Daftar objek tidak dapat dilanjutkan.');
      }
      if (objectCount >= maxObjects || pageIndex === maxPages - 1) {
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
      objectCount: null,
      totalBytes: null,
      truncated: false,
      detail: 'Bucket backup tidak dapat diakses dengan kredensial saat ini.',
      checkedAt: new Date().toISOString(),
    };
    storageCache = { at: Date.now(), value };
    return value;
  }
}

export type BackupOverview = {
  generatedAtMs: number;
  database: { status: HealthStatus; latencyMs: number | null; detail: string };
  storage: StorageStats;
  lastSuccessful: BackupJobView | null;
  latestCompleted: BackupJobView | null;
  latestVerified: BackupJobView | null;
  latestRecoverableDatabase: BackupJobView | null;
  nextScheduled: {
    id: string;
    name: string;
    type: string;
    nextRunAt: string;
    enabled: boolean;
    health: string;
  } | null;
  readiness: ReadinessResult;
  readinessByType: Record<BackupJobType, ReadinessResult>;
  recoverySourceByType: Record<BackupJobType, { reference: string; code: RecoverySourceCode } | null>;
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
    lastSuccessfulAt: string | null;
    lastSuccessfulReference: string | null;
  };
  timezone: string;
  rpoHours: number;
  rtoHours: number;
};

export async function getBackupOverview(options?: {
  forceStorage?: boolean;
  testRestoreAvailability?: TestRestoreAvailability;
}): Promise<BackupOverview> {
  const db = getDb();
  const backupRecord = and(eq(backupJobs.operation, 'BACKUP'), isNull(backupJobs.deletedAt));
  const testRestoreAvailability = options?.testRestoreAvailability ?? getTestRestoreAvailability();
  const testRestoreTargetIdentities = Object.fromEntries(TYPES.map((type) => {
    if (testRestoreAvailability[type] !== 'READY') return [type, null];
    try {
      return [type, resolveTestRestoreTargets(type).identity];
    } catch {
      return [type, null];
    }
  })) as Record<BackupJobType, string | null>;
  const currentTestRestoreTargetIds = [...new Set(Object.values(testRestoreTargetIdentities).filter(
    (identity): identity is string => identity !== null,
  ))];
  const verifiedRecords = Promise.all(TYPES.map((type) => db.select().from(backupJobs)
    .where(and(eq(backupJobs.type, type), eq(backupJobs.status, 'COMPLETED'),
      eq(backupJobs.verificationStatus, 'VERIFIED'), backupRecord))
    .orderBy(sql`${backupJobs.recoveryPointAt} desc nulls last`, desc(backupJobs.completedAt)).limit(8)));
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
    currentTestRestoreRows,
  ] = await Promise.all([
    getDatabaseHealth(),
    getBackupStorageHealth(options?.forceStorage),
    db
      .select({ job: backupJobs, requestedByName: users.name })
      .from(backupJobs)
      .leftJoin(users, eq(users.id, backupJobs.requestedBy))
      .where(and(eq(backupJobs.status, 'COMPLETED'), backupRecord))
      .orderBy(desc(backupJobs.completedAt))
      .limit(1),
    verifiedRecords,
    db
      .select()
      .from(backupSchedules)
      .where(eq(backupSchedules.enabled, true))
      .orderBy(backupSchedules.nextRunAt)
      .limit(1),
    getWorkerHeartbeat(),
    getSchedulerHeartbeat(),
    db.select({ value: count() }).from(backupJobs).where(backupRecord),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(eq(backupJobs.status, 'COMPLETED'), backupRecord)),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(eq(backupJobs.status, 'FAILED'), backupRecord)),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(backupRecord, inArray(backupJobs.status, [
        'QUEUED',
        'PROCESSING',
        'DUMPING',
        'COMPRESSING',
        'ENCRYPTING',
        'UPLOADING',
        'VERIFYING',
        'CANCEL_REQUESTED',
      ]))),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(and(eq(backupJobs.verificationStatus, 'VERIFIED'), backupRecord)),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.status, 'COMPLETED'),
          inArray(backupJobs.verificationStatus, ['PENDING', 'UNKNOWN', 'VERIFYING']),
          backupRecord,
        ),
      ),
    db
      .select({ durationMs: backupJobs.durationMs, status: backupJobs.status })
      .from(backupJobs)
      .where(
        and(
          inArray(backupJobs.status, ['COMPLETED', 'FAILED', 'CANCELLED']),
          backupRecord,
          sql`${backupJobs.createdAt} >= ${thirtyDaysAgo}`,
        ),
      ),
    db
      .select({ value: count() })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.status, 'FAILED'),
          backupRecord,
          sql`${backupJobs.createdAt} >= ${sevenDaysAgo}`,
        ),
      ),
    db
      .selectDistinctOn([backupJobs.type, backupRestores.status, sql`(${backupRestores.resultSummary} ? 'components')`], {
        type: backupJobs.type,
        status: backupRestores.status,
        completedAt: backupRestores.completedAt,
        startedAt: backupRestores.startedAt,
        reference: backupRestores.reference,
        hasComponents: sql<boolean>`coalesce(${backupRestores.resultSummary} ? 'components', false)`,
        evidence: backupRestores.resultSummary,
      })
      .from(backupRestores)
      .innerJoin(backupJobs, eq(backupJobs.id, backupRestores.backupJobId))
      .where(and(eq(backupRestores.kind, 'TEST'), inArray(backupRestores.status, ['COMPLETED', 'FAILED'])))
      .orderBy(backupJobs.type, backupRestores.status, sql`(${backupRestores.resultSummary} ? 'components')`,
        sql`${backupRestores.completedAt} desc nulls last`),
    currentTestRestoreTargetIds.length > 0
      ? db
        .selectDistinctOn([backupJobs.type, backupRestores.status, sql`(${backupRestores.resultSummary} ? 'components')`, backupRestores.targetIdentifier], {
          type: backupJobs.type,
          status: backupRestores.status,
          completedAt: backupRestores.completedAt,
          startedAt: backupRestores.startedAt,
          reference: backupRestores.reference,
          targetIdentifier: backupRestores.targetIdentifier,
          hasComponents: sql<boolean>`coalesce(${backupRestores.resultSummary} ? 'components', false)`,
          evidence: backupRestores.resultSummary,
        })
        .from(backupRestores)
        .innerJoin(backupJobs, eq(backupJobs.id, backupRestores.backupJobId))
        .where(and(
          eq(backupRestores.kind, 'TEST'),
          inArray(backupRestores.status, ['COMPLETED', 'FAILED']),
          inArray(backupRestores.targetIdentifier, currentTestRestoreTargetIds),
        ))
        .orderBy(backupJobs.type, backupRestores.status, sql`(${backupRestores.resultSummary} ? 'components')`,
          backupRestores.targetIdentifier, sql`${backupRestores.completedAt} desc nulls last`)
      : Promise.resolve([]),
  ]);

  const lastCompleted = lastCompletedRows[0];
  const latestCompleted = lastCompleted?.job ?? null;
  const sortedVerified = latestVerifiedRows.flat().sort((a, b) =>
    (b.recoveryPointAt?.getTime() ?? 0) - (a.recoveryPointAt?.getTime() ?? 0));
  const latestVerified = sortedVerified.find((row) => row.type !== 'DOCUMENTS') ?? null;
  const nextSchedule = nextScheduleRows[0] ?? null;
  const workerHealthy = Boolean(workerHeartbeat.at && now.getTime() - workerHeartbeat.at.getTime() < 15 * 60_000);
  const schedulerHealthy = Boolean(
    schedulerHeartbeat && now.getTime() - schedulerHeartbeat.getTime() < 3 * 60 * 60_000,
  );

  const config = getBackupConfigStatus();
  const storageAvailable = storageHealth.status === 'CONNECTED' || storageHealth.status === 'DEGRADED';
  const testRows = lastTestRestoreRows.sort((a, b) =>
    (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
  const lastTest = testRows.find((row) => row.completedAt);
  const lastSuccessfulTest = testRows.find((row) => row.completedAt && row.status === 'COMPLETED');
  const sourceDeadline = AbortSignal.timeout(6_000);
  const sources = await Promise.all(latestVerifiedRows.map(async (rows) => {
    let first: { job: JobRow; evidence: Awaited<ReturnType<typeof inspectRecoverySource>> } | null = null;
    for (const job of rows) {
      const evidence = await inspectRecoverySource(job, { storageAvailable, signal: sourceDeadline });
      first ??= { job, evidence };
      if (evidence.code === 'AVAILABLE' && evidence.recoveryPointAt) return { first, available: { job, evidence } };
      if (!storageAvailable || !config.encryptionConfigured || sourceDeadline.aborted) break;
    }
    return { first, available: null };
  }));
  const availabilityForType = (type: BackupJobType) => sources.filter((_, index) =>
    TYPES[index] === type || (type !== 'FULL_SYSTEM' && TYPES[index] === 'FULL_SYSTEM'));
  const compareRecoveryPoints = (first: Date | null, second: Date | null) =>
    (second?.getTime() ?? -Infinity) - (first?.getTime() ?? -Infinity);
  const latestRecoverableForType = (type: BackupJobType) => availabilityForType(type)
    .flatMap((source) => source.available ? [source.available] : [])
    .sort((a, b) => compareRecoveryPoints(a.evidence.recoveryPointAt, b.evidence.recoveryPointAt))[0] ?? null;
  const latestRecoverableDb = latestRecoverableForType('DATABASE');
  const recoverySourceByType: BackupOverview['recoverySourceByType'] = {
    DATABASE: null, DOCUMENTS: null, FULL_SYSTEM: null,
  };
  const readinessByType = Object.fromEntries(TYPES.map((type) => {
    const newest = availabilityForType(type).flatMap((source) => source.first ? [source.first] : [])
      .sort((a, b) => compareRecoveryPoints(a.evidence.recoveryPointAt, b.evidence.recoveryPointAt))[0];
    const recoverable = latestRecoverableForType(type);
    const sourceCode = newest?.evidence.code === 'AVAILABLE' && !newest.evidence.recoveryPointAt
      ? 'RECOVERY_POINT_MISSING'
      : newest?.evidence.code;
    if (newest && sourceCode) recoverySourceByType[type] = { reference: newest.job.reference, code: sourceCode };
    const latestSourceIssue = newest && sourceCode && sourceCode !== 'AVAILABLE' &&
      !['KEYRING_MISSING', 'KEYRING_INVALID', 'BACKUP_STORAGE_UNAVAILABLE'].includes(sourceCode)
      ? `${newest.job.reference} · ${RECOVERY_SOURCE_LABEL[sourceCode]}`
      : undefined;
    const typeCanRestoreOnConfiguredTarget = type === 'DATABASE'
      ? testRestoreAvailability.DATABASE === 'READY' || testRestoreAvailability.FULL_SYSTEM === 'READY'
      : type === 'DOCUMENTS'
        ? testRestoreAvailability.DOCUMENTS === 'READY' || testRestoreAvailability.FULL_SYSTEM === 'READY'
        : testRestoreAvailability.FULL_SYSTEM === 'READY';
    const test = [...currentTestRestoreRows]
      .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
      .find((row) => {
        if (!row.completedAt) return false;
        if (row.targetIdentifier !== testRestoreTargetIdentities[row.type]) return false;
        if (type === 'DATABASE') return row.type === 'DATABASE' || (row.type === 'FULL_SYSTEM' && (!row.hasComponents || row.status === 'COMPLETED'));
        if (type === 'DOCUMENTS' && row.type === 'FULL_SYSTEM') return row.hasComponents && row.status === 'COMPLETED';
        return row.type === type && (row.hasComponents || row.status === 'FAILED');
      });
    const evidence = test?.evidence as { components?: { database?: { snapshotEquivalenceVerified?: boolean } } } | null | undefined;
    const result = computeRecoveryReadiness({
      now,
      latestCompletedAt: newest?.job.completedAt ?? null,
      latestVerifiedAt: recoverable?.evidence.recoveryPointAt ?? null,
      latestTestRestoreAt: test?.completedAt ?? null,
      latestTestRestoreStatus: test?.status === 'COMPLETED' || test?.status === 'FAILED' ? test.status : null,
      testRestoreTargetReady: typeCanRestoreOnConfiguredTarget,
      rpoHours: BACKUP_RPO_HOURS,
      testRestoreMaxAgeDays: BACKUP_TEST_RESTORE_MAX_AGE_DAYS,
      storageAvailable,
      encryptionAvailable: config.encryptionConfigured,
      encryptionIssue: config.encryptionStatus === 'AVAILABLE' ? undefined : RECOVERY_SOURCE_LABEL[config.encryptionStatus],
      sourceIssue: latestSourceIssue,
      sourceBlocked: sourceCode === 'HISTORICAL_KEY_UNAVAILABLE' && !recoverable,
      snapshotEquivalenceVerified: type === 'DOCUMENTS' ? undefined
        : test?.status === 'COMPLETED' && evidence?.components?.database?.snapshotEquivalenceVerified === true,
      workerHealthy,
      schedulerHealthy,
    });
    const unmet: string[] = [];
    if (recoverable?.evidence.hasSnapshotFingerprint === false) {
      unmet.push(`${recoverable.job.reference} · Manifest lama tanpa fingerprint snapshot.`);
    }
    if (test?.status === 'COMPLETED' && test.completedAt && test.startedAt &&
        test.completedAt.getTime() - test.startedAt.getTime() > BACKUP_RTO_HOURS * 3_600_000) {
      unmet.push(`Durasi eksekusi uji melampaui RTO ${BACKUP_RTO_HOURS} jam.`);
    }
    return [type, unmet.length > 0
      ? { ...result, status: result.status === 'VERIFIED' ? 'WARNING' : result.status,
          reasons: result.status === 'VERIFIED' ? unmet : [...result.reasons, ...unmet] }
      : result];
  })) as BackupOverview['readinessByType'];
  const readiness = readinessByType.FULL_SYSTEM;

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

  const latestCompletedView = lastCompleted ? toJobView(lastCompleted.job, lastCompleted.requestedByName) : null;

  return {
    generatedAtMs: Date.now(),
    database: databaseHealth,
    storage: storageHealth,
    lastSuccessful: latestCompletedView,
    latestCompleted: latestCompletedView,
    latestVerified: latestVerified ? toJobView(latestVerified) : null,
    latestRecoverableDatabase: latestRecoverableDb
      ? toJobView({ ...latestRecoverableDb.job, recoveryPointAt: latestRecoverableDb.evidence.recoveryPointAt })
      : null,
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
    readinessByType,
    recoverySourceByType,
    worker: {
      healthy: workerHealthy,
      lastHeartbeatAt: iso(workerHeartbeat.at),
      workerId: workerHeartbeat.workerId,
    },
    scheduler: {
      healthy: schedulerHealthy,
      lastHeartbeatAt: iso(schedulerHeartbeat),
    },
    config,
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
      lastRecoveryPointAgeHours: latestRecoverableDb?.evidence.recoveryPointAt
        ? (now.getTime() - latestRecoverableDb.evidence.recoveryPointAt.getTime()) / 3_600_000
        : null,
    },
    testRestore: {
      lastCompletedAt: iso(lastTest?.completedAt),
      lastStatus: lastTest?.status === 'COMPLETED' || lastTest?.status === 'FAILED' ? lastTest.status : null,
      lastReference: lastTest?.reference ?? null,
      lastSuccessfulAt: iso(lastSuccessfulTest?.completedAt),
      lastSuccessfulReference: lastSuccessfulTest?.reference ?? null,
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

const TYPES = backupTypeEnum.enumValues;
const STATUSES = backupStatusEnum.enumValues;
const TRIGGERS = backupTriggerEnum.enumValues;
const INTEGRITY = backupVerificationStatusEnum.enumValues;

export async function getBackupHistory(filters: BackupHistoryFilters = {}) {
  const rawPage = filters.page ?? 1;
  const requestedPage = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
  const rawPerPage = filters.perPage ?? 20;
  const perPage = Number.isFinite(rawPerPage) ? Math.min(100, Math.max(5, Math.trunc(rawPerPage))) : 20;
  const conditions = [eq(backupJobs.operation, 'BACKUP'), isNull(backupJobs.deletedAt)];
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
  const search = filters.search?.trim().slice(0, 100);
  if (search) {
    const pattern = search.replace(/[\\%_]/g, '\\$&');
    conditions.push(ilike(backupJobs.reference, `%${pattern}%`));
  }

  const { from, to } = validateBackupHistoryDates(filters.from, filters.to);
  if (from) conditions.push(gte(backupJobs.createdAt, new Date(`${from}T00:00:00+07:00`)));
  if (to) {
    const jakartaMidnight = new Date(`${to}T00:00:00+07:00`);
    conditions.push(lt(backupJobs.createdAt, new Date(jakartaMidnight.getTime() + 86_400_000)));
  }

  const where = and(...conditions);
  const db = getDb();
  const orderBy =
    filters.sort === 'oldest'
      ? asc(backupJobs.createdAt)
      : filters.sort === 'largest'
        ? sql`${backupJobs.fileSizeBytes} desc nulls last`
        : filters.sort === 'smallest'
          ? sql`${backupJobs.fileSizeBytes} asc nulls last`
          : desc(backupJobs.createdAt);
  const [totalRow] = await db.select({ value: count() }).from(backupJobs).where(where);
  const total = totalRow?.value ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(requestedPage, totalPages);
  const rows = await db
    .select({
      id: backupJobs.id,
      reference: backupJobs.reference,
      type: backupJobs.type,
      operation: backupJobs.operation,
      status: backupJobs.status,
      stage: backupJobs.stage,
      trigger: backupJobs.trigger,
      requestedByName: users.name,
      createdAt: backupJobs.createdAt,
      completedAt: backupJobs.completedAt,
      recoveryPointAt: backupJobs.recoveryPointAt,
      fileSizeBytes: backupJobs.fileSizeBytes,
      durationMs: backupJobs.durationMs,
      verificationStatus: backupJobs.verificationStatus,
      hasArchive: sql<boolean>`${backupJobs.archiveObjectKey} is not null`,
      hasManifest: sql<boolean>`${backupJobs.manifestObjectKey} is not null`,
    })
    .from(backupJobs)
    .leftJoin(users, eq(users.id, backupJobs.requestedBy))
    .where(where)
    .orderBy(orderBy, desc(backupJobs.id))
    .limit(perPage)
    .offset((page - 1) * perPage);

  return {
    items: rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      completedAt: iso(row.completedAt),
      recoveryPointAt: iso(row.recoveryPointAt),
      canCancel: isCancellable(row.status, row.operation),
    })),
    total,
    page,
    perPage,
    totalPages,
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

  const job = toJobView(row.job, row.requestedByName);
  let documentPrefix: string | null = null;
  if (row.job.operation === 'BACKUP' && row.job.verificationStatus === 'VERIFIED' &&
      row.job.manifestObjectKey && !row.job.deletedAt && (!job.encryptionKeyId || job.type !== 'DATABASE')) {
    try {
      const { manifest, signatureValid } = await loadManifest(row.job, true);
      if (signatureValid && manifest.jobId === job.id && manifest.backupId === job.reference) {
        job.encryptionKeyId ??= manifest.archive?.encryption.keyId ?? manifest.signature?.keyId ?? null;
        documentPrefix = manifest.documents?.prefix ?? null;
      }
    } catch {
      // A legacy key remains unknown if the signed manifest cannot be verified.
    }
  }
  return {
    job,
    documentPrefix,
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
  approvedById: string | null;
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

export async function getBackupRestores(limit = 50, pinnedRestoreId?: string | null): Promise<BackupRestoreView[]> {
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
    // Keep the persisted freeze-bound request in the result even when it is
    // older than the normal history window. The pin is an ID read from the
    // authoritative freeze state, never from client input.
    .orderBy(
      ...(pinnedRestoreId
        ? [sql`case when ${backupRestores.id} = ${pinnedRestoreId}::uuid then 0 else 1 end`, desc(backupRestores.requestedAt)]
        : [desc(backupRestores.requestedAt)]),
    )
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
    approvedById: restore.approvedBy,
    approvedAt: iso(restore.approvedAt),
    rejectedAt: iso(restore.rejectedAt),
    rejectionReason: restore.rejectionReason,
    targetType: restore.targetType,
    targetIdentifier: restore.targetIdentifier,
    startedAt: iso(restore.startedAt),
    completedAt: iso(restore.completedAt),
    resultSummary: projectRecoveryResultSummary(restore.resultSummary),
    errorMessage: restore.errorMessage,
  }));
}

/** Explicit safe projection: never expose grant digests, credential stamps, or owner-authorization material. */
export function projectRecoveryResultSummary(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const allowed = [
    'components', 'partial', 'cancellationReason', 'revocation',
    'authorizationMode', 'outcome', 'reason', 'rollbackPlan', 'incident',
    'estimatedDataLossMinutes', 'emergencyRequestId', 'emergencyTarget',
    'emergencyManifest', 'emergencySafetyBackupId', 'emergencyFreezeGeneration',
    'verificationDrill', 'closedBy', 'evidenceReference',
  ] as const;
  return Object.fromEntries(allowed.filter((key) => key in source).map((key) => [key, source[key]]));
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

export async function getVerifiedBackups(limit = 50, testTargets?: TestRestoreAvailability): Promise<BackupJobView[]> {
  const db = getDb();
  const rows = await db
    .select({ job: backupJobs, requestedByName: users.name })
    .from(backupJobs)
    .leftJoin(users, eq(users.id, backupJobs.requestedBy))
    .where(
      and(
        eq(backupJobs.operation, 'BACKUP'),
        eq(backupJobs.status, 'COMPLETED'),
        sql`${backupJobs.manifestObjectKey} is not null`,
        sql`not (coalesce(${backupJobs.metadata}, '{}'::jsonb) ? 'artifactDeletion')`,
        eq(backupJobs.verificationStatus, 'VERIFIED'),
        isNull(backupJobs.deletedAt),
      ),
    )
    .orderBy(desc(backupJobs.completedAt))
    .limit(Math.min(100, Math.max(1, limit)));
  const backups: BackupJobView[] = [];
  const sourceDeadline = AbortSignal.timeout(6_000);
  for (let index = 0; index < rows.length; index += 5) {
    const batch = rows.slice(index, index + 5);
    backups.push(...await Promise.all(batch.map(async ({ job, requestedByName }) => {
      const view = toJobView(job, requestedByName);
      if (testTargets?.[job.type] === 'READY') {
        const evidence = await inspectRecoverySource(job, { signal: sourceDeadline });
        view.testRestoreSourceCode = evidence.code;
      }
      return view;
    })));
  }
  return backups;
}
