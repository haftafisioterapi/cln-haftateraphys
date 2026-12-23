import { afterEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

const mocks = vi.hoisted(() => ({
  batch: vi.fn(),
  execute: vi.fn((statement: unknown) => ({ statement })),
  quarantine: vi.fn(),
}));

vi.mock('@/db', () => ({ getDb: () => ({ batch: mocks.batch, execute: mocks.execute }) }));
vi.mock('@/lib/backup/recovery-quarantine', () => ({ getRecoveryQuarantineState: mocks.quarantine }));

import { notifyBackupOperators } from '@/lib/backup/notifications';

afterEach(() => vi.clearAllMocks());

describe('backup operator notification dispatch', () => {
  it('suppresses notifications without querying the database during quarantine', async () => {
    mocks.quarantine.mockResolvedValue({ status: 'ACTIVE', generation: 4, record: null });

    await expect(notifyBackupOperators({ title: 'Synthetic event', message: 'Synthetic only.' }))
      .resolves.toEqual({ sent: 0, deduped: 0 });
    expect(mocks.batch).not.toHaveBeenCalled();
  });

  it('serializes and deduplicates recent notifications for active Super Admin recipients', async () => {
    mocks.quarantine.mockResolvedValue({ status: 'DISABLED', generation: 0, record: null });
    mocks.batch.mockResolvedValue([{}, { rows: [{ sent: 0, deduped: 1 }] }] as never);

    await expect(notifyBackupOperators({ title: 'Synthetic event', message: 'Synthetic only.' }))
      .resolves.toEqual({ sent: 0, deduped: 1 });
    const batched = mocks.batch.mock.calls[0]?.[0] as { statement: Parameters<PgDialect['sqlToQuery']>[0] }[];
    const statements = batched.map(({ statement }) => new PgDialect().sqlToQuery(statement).sql);
    expect(statements[0]).toContain('pg_advisory_xact_lock');
    expect(statements[1]).toContain('insert into notifications');
    expect(statements[1]).toContain('not exists');
    expect(statements[1]).toContain("profiles.account_type = 'SUPER_ADMIN'");
    expect(statements[1]).toContain('users.suspended_at is null');
  });
});
