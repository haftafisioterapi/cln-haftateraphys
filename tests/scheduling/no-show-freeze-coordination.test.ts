import { afterEach, describe, expect, it, vi } from 'vitest';

const { transaction, executeLock, updateWhere, patientUpdate } = vi.hoisted(() => ({
  transaction: vi.fn(),
  executeLock: vi.fn(),
  updateWhere: vi.fn(),
  patientUpdate: vi.fn(),
}));

vi.mock('@/db', () => ({ getDb: () => ({ transaction }) }));
vi.mock('@/server/queries/next-therapy-sync', () => ({ syncNextTherapyAt: vi.fn() }));

import { PgDialect } from 'drizzle-orm/pg-core';
import { recoveryCoordinationLock } from '@/lib/backup/recovery-coordination';
import { expireMissedAppointments } from '@/server/queries/appointments';

const oldAppointment = {
  id: '11111111-1111-4111-8111-111111111111',
  patientId: '22222222-2222-4222-8222-222222222222',
  scheduledDate: '2026-12-15',
  startTime: '09:00:00',
};

function configureDatabase(updated: boolean) {
  updateWhere.mockImplementation(() => undefined);
  const firstSelect = {
    from: () => ({ where: async () => [oldAppointment] }),
  };
  const nextSelect = {
    from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [] }) }) }),
  };
  let updateIndex = 0;
  const tx = {
    execute: executeLock,
    select: vi.fn().mockReturnValueOnce(firstSelect).mockReturnValue(nextSelect),
    update: vi.fn(() => {
      const currentUpdate = updateIndex++;
      return { set: () => ({ where: (condition: unknown) => {
        updateWhere(condition);
        return currentUpdate === 0
          ? { returning: async () => updated ? [{ patientId: oldAppointment.patientId }] : [] }
          : Promise.resolve(undefined);
      } }) };
    }),
  };
  transaction.mockImplementation(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx));
  return tx;
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('automatic NO_SHOW sweep freeze coordination', () => {
  it('acquires the shared lock and gates its mutation on freeze and quarantine state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
    executeLock.mockResolvedValue(undefined);
    const tx = configureDatabase(true);

    await expireMissedAppointments();

    expect(tx.execute).toHaveBeenCalledWith(recoveryCoordinationLock);
    const where = updateWhere.mock.calls[0]?.[0];
    expect(where).toBeDefined();
    const query = new PgDialect().sqlToQuery(where).sql;
    expect(query).toContain("recovery_write_freeze_state");
    expect(query).toContain("recovery_quarantine_state");
    expect(tx.update).toHaveBeenCalledTimes(2); // appointment transition and patient summary, in one transaction
  });

  it('does not update patient summary when freeze or quarantine excludes the NO_SHOW transition', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-17T12:01:01.000Z'));
    executeLock.mockResolvedValue(undefined);
    const tx = configureDatabase(false);

    await expireMissedAppointments();

    expect(tx.execute).toHaveBeenCalledWith(recoveryCoordinationLock);
    expect(updateWhere).toHaveBeenCalledTimes(1);
    expect(tx.update).toHaveBeenCalledTimes(1);
  });
});
