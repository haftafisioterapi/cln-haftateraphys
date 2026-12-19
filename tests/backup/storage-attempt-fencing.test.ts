import { describe, expect, it } from 'vitest';
import { buildBackupObjectKeys } from '@/lib/backup/storage';

describe('backup attempt object isolation', () => {
  const reference = 'BKP-20261217-ABC234';
  const createdAt = new Date('2026-12-17T08:00:00.000Z');

  it('keeps first-attempt keys backward compatible and isolates retry writes', () => {
    const initial = buildBackupObjectKeys({ id: 'job', reference, type: 'FULL_SYSTEM', attempt: 1 }, createdAt);
    const retry = buildBackupObjectKeys({ id: 'job', reference, type: 'FULL_SYSTEM', attempt: 2 }, createdAt);

    expect(initial.archiveObjectKey).toBe(`full-system/2026/12/17/backup-${reference}.dump.enc`);
    expect(retry.archiveObjectKey).toBe(`full-system/2026/12/17/backup-${reference}.attempt-2.dump.enc`);
    expect(retry.manifestObjectKey).not.toBe(initial.manifestObjectKey);
    expect(retry.documentPrefix).toBe(`full-system/2026/12/17/${reference}/attempt-2/objects`);
  });
});
