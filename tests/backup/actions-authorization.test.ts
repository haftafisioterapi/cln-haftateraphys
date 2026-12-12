import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'ADMIN' as 'ADMIN' | 'SUPER_ADMIN' | 'USER',
  sessionCreatedAt: new Date(),
  createBackupJob: vi.fn(),
  audit: vi.fn(),
  consumeRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 10, retryAfterSeconds: 0 })),
  getBackupJob: vi.fn(),
  requestCancel: vi.fn(),
  after: vi.fn(),
  getScheduleById: vi.fn(),
  execute: vi.fn(),
}));

vi.mock('@/lib/auth/require-session', () => ({
  requireSession: vi.fn(async () => ({
    role: mocks.role,
    session: {
      user: { id: '11111111-1111-1111-1111-111111111111', email: 'admin@example.test' },
      session: { createdAt: mocks.sessionCreatedAt },
    },
  })),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/audit', () => ({ createAuditLog: mocks.audit }));
vi.mock('@/lib/ip', () => ({ getIpAddress: vi.fn(async () => null) }));
vi.mock('@/lib/security/rate-limit', () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock('@/lib/backup/jobs', () => ({
  createBackupJob: mocks.createBackupJob,
  getBackupJob: mocks.getBackupJob,
  requestCancel: mocks.requestCancel,
}));
vi.mock('@/lib/backup/config', () => ({
  readBackupR2Config: vi.fn(() => null),
  readDocumentR2Config: vi.fn(() => null),
  getDirectDatabaseUrl: vi.fn(() => null),
  isBackupWorkerConfigured: vi.fn(() => false),
}));
vi.mock('@/lib/backup/dispatch', () => ({ dispatchBackupWorker: vi.fn() }));
vi.mock('@/lib/backup/storage', () => ({ deleteBackupObjects: vi.fn(), loadManifest: vi.fn() }));
vi.mock('@/lib/backup/postgres', () => ({ describeDatabaseTarget: vi.fn(() => 'host/db') }));
vi.mock('@/lib/backup/scheduler', () => ({
  computeNextRun: vi.fn(() => new Date()),
  getScheduleById: mocks.getScheduleById,
  runBackupScheduler: vi.fn(),
}));
vi.mock('@/lib/backup/retention', () => ({
  applyRetentionPolicy: vi.fn(),
  loadRetentionPolicy: vi.fn(),
  normalizePolicy: vi.fn(),
}));
vi.mock('@/server/queries/backup', () => ({
  getBackupJobDetail: vi.fn(),
  getBackupHistory: vi.fn(async () => ({ items: [], total: 0, page: 1, perPage: 20, totalPages: 1 })),
}));
vi.mock('@/db', () => ({ getDb: vi.fn(() => ({ execute: mocks.execute })) }));

import { cancelBackupAction, downloadBackupAction, requestBackupAction, toggleScheduleAction } from '@/server/actions/backup';

const validInput = {
  type: 'DATABASE' as const,
  notes: '',
  idempotencyKey: 'test-idempotency-key-123456',
};

beforeEach(() => {
  mocks.role = 'ADMIN';
  mocks.sessionCreatedAt = new Date();
  mocks.createBackupJob.mockReset();
  mocks.audit.mockReset();
  mocks.getBackupJob.mockReset();
  mocks.requestCancel.mockReset();
  mocks.after.mockReset();
  mocks.consumeRateLimit.mockClear();
  mocks.getScheduleById.mockReset();
  mocks.execute.mockReset();
});

describe('backup server actions authorization', () => {
  const scheduleId = '223e4567-e89b-42d3-a456-426614174000';
  const version = '2026-12-12T00:00:00.000Z';
  const toggleInput = { id: scheduleId, enabled: false, updatedAt: version };

  it('denies schedule changes before accessing the schedule for non-superadmins', async () => {
    expect(await toggleScheduleAction(toggleInput)).toMatchObject({ ok: false, error: expect.stringMatching(/izin/) });
    expect(mocks.getScheduleById).not.toHaveBeenCalled();
  });

  it('returns persisted state and version after a successful conditional toggle', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.getScheduleById.mockResolvedValue({ id: scheduleId, name: 'Database uji', type: 'DATABASE', updatedAt: new Date(version) });
    mocks.execute.mockResolvedValue({ rows: [{ id: scheduleId }] });

    expect(await toggleScheduleAction(toggleInput)).toMatchObject({
      ok: true,
      data: { enabled: false, nextRunAt: null, updatedAt: expect.any(String) },
    });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it('reports a conflict when another mutation wins before the write', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.getScheduleById.mockResolvedValue({ id: scheduleId, name: 'Database uji', type: 'DATABASE', updatedAt: new Date(version) });
    mocks.execute.mockResolvedValue({ rows: [] });
    expect(await toggleScheduleAction(toggleInput)).toMatchObject({ ok: false, code: 'SCHEDULE_CHANGED' });
  });

  it('denies ADMIN before creating a job', async () => {
    const result = await requestBackupAction(validInput);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/izin/i);
    expect(mocks.createBackupJob).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'backup.unauthorized' }));
  });

  it('denies USER before creating a job', async () => {
    mocks.role = 'USER';
    const result = await requestBackupAction(validInput);
    expect(result.ok).toBe(false);
    expect(mocks.createBackupJob).not.toHaveBeenCalled();
  });

  it('allows SUPER_ADMIN and records an audit event', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.createBackupJob.mockResolvedValue({
      created: true,
      job: {
        id: '223e4567-e89b-42d3-a456-426614174000',
        reference: 'BKP-20261212-ABCDEF',
        type: 'DATABASE',
        status: 'QUEUED',
      },
    });
    const result = await requestBackupAction(validInput);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.reference).toBe('BKP-20261212-ABCDEF');
      expect(result.data.workerConfigured).toBe(false);
    }
    expect(mocks.createBackupJob).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'backup.requested', targetId: '223e4567-e89b-42d3-a456-426614174000' }),
    );
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it('requires a fresh session for encrypted download', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.sessionCreatedAt = new Date(Date.now() - 60 * 60_000);
    const result = await downloadBackupAction({
      jobId: '223e4567-e89b-42d3-a456-426614174000',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('REAUTH_REQUIRED');
    expect(mocks.getBackupJob).not.toHaveBeenCalled();
  });

  it('returns an existing idempotent request without dispatching it or logging it again', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.createBackupJob.mockResolvedValue({
      created: false,
      job: { id: '223e4567-e89b-42d3-a456-426614174000', reference: 'BKP-FIXTURE' },
    });

    expect(await requestBackupAction(validInput)).toMatchObject({ ok: true, data: { reference: 'BKP-FIXTURE' } });
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('denies cancellation before accessing the queue for non-superadmins', async () => {
    const result = await cancelBackupAction({ jobId: '223e4567-e89b-42d3-a456-426614174000' });

    expect(result.ok).toBe(false);
    expect(mocks.requestCancel).not.toHaveBeenCalled();
  });

  it.each([
    ['CANCELLED', 'backup.cancelled'],
    ['CANCEL_REQUESTED', 'backup.cancel.requested'],
  ])('reports the persisted cancellation state %s and records %s', async (status, action) => {
    mocks.role = 'SUPER_ADMIN';
    const jobId = '223e4567-e89b-42d3-a456-426614174000';
    mocks.requestCancel.mockResolvedValue({
      changed: true,
      job: { id: jobId, reference: 'BKP-FIXTURE', status },
    });

    expect(await cancelBackupAction({ jobId })).toEqual({ ok: true, data: { status } });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action, targetId: jobId }));
  });
});
