import { drizzle } from 'drizzle-orm/pg-proxy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { claimNextJob, requestCancel } from '@/lib/backup/jobs';
import { validateBackupHistoryDates } from '@/lib/validators/backup';
import { getBackupHistory } from '@/server/queries/backup';

const { query, getDb } = vi.hoisted(() => ({ query: vi.fn(), getDb: vi.fn() }));
vi.mock('@/db', () => ({ getDb }));

const jobId = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
  getDb.mockReturnValue(drizzle(query));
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
