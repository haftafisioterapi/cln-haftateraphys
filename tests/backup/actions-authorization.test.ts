import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'ADMIN' as 'ADMIN' | 'SUPER_ADMIN' | 'USER',
  sessionCreatedAt: new Date(),
  createBackupJob: vi.fn(),
  audit: vi.fn(),
  consumeRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 10, retryAfterSeconds: 0 })),
  getBackupJob: vi.fn(),
  after: vi.fn(),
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
  requestCancel: vi.fn(),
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
  getScheduleById: vi.fn(),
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
vi.mock('@/db', () => ({ getDb: vi.fn() }));

import { downloadBackupAction, requestBackupAction } from '@/server/actions/backup';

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
  mocks.after.mockReset();
  mocks.consumeRateLimit.mockClear();
});

describe('backup server actions authorization', () => {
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
});
