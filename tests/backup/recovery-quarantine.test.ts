import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, chmod, rm, realpath, mkdir, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { hostname } from 'node:os';
import { join } from 'node:path';

const { execute } = vi.hoisted(() => ({ execute: vi.fn(async () => ({ rows: [] })) }));
vi.mock('@/db', () => ({ getDb: () => ({ execute }) }));

import {
  advanceExternalRecoveryQuarantineRelease,
  activateExternalRecoveryQuarantine,
  getRecoveryQuarantineState,
  readRecoveryQuarantineFile,
  rebindExternalRecoveryQuarantine,
  updateExternalRecoveryQuarantinePhase,
} from '@/lib/backup/recovery-quarantine';
import { isAllowedDuringRecoveryQuarantine, isRecoveryWriteBlocked } from '@/lib/maintenance';
import { reconcileRecoverySnapshot } from '@/lib/backup/recovery-reconciliation';

describe('recovery quarantine', () => {
  let directory = '';
  let quarantinePath = '';
  const originalEnv = { ...process.env };

  afterEach(async () => {
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
    Object.assign(process.env, originalEnv);
    vi.clearAllMocks();
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = '';
  });

  async function prepare() {
    directory = await mkdtemp(join(await realpath(tmpdir()), 'hafta-quarantine-test-'));
    await chmod(directory, 0o700);
    quarantinePath = join(directory, 'recovery.json');
    return {
      path: quarantinePath,
      operationReference: 'OFFLINE-DRILL-20261215',
      restoreId: '11111111-1111-4111-8111-111111111111',
      backupReference: 'BKP-20261215-ABC234',
      databaseIdentity: 'ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test',
      r2Identity: '0123456789abcdef0123456789abcdef/hafta-recovery-test',
    };
  }

  it('persists quarantine across reads and advances state monotonically', async () => {
    const input = await prepare();
    const first = await activateExternalRecoveryQuarantine(input);
    const repeated = await activateExternalRecoveryQuarantine(input);
    expect(first.generation).toBe(1);
    expect(repeated.restoreId).toBe(first.restoreId);
    const verified = await updateExternalRecoveryQuarantinePhase({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      phase: 'SNAPSHOT_VERIFIED',
    });
    expect(verified.generation).toBe(2);
    await expect(updateExternalRecoveryQuarantinePhase({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      phase: 'RESTORE_IN_PROGRESS',
    })).rejects.toThrow('cannot move backwards');
    const rebound = await rebindExternalRecoveryQuarantine({
      path: input.path, operationReference: input.operationReference, expectedGeneration: 2,
      databaseIdentity: 'ep-synthetic-rollback.ap-southeast-1.aws.neon.tech:5432/source_test',
      r2Identity: '0123456789abcdef0123456789abcdef/hafta-source-test',
    });
    expect(rebound.generation).toBe(3);
    expect((await readRecoveryQuarantineFile(input.path))?.active).toBe(true);
  });

  it('binds authentic recovery point metadata once during the initial matching restore activation', async () => {
    const input = await prepare();
    const initial = await activateExternalRecoveryQuarantine(input);
    const binding = { capturedAt: '2026-12-17T10:00:00.000Z', policyHours: 6 as const,
      purpose: 'PLANNED_CUTOVER' as const };
    const bound = await activateExternalRecoveryQuarantine({ ...input, recoveryPoint: binding });
    expect(bound.generation).toBe(initial.generation);
    expect(bound.recoveryPoint).toEqual({ ...binding, quarantineGeneration: initial.generation });
    await expect(activateExternalRecoveryQuarantine({ ...input,
      recoveryPoint: { ...binding, capturedAt: '2026-12-17T09:00:00.000Z' } })).rejects.toThrow('cannot be changed');
    await updateExternalRecoveryQuarantinePhase({ path: input.path, operationReference: input.operationReference,
      restoreId: input.restoreId, phase: 'SNAPSHOT_VERIFIED' });
    await expect(activateExternalRecoveryQuarantine({ ...input,
      recoveryPoint: { ...binding, capturedAt: '2026-12-17T09:00:00.000Z' } })).rejects.toThrow('cannot be changed');
  });

  it('re-reads the independent file after process-state change and binds it to the canonical runtime target', async () => {
    const input = await prepare();
    await activateExternalRecoveryQuarantine(input);
    vi.stubEnv('RECOVERY_QUARANTINE_FILE', input.path);
    vi.stubEnv('RECOVERY_QUARANTINE_REQUIRED', 'true');
    vi.stubEnv('DATABASE_URL', 'postgresql://sandbox:synthetic@ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test?sslmode=require');
    vi.stubEnv('R2_ACCOUNT_ID', '0123456789abcdef0123456789abcdef');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'synthetic-access');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'synthetic-secret');
    vi.stubEnv('R2_BUCKET_NAME', 'hafta-recovery-test');
    vi.stubEnv('R2_ENDPOINT', 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    execute.mockResolvedValue({ rows: [] });
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'ACTIVE', generation: 1 });
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'ACTIVE', generation: 1 });
    expect(execute).toHaveBeenCalledTimes(2);
    vi.stubEnv('DATABASE_URL', 'postgresql://sandbox:synthetic@ep-synthetic-rollback.ap-southeast-1.aws.neon.tech:5432/source_test?sslmode=require');
    vi.stubEnv('R2_BUCKET_NAME', 'hafta-source-test');
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
  });

  it('fails closed on required missing state and limits paths while active', async () => {
    vi.stubEnv('RECOVERY_QUARANTINE_REQUIRED', 'true');
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    await expect(isRecoveryWriteBlocked()).resolves.toBe(true);
    expect(isAllowedDuringRecoveryQuarantine('/dashboard/backup-recovery', 'GET')).toBe(true);
    expect(isAllowedDuringRecoveryQuarantine('/dashboard', 'GET')).toBe(true);
    expect(isAllowedDuringRecoveryQuarantine('/dashboard', 'POST')).toBe(false);
    expect(isAllowedDuringRecoveryQuarantine('/dashboard/patients', 'GET')).toBe(true);
    expect(isAllowedDuringRecoveryQuarantine('/dashboard/patients', 'POST')).toBe(false);
    expect(isAllowedDuringRecoveryQuarantine('/api/documents/11111111-1111-4111-8111-111111111111', 'GET')).toBe(true);
    expect(isAllowedDuringRecoveryQuarantine('/api/documents/11111111-1111-4111-8111-111111111111', 'DELETE')).toBe(false);
    expect(isAllowedDuringRecoveryQuarantine('/api/backup/emergency', 'POST')).toBe(false);
  });

  it('requires explicit execution authorization and exact allowlisted target binding', async () => {
    const input = await prepare();
    await activateExternalRecoveryQuarantine(input);
    await updateExternalRecoveryQuarantinePhase({ path: input.path, operationReference: input.operationReference,
      restoreId: input.restoreId, phase: 'SNAPSHOT_VERIFIED' });
    const policy = {
      version: 1 as const,
      database: {
        target: input.databaseIdentity,
        source: 'ep-synthetic-source.ap-southeast-1.aws.neon.tech:5432/source_test',
        protected: ['ep-synthetic-source.ap-southeast-1.aws.neon.tech:5432/source_test'],
      },
      r2: {
        target: input.r2Identity,
        source: '0123456789abcdef0123456789abcdef/hafta-source-test',
        backup: 'fedcba9876543210fedcba9876543210/hafta-backup-test',
        protected: ['0123456789abcdef0123456789abcdef/hafta-source-test','fedcba9876543210fedcba9876543210/hafta-backup-test'],
      },
      documentDestinationMode: 'APPLICATION_READY' as const,
    };
    const base = {
      databaseUrl: 'postgresql://sandbox:synthetic@ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test?sslmode=require&channel_binding=require',
      r2Identity: input.r2Identity, quarantineFile: input.path, policy,
      operationReference: input.operationReference, restoreId: input.restoreId,
      backupReference: input.backupReference, operatorId: '33333333-3333-4333-8333-333333333333',
      execute: true, authorize: false, confirmTarget: `${input.databaseIdentity} + ${input.r2Identity}`,
      confirmBackup: input.backupReference,
    };
    vi.stubEnv('OFFLINE_RECOVERY_R2_ACCOUNT_ID','0123456789abcdef0123456789abcdef');
    vi.stubEnv('OFFLINE_RECOVERY_R2_ACCESS_KEY_ID','synthetic-target-key');
    vi.stubEnv('OFFLINE_RECOVERY_R2_SECRET_ACCESS_KEY','synthetic-target-secret');
    vi.stubEnv('OFFLINE_RECOVERY_R2_BUCKET_NAME','hafta-recovery-test');
    vi.stubEnv('OFFLINE_RECOVERY_R2_ENDPOINT','https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    vi.stubEnv('BACKUP_R2_ACCOUNT_ID','fedcba9876543210fedcba9876543210');
    vi.stubEnv('BACKUP_R2_ACCESS_KEY_ID','synthetic-reader-key');
    vi.stubEnv('BACKUP_R2_SECRET_ACCESS_KEY','synthetic-reader-secret');
    vi.stubEnv('BACKUP_R2_BUCKET_NAME','hafta-backup-test');
    vi.stubEnv('BACKUP_R2_ENDPOINT','https://fedcba9876543210fedcba9876543210.r2.cloudflarestorage.com');
    await expect(reconcileRecoverySnapshot(base)).rejects.toThrow('Explicit reconciliation authorization flag is required.');
    await expect(reconcileRecoverySnapshot({ ...base, authorize: true, confirmTarget: `${input.databaseIdentity} + wrong-bucket` }))
      .rejects.toThrow('target confirmation mismatch');
  });

  it('fails closed when file permissions are broader than owner-only', async () => {
    const input = await prepare();
    await activateExternalRecoveryQuarantine(input);
    await chmod(input.path, 0o640);
    vi.stubEnv('RECOVERY_QUARANTINE_FILE', input.path);
    vi.stubEnv('RECOVERY_QUARANTINE_REQUIRED', 'true');
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
  });

  it('fails closed for a corrupt external marker or a database marker bound to a different operation', async () => {
    const input = await prepare();
    const record = await activateExternalRecoveryQuarantine(input);
    vi.stubEnv('RECOVERY_QUARANTINE_FILE', input.path);
    vi.stubEnv('RECOVERY_QUARANTINE_REQUIRED', 'true');
    vi.stubEnv('DATABASE_URL', 'postgresql://sandbox:synthetic@ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test?sslmode=require');
    vi.stubEnv('R2_ACCOUNT_ID', '0123456789abcdef0123456789abcdef');
    vi.stubEnv('R2_ACCESS_KEY_ID', 'synthetic-access');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'synthetic-secret');
    vi.stubEnv('R2_BUCKET_NAME', 'hafta-recovery-test');
    vi.stubEnv('R2_ENDPOINT', 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    await writeFile(input.path, '{corrupt');
    execute.mockResolvedValue({ rows: [] });
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });

    await writeFile(input.path, JSON.stringify(record));
    execute.mockResolvedValue({ rows: [{ value: JSON.stringify({
      ...record, operationReference: 'OFFLINE-DRILL-OTHER',
    }) }] } as never);
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
  });

  it('keeps the gate closed for a partially committed release and opens only after both stores complete', async () => {
    const input = await prepare();
    await activateExternalRecoveryQuarantine(input);
    const pending = await advanceExternalRecoveryQuarantineRelease({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      expectedGeneration: 1, phase: 'PENDING', active: true,
      actorId: '33333333-3333-4333-8333-333333333333', reason: 'Synthetic operator validated all disposable recovery checks.',
    });
    expect(pending.releaseState).toBe('PENDING');
    vi.stubEnv('RECOVERY_QUARANTINE_FILE', input.path);
    vi.stubEnv('RECOVERY_QUARANTINE_REQUIRED', 'true');
    execute.mockResolvedValue({ rows: [{ value: JSON.stringify(pending) }] } as never);
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    const inactivePending = await advanceExternalRecoveryQuarantineRelease({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      expectedGeneration: pending.generation, phase: 'PENDING', active: false,
      actorId: '33333333-3333-4333-8333-333333333333', reason: 'Synthetic operator validated all disposable recovery checks.',
    });
    execute.mockResolvedValue({ rows: [{ value: JSON.stringify({ ...inactivePending, releaseState: 'PENDING' }) }] } as never);
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    const completed = await advanceExternalRecoveryQuarantineRelease({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      expectedGeneration: inactivePending.generation, phase: 'COMPLETED', active: false,
      actorId: '33333333-3333-4333-8333-333333333333', reason: 'Synthetic operator validated all disposable recovery checks.',
    });
    execute.mockResolvedValue({ rows: [{ value: JSON.stringify({ ...completed, generation: completed.generation + 1 }) }] } as never);
    await expect(getRecoveryQuarantineState()).resolves.toMatchObject({ status: 'DISABLED' });
  });

  it('rejects stale release generation and invalid release actor', async () => {
    const input = await prepare();
    await activateExternalRecoveryQuarantine(input);
    await expect(advanceExternalRecoveryQuarantineRelease({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      expectedGeneration: 9, phase: 'PENDING', active: true,
      actorId: '33333333-3333-4333-8333-333333333333', reason: 'Synthetic operator validated all disposable recovery checks.',
    })).rejects.toThrow('stale or invalid');
    await expect(advanceExternalRecoveryQuarantineRelease({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId,
      expectedGeneration: 1, phase: 'PENDING', active: true,
      actorId: 'not-an-id', reason: 'Synthetic operator validated all disposable recovery checks.',
    })).rejects.toThrow('stale or invalid');
  });

  it('recovers an abandoned local lock only after its owner process is confirmed gone', async () => {
    const input = await prepare();
    await activateExternalRecoveryQuarantine(input);
    const lockPath = `${input.path}.lock`;
    await mkdir(lockPath, { mode: 0o700 });
    await writeFile(`${lockPath}/owner.json`, JSON.stringify({ pid: 2_147_483_647, host: hostname(), acquiredAt: new Date(0).toISOString() }), { mode: 0o600 });
    const stale = new Date(Date.now() - 60_000);
    await utimes(lockPath, stale, stale);
    await utimes(`${lockPath}/owner.json`, stale, stale);
    const updated = await updateExternalRecoveryQuarantinePhase({
      path: input.path, operationReference: input.operationReference, restoreId: input.restoreId, phase: 'SNAPSHOT_VERIFIED',
    });
    expect(updated.phase).toBe('SNAPSHOT_VERIFIED');
    expect(updated.generation).toBe(2);
  });
});
