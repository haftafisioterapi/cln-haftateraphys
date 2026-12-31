import { getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRelative } from '@/components/dashboard/backup/backup-format';
import { backupJobs } from '@/db/schema';
import { claimNextJob, heartbeatJob, requestCancel } from '@/lib/backup/jobs';
import { validateBackupHistoryDates } from '@/lib/validators/backup';
import { getBackupHistory, getBackupOverview, getBackupRestoreHistory, getVerifiedBackups } from '@/server/queries/backup';

const { query, getDb, readStorage, inspectSource, listObjects, quarantineState } = vi.hoisted(() => ({
  query: vi.fn(), getDb: vi.fn(), readStorage: vi.fn(), inspectSource: vi.fn(), listObjects: vi.fn(),
  quarantineState: vi.fn(async () => ({ status: 'DISABLED', generation: 0, record: null })),
}));
vi.mock('@/lib/backup/recovery-quarantine', () => ({ getRecoveryQuarantineState: quarantineState }));
vi.mock('@/lib/maintenance', () => ({
  getRecoveryFreezeState: async () => process.env.RECOVERY_WRITE_FREEZE === 'true'
    ? ({ status: 'ACTIVE', generation: 7, record: { generation: 7 } })
    : ({ status: 'DISABLED', generation: 0, record: null }),
  isRecoveryWriteFrozen: () => process.env.RECOVERY_WRITE_FREEZE === 'true',
  isRecoveryWriteBlocked: async () => process.env.RECOVERY_WRITE_FREEZE === 'true',
}));
vi.mock('@/db', () => ({ getDb }));
vi.mock('@/lib/backup/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backup/config')>()),
  readBackupR2Config: readStorage,
}));

vi.mock('@/lib/backup/restore', async (original) => ({
  ...(await original<typeof import('@/lib/backup/restore')>()), inspectRecoverySource: inspectSource,
}));
vi.mock('@/lib/storage/r2', async (original) => ({
  ...(await original<typeof import('@/lib/storage/r2')>()), listObjectsFrom: listObjects,
}));

const jobId = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  query.mockReset();
  readStorage.mockReset().mockReturnValue(null);
  inspectSource.mockReset();
  listObjects.mockReset();
  quarantineState.mockReset().mockResolvedValue({ status: 'DISABLED', generation: 0, record: null });
  query.mockResolvedValue({ rows: [] });
  const db = drizzle(query) as ReturnType<typeof drizzle> & { batch: (items: Promise<unknown>[]) => Promise<unknown[]> };
  db.batch = async (items) => Promise.all(items);
  getDb.mockReturnValue(db);
});

it('keeps backup relative time stable when hydration crosses a rounding boundary', () => {
  const restore = '2026-12-13T14:26:00.000Z';
  const snapshot = Date.parse('2026-12-13T14:35:29.000Z');
  const browserTime = snapshot + 2_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(snapshot);
  try {
    expect(formatRelative(restore, snapshot)).toBe('9 menit yang lalu');
    clock.mockReturnValue(browserTime);
    expect(formatRelative(restore, snapshot)).toBe('9 menit yang lalu');
    expect(formatRelative(restore, browserTime)).toBe('10 menit yang lalu');
  } finally {
    clock.mockRestore();
  }
});

describe('backup overview requester', () => {
  it.each([
    ['SCHEDULED', null, null],
    ['MANUAL', '22222222-2222-4222-8222-222222222222', 'Operator Contoh'],
  ])('loads the latest %s backup', async (trigger, requestedBy, requestedByName) => {
    const timestamp = '2026-12-12 17:00:00';
    const values: Record<string, string | null> = {
      id: jobId,
      reference: 'BKP-FIXTURE',
      type: 'DATABASE',
      operation: 'BACKUP',
      status: 'COMPLETED',
      trigger,
      requestedBy,
      requestedAt: timestamp,
      createdAt: timestamp,
      completedAt: timestamp,
    };
    query.mockImplementation(async (statement: string, bindings: unknown[]) => {
      if (/from "users" where/.test(statement)) {
        if (bindings[0] === '') throw new Error('invalid input syntax for type uuid: ""');
        return { rows: [[requestedByName]] };
      }
      if (!statement.includes('order by "backup_jobs"."completed_at" desc')) return { rows: [] };
      const jobRow = Object.keys(getTableColumns(backupJobs)).map((key) => values[key] ?? null);
      return { rows: [[...jobRow, requestedByName]] };
    });

    const overview = await getBackupOverview();

    expect(overview.latestCompleted).toMatchObject({ trigger, requestedBy, requestedByName });
    expect(overview.lastSuccessful).toEqual(overview.latestCompleted);
  });
});

it('selects the recoverable database snapshot independently of recent documents and excludes restore jobs from statistics', async () => {
  readStorage.mockReturnValue({ bucket: 'fixture' });
  listObjects.mockResolvedValue({ objects: [], isTruncated: false });
  const databasePoint = new Date('2026-12-13T17:00:42Z');
  const documentPoint = new Date('2026-12-13T17:15:00Z');
  const fullSystemPoint = new Date('2026-12-13T12:44:18Z');
  const fixtureClock = new Date('2026-12-13T17:28:00Z');
  const points = { DATABASE: databasePoint, DOCUMENTS: documentPoint, FULL_SYSTEM: fullSystemPoint };
  const clock = vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(fixtureClock);
  try {
    query.mockImplementation(async (statement: string, params: unknown[]) => {
      if (!statement.includes('"backup_jobs"."recovery_point_at" desc nulls last')) return { rows: [] };
      expect(params).toEqual(expect.arrayContaining(['BACKUP', 'COMPLETED', 'VERIFIED']));
      expect(params).not.toContain('TEST_RESTORE');
      const kind = params[0] as keyof typeof points;
      const recoveryPointAt = points[kind].toISOString();
      const metadata: Record<string, unknown> = { id: jobId, reference: kind, type: kind, operation: 'BACKUP',
        status: 'COMPLETED', verificationStatus: 'VERIFIED', createdAt: recoveryPointAt,
        requestedAt: recoveryPointAt, completedAt: recoveryPointAt, recoveryPointAt };
      return { rows: [Object.keys(getTableColumns(backupJobs)).map((key) => metadata[key] ?? null)] };
    });
    inspectSource.mockImplementation(async (job: { type: keyof typeof points }) => ({
      code: 'AVAILABLE', keyIds: ['k1'], hasSnapshotFingerprint: false, recoveryPointAt: points[job.type],
    }));
    const overview = await getBackupOverview({ forceStorage: true });
    expect(overview.latestVerified?.reference).toBe('DATABASE');
    expect(overview.latestRecoverableDatabase?.recoveryPointAt).toBe(databasePoint.toISOString());
    expect(overview.metrics.lastRecoveryPointAgeHours).toBeCloseTo((fixtureClock.getTime() - databasePoint.getTime()) / 3_600_000);
    expect(overview.readinessByType.FULL_SYSTEM.ageHours).toBeGreaterThan(4);
    const statistics = query.mock.calls.filter(([sql]) => /select count\(\*\) from "backup_jobs"/.test(sql));
    expect(statistics.length).toBeGreaterThan(0);
    for (const [, bindings] of statistics) expect(bindings).toContain('BACKUP');
  } finally {
    clock.useRealTimers();
  }
});

it('passes verified document and full-system backups through the shared target gate', async () => {
  const timestamp = '2026-12-12 17:00:00';
  const types = ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'];
  query.mockResolvedValue({ rows: types.map((type) => {
    const values: Record<string, string> = {
      id: type, reference: type, type, operation: 'BACKUP', status: 'COMPLETED', verificationStatus: 'VERIFIED',
      createdAt: timestamp, requestedAt: timestamp, completedAt: timestamp,
    };
    return [...Object.keys(getTableColumns(backupJobs)).map((key) => values[key] ?? null), null];
  }) });
  inspectSource.mockResolvedValue({ code: 'AVAILABLE' });

  const ready = { DATABASE: 'READY', DOCUMENTS: 'READY', FULL_SYSTEM: 'READY' } as const;
  const verified = await getVerifiedBackups(50, ready);
  expect(verified.filter((job) => job.testRestoreSourceCode === 'AVAILABLE').map((job) => job.type)).toEqual(types);

  const blocked = await getVerifiedBackups(50, {
    ...ready, DOCUMENTS: 'RESTORE_PERMISSION_INSUFFICIENT', FULL_SYSTEM: 'RESTORE_PERMISSION_INSUFFICIENT',
  });
  expect(blocked.filter((job) => job.testRestoreSourceCode === 'AVAILABLE').map((job) => job.type)).toEqual(['DATABASE']);
});

describe('backup history filters', () => {
  it('filters and paginates recovery history in the backend', async () => {
    query.mockResolvedValueOnce({ rows: [[23]] }).mockResolvedValueOnce({ rows: [] });
    const history = await getBackupRestoreHistory({ page: 2, perPage: 10, search: 'RST_%', status: 'FAILED', kind: 'TEST' });
    expect(history).toMatchObject({ page: 2, pageCount: 3, totalCount: 23, search: 'RST_%', status: 'FAILED', kind: 'TEST' });
    const [statement, bindings] = query.mock.calls[1] as [string, unknown[]];
    expect(statement).toContain('"backup_restores"."requested_at" desc');
    expect(statement).toContain(' offset ');
    expect(bindings).toEqual(expect.arrayContaining(['FAILED', 'TEST', String.raw`%RST\_\%%`, 10, 10]));
  });

  it.each([
    ['2026-02-29', '2026-03-01'],
    ['2026-12-12', '2026-12-11'],
    ['2026-04-31', ''],
  ])('rejects an invalid calendar range %s to %s', (from, to) => {
    expect(validateBackupHistoryDates(from, to)).toEqual({ from: '', to: '', invalid: true });
  });

  it.each([
    ['largest', 'desc'],
    ['smallest', 'asc'],
  ])('sorts %s with a stable order, literal search and WIB date boundaries', async (sort, direction) => {
    query.mockResolvedValueOnce({ rows: [[25]] });
    const history = await getBackupHistory({
      page: 99,
      perPage: 20,
      from: '2026-12-12',
      to: '2026-12-12',
      search: 'BKP_%BACKUP',
      sort,
    });

    expect(history).toMatchObject({ page: 2, totalPages: 2, total: 25 });
    const [statement, bindings] = query.mock.calls[1];
    expect(statement).toMatch(new RegExp(`order by .*file_size_bytes" ${direction} nulls last, .*"id" desc`));
    expect(bindings).toEqual(expect.arrayContaining([
      String.raw`%BKP\_\%BACKUP%`,
      '2026-12-11T17:00:00.000Z',
      '2026-12-12T17:00:00.000Z',
      20,
    ]));
    expect(statement).toContain('"created_at" <');
    expect(statement.split(' from ')[0]).not.toMatch(/"notes"|"metadata"|"checksum_sha256"/);
  });
});

describe('worker queue guards', () => {
  it('reports a lost lease and only renews the owning non-terminal worker', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    await expect(heartbeatJob(jobId, 'worker-old')).resolves.toBe(false);
    const [statement, bindings] = query.mock.calls[0];
    expect(statement).toContain('"lease_owner" =');
    expect(statement).toContain('not "backup_jobs"."status" =');
    expect(bindings).toEqual(expect.arrayContaining([jobId, 'worker-old', 'COMPLETED', 'FAILED', 'CANCELLED']));

    query.mockResolvedValueOnce({ rows: [[jobId]] });
    await expect(heartbeatJob(jobId, 'worker-current')).resolves.toBe(true);
  });

  it('does not claim jobs while external recovery quarantine is active or unavailable', async () => {
    quarantineState.mockResolvedValueOnce({ status: 'ACTIVE', generation: 4, record: { generation: 4 } } as never);
    expect(await claimNextJob('worker-2')).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('can scope the cloud backup worker to backup, verify, and retention operations', async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await claimNextJob('actions-worker', 300, ['BACKUP', 'VERIFY', 'RETENTION'])).toBeNull();
    const call = query.mock.calls.find(([candidate]) => candidate.includes('from "backup_jobs"'));
    expect(call).toBeDefined();
    const [statement, bindings] = call ?? ['', []];
    expect(statement).toContain('"backup_jobs"."operation" in');
    expect(bindings).toEqual(expect.arrayContaining(['BACKUP', 'VERIFY', 'RETENTION']));
  });

  it('fails closed when a worker is configured with no allowed operations', async () => {
    expect(await claimNextJob('actions-worker', 300, [])).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it.each(['PROCESSING', 'CANCEL_REQUESTED'])('rechecks the lease while claiming %s', async (status) => {
    query.mockResolvedValueOnce({ rows: [[jobId, status]] });
    expect(await claimNextJob('worker-2')).toBeNull();

    const statements = query.mock.calls.map(([statement]) => statement);
    expect(statements.some((statement) => statement.includes('"lease_expires_at" <'))).toBe(true);
    expect(statements.some((statement) => statement.includes('"status" ='))).toBe(true);
  });

  it('filters candidates and rechecks the recovery-only allowlist when claiming during freeze', async () => {
    vi.stubEnv('RECOVERY_WRITE_FREEZE', 'true');
    try {
      query.mockResolvedValueOnce({ rows: [[jobId, 'QUEUED']] });
      expect(await claimNextJob('worker-2')).toBeNull();
      for (const [statement, bindings] of query.mock.calls.filter(([candidate]) =>
        candidate.includes('select "backup_jobs"."id"') || candidate.includes('update "backup_jobs"'))) {
        expect(statement.split(' where ')[1]).toContain('"operation"');
        expect(statement.split(' where ')[1]).toContain('"trigger"');
        expect(statement).toContain("r.result_summary->>'emergencyAuthorized' = 'true'");
        expect(statement).toContain('safety.verification_status =');
        expect(bindings).toEqual(expect.arrayContaining(['BACKUP', 'TEST_RESTORE', 'RECOVERY_SAFETY']));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('restricts cancellation to eligible backup jobs in the atomic update', async () => {
    await expect(requestCancel(jobId)).rejects.toThrow('Backup job tidak ditemukan.');
    const [statement, bindings] = query.mock.calls[0];
    expect(statement).toContain("then 'CANCELLED'::backup_status else 'CANCEL_REQUESTED'::backup_status");
    expect(statement.split(' where ')[1]).toContain('"operation" =');
    expect(bindings).toEqual(expect.arrayContaining(['BACKUP', 'QUEUED', 'VERIFYING']));
    expect(bindings).not.toContain('COMPLETED');
    expect(bindings).not.toContain('CANCEL_REQUESTED');
  });
});
