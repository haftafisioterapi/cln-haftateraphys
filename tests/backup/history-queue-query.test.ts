import { getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRelative } from '@/components/dashboard/backup/backup-format';
import { backupJobs } from '@/db/schema';
import { claimNextJob, requestCancel } from '@/lib/backup/jobs';
import { validateBackupHistoryDates } from '@/lib/validators/backup';
import { getBackupHistory, getBackupOverview } from '@/server/queries/backup';

const { query, getDb } = vi.hoisted(() => ({ query: vi.fn(), getDb: vi.fn() }));
vi.mock('@/db', () => ({ getDb }));
vi.mock('@/lib/backup/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backup/config')>()),
  readBackupR2Config: () => null,
}));

const jobId = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
  getDb.mockReturnValue(drizzle(query));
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

describe('backup history filters', () => {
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
  it.each(['PROCESSING', 'CANCEL_REQUESTED'])('rechecks the lease while claiming %s', async (status) => {
    query.mockResolvedValueOnce({ rows: [[jobId, status]] });
    expect(await claimNextJob('worker-2')).toBeNull();

    const [statement] = query.mock.calls[1];
    const predicate = statement.split(' where ')[1];
    expect(predicate).toContain('"lease_expires_at" <');
    expect(predicate).toContain('"status" =');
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
