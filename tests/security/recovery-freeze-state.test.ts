import { afterEach, describe, expect, it, vi } from 'vitest';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('@/db', () => ({ getDb: () => ({ execute }) }));
vi.mock('@/lib/backup/recovery-quarantine', () => ({
  getRecoveryQuarantineState: vi.fn(async () => ({ status: 'DISABLED', generation: 0, record: null })),
}));

import { getRecoveryFreezeState, isRecoveryWriteBlocked } from '@/lib/maintenance';

const activeRecord = {
  version: 1, active: true, generation: 12, requestId: '11111111-1111-4111-8111-111111111111',
  incident: 'INC-SYNTHETIC-12', reason: 'Synthetic test freeze reason.', backupId: '22222222-2222-4222-8222-222222222222',
  backupReference: 'BKP-20261215-ABC234', manifestChecksum: 'a'.repeat(64), target: 'sandbox-target',
  activatedBy: '33333333-3333-4333-8333-333333333333', activatedAt: '2026-12-15T00:00:00.000Z',
};

describe('central recovery freeze state', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

  it('reads a fresh generation on every call instead of caching process state', async () => {
    execute.mockResolvedValueOnce({ rows: [{ value: JSON.stringify(activeRecord) }] })
      .mockResolvedValueOnce({ rows: [{ value: JSON.stringify({ ...activeRecord, active: false, generation: 13 }) }] });
    await expect(getRecoveryFreezeState()).resolves.toMatchObject({ status: 'ACTIVE', generation: 12 });
    await expect(getRecoveryFreezeState()).resolves.toMatchObject({ status: 'DISABLED', generation: 13 });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('fails closed if the state row is malformed or unavailable', async () => {
    execute.mockResolvedValueOnce({ rows: [{ value: '{invalid' }] });
    await expect(getRecoveryFreezeState()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    execute.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(isRecoveryWriteBlocked()).resolves.toBe(true);
  });

  it('keeps the environment override one-way and independent of the centralized record', async () => {
    vi.stubEnv('RECOVERY_WRITE_FREEZE', 'true');
    execute.mockResolvedValueOnce({ rows: [{ value: JSON.stringify({ ...activeRecord, active: false, generation: 8 }) }] });
    await expect(getRecoveryFreezeState()).resolves.toMatchObject({ status: 'DISABLED', generation: 8 });
    await expect(isRecoveryWriteBlocked()).resolves.toBe(true);
  });
});
