import { describe, expect, it, vi } from 'vitest';
import { computeRecoveryReadiness, computeScheduleHealth, evaluateRecoveryPointRpo } from '@/lib/backup/readiness';
import { applyRetentionPolicy, selectDeletableBackups, DEFAULT_RETENTION_POLICY } from '@/lib/backup/retention';
import type { BackupJob } from '@/lib/backup/jobs';

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  write: vi.fn(),
  deleteObjects: vi.fn(),
  loadManifest: vi.fn(),
}));
vi.mock('@/db', () => ({
  getDb: () => ({ select: mocks.select, update: mocks.write, insert: mocks.write }),
}));
vi.mock('@/lib/backup/storage', () => ({ deleteBackupObjects: mocks.deleteObjects, loadManifest: mocks.loadManifest }));

const NOW = new Date('2026-12-12T12:00:00Z');

function job(overrides: Partial<BackupJob>): BackupJob {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    reference: overrides.reference ?? 'BKP-TEST',
    idempotencyKey: overrides.idempotencyKey ?? crypto.randomUUID(),
    type: overrides.type ?? 'DATABASE',
    operation: 'BACKUP',
    trigger: 'SCHEDULED',
    status: overrides.status ?? 'COMPLETED',
    stage: null,
    requestedBy: null,
    requestedAt: NOW,
    recoveryPointAt: NOW,
    startedAt: NOW,
    completedAt: NOW,
    durationMs: 1000,
    fileSizeBytes: 1024,
    checksumSha256: null,
    archiveObjectKey: null,
    manifestObjectKey: null,
    manifestChecksumSha256: null,
    encryptionKeyId: null,
    encryptionAlgorithm: null,
    compression: null,
    formatVersion: null,
    verificationStatus: overrides.verificationStatus ?? 'VERIFIED',
    verificationCheckedAt: NOW,
    verifiedAt: NOW,
    consistencyStatus: 'UNKNOWN',
    consistencyCheckedAt: null,
    databaseTableCount: null,
    databaseObjectCount: null,
    documentObjectCount: null,
    documentTotalBytes: null,
    sourceEnvironment: 'test',
    applicationVersion: '0',
    gitCommitSha: null,
    migrationVersion: null,
    postgresVersion: null,
    errorCode: null,
    errorMessage: null,
    retryCount: 0,
    maxRetries: 3,
    attempt: 0,
    nextAttemptAt: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    heartbeatAt: null,
    cancelRequestedAt: null,
    cancelledAt: null,
    requestedByIp: null,
    notes: null,
    metadata: overrides.metadata ?? null,
    deletedAt: overrides.deletedAt ?? null,
    deletedBy: null,
    createdAt: overrides.createdAt ?? NOW,
    updatedAt: NOW,
  };
}

describe('recovery readiness', () => {
  const base = {
    now: NOW,
    latestCompletedAt: new Date('2026-12-12T09:00:00Z'),
    latestVerifiedAt: new Date('2026-12-12T09:00:00Z'),
    latestTestRestoreAt: new Date('2026-12-01T00:00:00Z'),
    latestTestRestoreStatus: 'COMPLETED' as const,
    testRestoreTargetReady: true,
    rpoHours: 6,
    testRestoreMaxAgeDays: 31,
    storageAvailable: true,
    encryptionAvailable: true,
    workerHealthy: true,
    schedulerHealthy: true,
  };

  it('returns UNKNOWN when there is no verified backup', () => {
    expect(
      computeRecoveryReadiness({
        ...base,
        latestVerifiedAt: null,
        latestTestRestoreAt: null,
        latestTestRestoreStatus: null,
      }).status,
    ).toBe('UNKNOWN');
  });

  it('returns CRITICAL when storage or keys are unavailable', () => {
    expect(computeRecoveryReadiness({ ...base, storageAvailable: false }).status).toBe('CRITICAL');
    expect(computeRecoveryReadiness({ ...base, encryptionAvailable: false }).status).toBe('CRITICAL');
  });

  it('returns CRITICAL when the verified recovery point exceeds 2x RPO', () => {
    expect(
      computeRecoveryReadiness({
        ...base,
        latestVerifiedAt: new Date('2026-12-11T20:00:00Z'),
      }).status,
    ).toBe('CRITICAL');
  });

  it('returns WARNING when RPO is exceeded', () => {
    expect(
      computeRecoveryReadiness({
        ...base,
        latestVerifiedAt: new Date('2026-12-12T04:00:00Z'),
      }).status,
    ).toBe('WARNING');
  });

  it('does not apply the database RPO to scopes without an explicit RPO policy', () => {
    const result = computeRecoveryReadiness({
      ...base,
      rpoHours: undefined,
      latestVerifiedAt: new Date(NOW.getTime() - 30 * 3_600_000),
      latestTestRestoreAt: NOW,
    });
    expect(result.status).toBe('VERIFIED');
    expect(result.reasons[0]).toContain('tidak ada target RPO khusus');
  });

  it('rejects future recovery timestamps as ineligible for freshness and RPO', () => {
    const result = computeRecoveryReadiness({ ...base, latestVerifiedAt: new Date(NOW.getTime() + 1_000) });
    expect(result.status).toBe('CRITICAL');
    expect(result.reasons.join(' ')).toContain('masa depan');
  });

  it('requires explicit emergency authorization for stale recovery points while rejecting future timestamps', () => {
    const stale = new Date(NOW.getTime() - 7 * 3_600_000);
    expect(evaluateRecoveryPointRpo({ recoveryPointAt: stale, now: NOW, rpoHours: 6 }).code).toBe('RPO_EXCEEDED');
    expect(evaluateRecoveryPointRpo({ recoveryPointAt: stale, now: NOW, rpoHours: 6, acceptEmergencyException: true }))
      .toMatchObject({ eligible: true, code: 'EMERGENCY_RPO_EXCEPTION' });
    expect(evaluateRecoveryPointRpo({ recoveryPointAt: new Date(NOW.getTime() + 1), now: NOW, rpoHours: 6 }).eligible).toBe(false);
  });

  it('returns WARNING without a recent successful test restore', () => {
    expect(computeRecoveryReadiness({ ...base, latestTestRestoreAt: null }).status).toBe('WARNING');
    expect(
      computeRecoveryReadiness({
        ...base,
        latestTestRestoreAt: new Date('2026-01-01T00:00:00Z'),
      }).status,
    ).toBe('WARNING');
  });

  it('does not treat a historical restore as readiness when the current isolated target is unavailable', () => {
    const result = computeRecoveryReadiness({ ...base, testRestoreTargetReady: false });
    expect(result.status).toBe('WARNING');
    expect(result.reasons.join(' ')).toContain('hasil historis tidak membuktikan');
  });

  it('rejects future test restore timestamps', () => {
    const result = computeRecoveryReadiness({ ...base, latestTestRestoreAt: new Date(NOW.getTime() + 1_000) });
    expect(result.status).toBe('WARNING');
    expect(result.reasons.join(' ')).toContain('test restore berada di masa depan');
  });

  it('only returns VERIFIED with fresh backup, test restore, worker and scheduler', () => {
    expect(computeRecoveryReadiness(base).status).toBe('VERIFIED');
    expect(computeRecoveryReadiness({ ...base, workerHealthy: false }).status).toBe('WARNING');
    expect(computeRecoveryReadiness({ ...base, schedulerHealthy: false }).status).toBe('WARNING');
  });

  it('computes schedule health without pretending a missed schedule is healthy', () => {
    expect(computeScheduleHealth(null, NOW, true)).toBe('UNKNOWN');
    expect(computeScheduleHealth(NOW, NOW, true)).toBe('DUE');
    expect(computeScheduleHealth(new Date(NOW.getTime() - 3600_000), NOW, true)).toBe('DUE');
    expect(computeScheduleHealth(NOW, NOW, false)).toBe('DISABLED');
    expect(computeScheduleHealth(new Date(NOW.getTime() + 3600_000), NOW, true)).toBe('SCHEDULED');
    expect(computeScheduleHealth(new Date(NOW.getTime() - 60_000), NOW, true)).toBe('DUE');
    expect(computeScheduleHealth(new Date(NOW.getTime() - 2 * 3600_000), NOW, true)).toBe('MISSED');
  });
});

describe('retention decisions', () => {
  const policy = { ...DEFAULT_RETENTION_POLICY, dailyDays: 30, weeklyWeeks: 12, monthlyMonths: 12 };

  it('always keeps the newest verified backup per type', () => {
    const old = job({ id: 'old', createdAt: new Date('2025-01-01T00:00:00Z') });
    const newer = job({ id: 'new', createdAt: new Date('2026-01-01T00:00:00Z') });
    const decision = selectDeletableBackups([old, newer], {
      policy: { ...policy, minimumVerifiedCopies: 1 },
      now: new Date('2026-12-12T00:00:00Z'),
    });
    expect(decision.keep.map((item) => item.id)).toContain('new');
    expect(decision.delete.map((item) => item.id)).toContain('old');
  });

  it('does not delete legal hold or active recovery backups', () => {
    const legal = job({
      id: 'legal',
      createdAt: new Date('2025-01-01T00:00:00Z'),
      metadata: { legalHold: true },
    });
    const inUse = job({ id: 'in-use', createdAt: new Date('2025-01-01T00:00:00Z') });
    const decision = selectDeletableBackups([legal, inUse], {
      policy,
      now: new Date('2026-12-12T00:00:00Z'),
      protectedJobIds: new Set(['in-use']),
    });
    expect(decision.delete).toHaveLength(0);
  });

  it('deletes only expired failed artifacts after the failed window', () => {
    const failedOld = job({
      id: 'failed-old',
      status: 'FAILED',
      verificationStatus: 'FAILED',
      createdAt: new Date('2025-01-01T00:00:00Z'),
    });
    const failedNew = job({
      id: 'failed-new',
      status: 'FAILED',
      verificationStatus: 'FAILED',
      createdAt: new Date('2026-12-10T00:00:00Z'),
    });
    const decision = selectDeletableBackups([failedOld, failedNew], {
      policy,
      now: NOW,
    });
    expect(decision.delete.map((item) => item.id)).toEqual(['failed-old']);
  });

  it('retains expired failed or cancelled jobs covered by legal hold or active recovery', () => {
    const jobs = [
      job({ id: 'legal', status: 'FAILED', metadata: { legalHold: true }, createdAt: new Date('2025-01-01') }),
      job({ id: 'in-use', status: 'CANCELLED', createdAt: new Date('2025-01-01') }),
    ];
    const decision = selectDeletableBackups(jobs, { policy, now: NOW, protectedJobIds: new Set(['in-use']) });
    expect(decision.keep).toEqual(jobs);
    expect(decision.delete).toHaveLength(0);
  });

  it('does not retain every first-of-month forever', () => {
    const rows = Array.from({ length: 24 }, (_, index) =>
      job({
        id: `job-${index}`,
        createdAt: new Date(Date.UTC(2025, index, 1, 4, 0, 0)),
      }),
    );
    const decision = selectDeletableBackups(rows, {
      policy: { ...policy, minimumVerifiedCopies: 1 },
      now: new Date('2026-12-12T00:00:00Z'),
    });
    expect(decision.delete.length).toBeGreaterThan(0);
  });
});

it('previews eligible and protected backups without touching storage or writing to the database', async () => {
  const createdAt = new Date('2025-01-01T00:00:00Z');
  const eligible = job({ reference: 'BKP-EXPIRED', status: 'FAILED', createdAt });
  const held = job({ reference: 'BKP-HELD', status: 'CANCELLED', createdAt, metadata: { legalHold: true } });
  mocks.select
    .mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [] }) }) })
    .mockReturnValueOnce({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [eligible, held] }) }) }) })
    .mockReturnValueOnce({ from: () => ({ where: async () => [] }) });

  const result = await applyRetentionPolicy({ dryRun: true, now: NOW });
  expect(result).toMatchObject({
    considered: 2,
    deleted: 0,
    preview: {
      eligible: [{ reference: 'BKP-EXPIRED', reason: expect.any(String) }],
      protected: [{ reference: 'BKP-HELD', reason: 'Legal hold aktif.' }],
    },
  });
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.deleteObjects).not.toHaveBeenCalled();
  expect(mocks.loadManifest).not.toHaveBeenCalled();
});
