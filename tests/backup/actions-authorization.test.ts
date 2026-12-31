import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'ADMIN' as 'ADMIN' | 'SUPER_ADMIN' | 'USER',
  sessionCreatedAt: new Date(),
  createBackupJob: vi.fn(),
  createLinkedBackupRetry: vi.fn(),
  audit: vi.fn(),
  consumeRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 10, retryAfterSeconds: 0 })),
  getBackupJob: vi.fn(),
  requestCancel: vi.fn(),
  after: vi.fn(),
  getScheduleById: vi.fn(),
  execute: vi.fn(),
  notify: vi.fn(),
  verifyPassword: vi.fn(async () => ({ status: true })),
  verifyTOTP: vi.fn(async () => ({ user: { id: '11111111-1111-1111-1111-111111111111' }, token: 'session-token' })),
}));

vi.mock('@/lib/auth/require-session', () => ({
  requireSession: vi.fn(async () => ({
    role: mocks.role,
    session: {
      user: { id: '11111111-1111-1111-1111-111111111111', email: 'admin@example.test' },
      session: { id: '33333333-3333-4333-8333-333333333333', token: 'session-token', createdAt: mocks.sessionCreatedAt },
    },
  })),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('@/lib/auth', () => ({ getAuth: () => ({ api: {
  verifyPassword: mocks.verifyPassword,
  verifyTOTP: mocks.verifyTOTP,
} }) }));
vi.mock('@/lib/audit', () => ({ createAuditLog: mocks.audit }));
vi.mock('@/lib/ip', () => ({ getIpAddress: vi.fn(async () => null) }));
vi.mock('@/lib/security/rate-limit', () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock('@/lib/backup/jobs', () => ({
  createBackupJob: mocks.createBackupJob,
  createLinkedBackupRetry: mocks.createLinkedBackupRetry,
  getBackupJob: mocks.getBackupJob,
  requestCancel: mocks.requestCancel,
}));
vi.mock('@/lib/backup/config', () => ({
  readBackupR2Config: vi.fn(() => null),
  readDocumentR2Config: vi.fn(() => null),
  getDirectDatabaseUrl: vi.fn(() => null),
  isBackupWorkerConfigured: vi.fn(() => false),
  getProductionRecoveryPolicy: vi.fn(() => 'DUAL_APPROVAL'),
}));
vi.mock('@/lib/backup/dispatch', () => ({ dispatchBackupWorker: vi.fn() }));
vi.mock('@/lib/backup/notifications', () => ({ notifyBackupOperators: mocks.notify }));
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
vi.mock('@/db', () => ({ getDb: vi.fn(() => ({ execute: mocks.execute, batch: (statements: unknown[]) => Promise.all(statements) })) }));

import { decideRestoreAction, revokeRestoreApprovalAction, cancelBackupAction, deleteScheduleAction, downloadBackupAction, requestBackupAction, retryBackupAction, toggleScheduleAction } from '@/server/actions/backup';

const validInput = {
  type: 'DATABASE' as const,
  notes: '',
  idempotencyKey: 'test-idempotency-key-123456',
};

beforeEach(() => {
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-only-better-auth-secret-32-bytes');
  mocks.role = 'ADMIN';
  mocks.sessionCreatedAt = new Date();
  mocks.createBackupJob.mockReset();
  mocks.createLinkedBackupRetry.mockReset();
  mocks.audit.mockReset();
  mocks.getBackupJob.mockReset();
  mocks.requestCancel.mockReset();
  mocks.after.mockReset();
  mocks.consumeRateLimit.mockClear();
  mocks.getScheduleById.mockReset();
  mocks.execute.mockReset();
  mocks.notify.mockReset();
  mocks.verifyPassword.mockReset();
  mocks.verifyPassword.mockResolvedValue({ status: true });
  mocks.verifyTOTP.mockReset();
  mocks.verifyTOTP.mockResolvedValue({ user: { id: '11111111-1111-1111-1111-111111111111' }, token: 'session-token' });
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
    expect(mocks.execute).toHaveBeenCalledTimes(2);
  });

  it('reports a conflict when another mutation wins before the write', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.getScheduleById.mockResolvedValue({ id: scheduleId, name: 'Database uji', type: 'DATABASE', updatedAt: new Date(version) });
    mocks.execute.mockResolvedValue({ rows: [] });
    expect(await toggleScheduleAction(toggleInput)).toMatchObject({ ok: false, code: 'SCHEDULE_CHANGED' });
  });

  it('denies schedule deletion before loading a schedule for non-superadmins', async () => {
    expect(await deleteScheduleAction({ id: scheduleId, updatedAt: version }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/izin/) });
    expect(mocks.getScheduleById).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('deletes only an idle schedule and writes the audit event in the same statement', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.getScheduleById.mockResolvedValue({ id: scheduleId, name: 'Jadwal uji', type: 'DATABASE', updatedAt: new Date(version) });
    mocks.execute.mockResolvedValue({ rows: [{ id: scheduleId }] });

    expect(await deleteScheduleAction({ id: scheduleId, updatedAt: version }))
      .toEqual({ ok: true, data: { id: scheduleId } });
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    const deletion = mocks.execute.mock.calls.find(([statement]) =>
      new PgDialect().sqlToQuery(statement).sql.includes('delete from'),
    );
    const query = deletion ? new PgDialect().sqlToQuery(deletion[0]).sql : '';
    expect(query).toContain('scheduleId');
    expect(query).toContain('backup.schedule.deleted');
  });

  it('retains a schedule when its active job guard rejects deletion', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.getScheduleById.mockResolvedValue({ id: scheduleId, name: 'Jadwal uji', type: 'DATABASE', updatedAt: new Date(version) });
    mocks.execute.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });

    expect(await deleteScheduleAction({ id: scheduleId, updatedAt: version }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/backup aktif/) });
    expect(new PgDialect().sqlToQuery(mocks.execute.mock.calls[1]![0]).sql).toContain("'CANCEL_REQUESTED'");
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

  it('denies ADMIN before reading or creating a linked retry', async () => {
    const result = await retryBackupAction({ jobId: '223e4567-e89b-42d3-a456-426614174000', idempotencyKey: validInput.idempotencyKey });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/izin/i) });
    expect(mocks.getBackupJob).not.toHaveBeenCalled();
    expect(mocks.createLinkedBackupRetry).not.toHaveBeenCalled();
  });

  it('returns an active linked retry without auditing or dispatching another job', async () => {
    mocks.role = 'SUPER_ADMIN';
    const source = {
      id: '223e4567-e89b-42d3-a456-426614174000', reference: 'BKP-ORIGINAL', type: 'FULL_SYSTEM',
      operation: 'BACKUP', status: 'FAILED', deletedAt: null, notes: null, maxRetries: 3,
    };
    mocks.getBackupJob.mockResolvedValue(source);
    mocks.createLinkedBackupRetry.mockResolvedValue({
      created: false,
      alreadyQueued: true,
      job: { id: '323e4567-e89b-42d3-a456-426614174000', reference: 'BKP-RETRY-FIRST', status: 'QUEUED' },
    });

    expect(await retryBackupAction({ jobId: source.id, idempotencyKey: validInput.idempotencyKey }))
      .toMatchObject({ ok: true, data: { reference: 'BKP-RETRY-FIRST', created: false, alreadyQueued: true } });
    expect(mocks.createLinkedBackupRetry).toHaveBeenCalledTimes(1);
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('audits and dispatches only a newly created linked retry', async () => {
    mocks.role = 'SUPER_ADMIN';
    const source = {
      id: '223e4567-e89b-42d3-a456-426614174000', reference: 'BKP-ORIGINAL', type: 'FULL_SYSTEM',
      operation: 'BACKUP', status: 'FAILED', deletedAt: null, notes: null, maxRetries: 3,
    };
    mocks.getBackupJob.mockResolvedValue(source);
    mocks.createLinkedBackupRetry.mockResolvedValue({
      created: true,
      alreadyQueued: false,
      job: { id: '323e4567-e89b-42d3-a456-426614174000', reference: 'BKP-RETRY-FIRST', status: 'QUEUED' },
    });

    expect(await retryBackupAction({ jobId: source.id, idempotencyKey: validInput.idempotencyKey }))
      .toMatchObject({ ok: true, data: { reference: 'BKP-RETRY-FIRST', created: true, alreadyQueued: false } });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'backup.retried' }));
    expect(mocks.after).toHaveBeenCalledTimes(1);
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

describe('recovery request decisions', () => {
  const restoreId = '223e4567-e89b-42d3-a456-426614174000';
  const cancellation = { restoreId, decision: 'CANCEL', reason: 'Latihan sintetis dibatalkan.' };

  it('rejects unauthorized withdrawals before writing to the database', async () => {
    expect(await decideRestoreAction(cancellation)).toMatchObject({ ok: false, error: expect.stringMatching(/izin/) });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('requires a cancellation reason', async () => {
    mocks.role = 'SUPER_ADMIN';
    expect(await decideRestoreAction({ ...cancellation, reason: ' ' })).toMatchObject({ ok: false });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('returns the result of the atomic cancellation and audit statement', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValue({ rows: [{ reference: 'RST-P-FIXTURE' }] });
    expect(await decideRestoreAction(cancellation)).toMatchObject({ ok: true });
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Pemulihan produksi ditarik · RST-P-FIXTURE',
      actionUrl: '/dashboard/backup-recovery?tab=recovery',
    }));
  });

  it('locks and requires two distinct active administrators for ordinary approval', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValue({ rows: [] });
    await expect(decideRestoreAction({ ...cancellation, decision: 'APPROVE' })).resolves.toMatchObject({
      code: 'RESTORE_DECISION_CONFLICT',
    });
    const { sql: statement } = new PgDialect().sqlToQuery(mocks.execute.mock.calls[1][0]);
    expect(statement).toContain('requested_by <>');
    expect(statement).toContain("p.account_type = 'SUPER_ADMIN' and u.suspended_at is null");
    expect(statement).toContain('for share of p, u');
    expect(statement).toContain(') active_admins) = 2');
  });

  it.each(['CANCEL', 'APPROVE', 'REJECT'])('reports a conflict after a competing decision for %s', async (decision) => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValue({ rows: [] });
    expect(await decideRestoreAction({ ...cancellation, decision })).toMatchObject({
      ok: false, code: 'RESTORE_DECISION_CONFLICT',
    });
  });
});

describe('approved recovery revocation', () => {
  const input = {
    restoreId: '223e4567-e89b-42d3-a456-426614174000',
    reason: 'Perubahan rencana drill setelah pemeriksaan akhir.',
    password: 'provided-through-ui',
    code: '123456',
  };

  beforeEach(() => {
    mocks.sessionCreatedAt = new Date(Date.now() - 120_000);
  });

  it('denies non-superadmins before reading or writing recovery data', async () => {
    expect(await revokeRestoreApprovalAction(input)).toMatchObject({ ok: false, error: expect.stringMatching(/izin/) });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('requires a reason and a six digit fresh code before database access', async () => {
    mocks.role = 'SUPER_ADMIN';
    expect(await revokeRestoreApprovalAction({ ...input, reason: '   ' })).toMatchObject({ ok: false });
    expect(await revokeRestoreApprovalAction({ ...input, code: '123' })).toMatchObject({ ok: false });
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('rejects invalid password or MFA proof and records a safe audit event', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValueOnce({ rows: [{ stamp: 'credential-stamp' }] });
    mocks.verifyPassword.mockResolvedValueOnce({ status: false });
    expect(await revokeRestoreApprovalAction(input)).toMatchObject({ ok: false, code: 'RESTORE_REVOKE_REAUTH_FAILED' });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'restore.revoke_step_up_failed' }));
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('rejects invalid authenticator proof without entering the state transition', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValueOnce({ rows: [{ stamp: 'credential-stamp' }] });
    mocks.verifyTOTP.mockRejectedValueOnce(new Error('invalid test code'));
    expect(await revokeRestoreApprovalAction(input)).toMatchObject({ ok: false, code: 'RESTORE_REVOKE_REAUTH_FAILED' });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it('atomically revokes only the approving actor’s unstarted approval and preserves decision evidence', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValueOnce({ rows: [{ stamp: 'credential-stamp' }] });
    mocks.execute.mockResolvedValue({ rows: [{ id: input.restoreId, reference: 'RST-P-FIXTURE' }] });

    expect(await revokeRestoreApprovalAction(input)).toMatchObject({ ok: true });
    expect(mocks.execute).toHaveBeenCalledTimes(4);
    const { sql: authorizationLock } = new PgDialect().sqlToQuery(mocks.execute.mock.calls[2][0]);
    expect(authorizationLock).toContain('pg_advisory_xact_lock(119049324, 3)');
    const { sql: statement } = new PgDialect().sqlToQuery(mocks.execute.mock.calls[3][0]);
    expect(statement).toContain("r.status = 'APPROVED'");
    expect(statement).toContain('r.approved_by =');
    expect(statement).toContain('r.started_at is null');
    expect(statement).toContain('r.completed_at is null');
    expect(statement).toContain("'REVOKED'");
    expect(statement).toContain("'previousStatus', 'APPROVED'");
    expect(statement).toContain('recovery-safety:');
    expect(statement).toContain("'emergencyGrant'");
    expect(statement).toContain('audit_logs');
    expect(statement).toContain('notifications');
    expect(statement).toContain('verifications');
    expect(statement).toContain('changed.requested_by, changed.approved_by');
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it.each([
    ['duplicate revocation', 'r.status = \'APPROVED\''],
    ['stale request', 'r.started_at is null'],
  ])('fails closed for %s through conditional transition guards', async (_name, guard) => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValueOnce({ rows: [{ stamp: 'credential-stamp' }] });
    mocks.execute.mockResolvedValue({ rows: [] });
    expect(await revokeRestoreApprovalAction(input)).toMatchObject({ ok: false, code: 'RESTORE_REVOKE_CONFLICT' });
    const { sql: statement } = new PgDialect().sqlToQuery(mocks.execute.mock.calls[3][0]);
    expect(statement).toContain(guard);
  });

  it('does not allow revocation to consume single-admin grants or started/completed executions', async () => {
    mocks.role = 'SUPER_ADMIN';
    mocks.execute.mockResolvedValueOnce({ rows: [{ stamp: 'credential-stamp' }] });
    mocks.execute.mockResolvedValue({ rows: [] });
    await revokeRestoreApprovalAction(input);
    const { sql: statement } = new PgDialect().sqlToQuery(mocks.execute.mock.calls[3][0]);
    expect(statement).toContain("r.result_summary->>'authorizationMode' is distinct from 'SINGLE_ADMIN_EMERGENCY'");
    expect(statement).toContain("? 'outcome'");
    expect(statement).toContain("safety.idempotency_key = 'recovery-safety:' || r.id::text");
  });
});
