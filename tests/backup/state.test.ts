import { describe, expect, it } from 'vitest';
import {
  canTransition,
  generateBackupReference,
  isActive,
  isCancellable,
  isTerminal,
  nextRetryAt,
  getRestoredSnapshotJobStatus,
  RESTORED_SNAPSHOT_RESTORE_TRANSITIONS,
  retryDelayMs,
} from '@/lib/backup/state';

describe('backup job state machine', () => {
  it('terminalizes historical snapshot work without forging completion', () => {
    expect(getRestoredSnapshotJobStatus('QUEUED')).toBe('CANCELLED');
    expect(getRestoredSnapshotJobStatus('DUMPING')).toBe('FAILED');
    expect(getRestoredSnapshotJobStatus('CANCEL_REQUESTED')).toBe('CANCELLED');
    expect(getRestoredSnapshotJobStatus('COMPLETED')).toBeNull();
    expect(RESTORED_SNAPSHOT_RESTORE_TRANSITIONS).toEqual({
      REQUESTED: 'CANCELLED', APPROVED: 'REVOKED', RUNNING: 'CANCELLED',
    });
  });

  it('allows the documented happy path', () => {
    const path = ['QUEUED', 'PROCESSING', 'DUMPING', 'ENCRYPTING', 'UPLOADING', 'VERIFYING', 'COMPLETED'] as const;
    for (let index = 0; index < path.length - 1; index += 1) {
      expect(canTransition(path[index], path[index + 1])).toBe(true);
    }
  });

  it('rejects illegal transitions and self-transitions', () => {
    expect(canTransition('COMPLETED', 'PROCESSING')).toBe(false);
    expect(canTransition('QUEUED', 'COMPLETED')).toBe(false);
    expect(canTransition('FAILED', 'QUEUED')).toBe(false);
    expect(canTransition('DUMPING', 'VERIFYING')).toBe(false);
    expect(canTransition('PROCESSING', 'PROCESSING')).toBe(false);
  });

  it('allows cancellation checkpoints', () => {
    expect(canTransition('UPLOADING', 'CANCEL_REQUESTED')).toBe(true);
    expect(canTransition('CANCEL_REQUESTED', 'CANCELLED')).toBe(true);
    expect(isCancellable('QUEUED', 'BACKUP')).toBe(true);
    expect(isCancellable('VERIFYING', 'BACKUP')).toBe(true);
    expect(isCancellable('COMPLETED', 'BACKUP')).toBe(false);
    expect(isCancellable('CANCEL_REQUESTED', 'BACKUP')).toBe(false);
    expect(isCancellable('VERIFYING', 'VERIFY')).toBe(false);
    expect(isCancellable('QUEUED', 'TEST_RESTORE')).toBe(false);
    expect(isCancellable('PROCESSING', 'RETENTION')).toBe(false);
  });

  it('classifies terminal and active states', () => {
    expect(isTerminal('COMPLETED')).toBe(true);
    expect(isTerminal('FAILED')).toBe(true);
    expect(isTerminal('CANCELLED')).toBe(true);
    expect(isTerminal('VERIFYING')).toBe(false);
    expect(isActive('DUMPING')).toBe(true);
    expect(isActive('QUEUED')).toBe(false);
  });

  it('uses bounded exponential backoff', () => {
    expect(retryDelayMs(0)).toBe(30_000);
    expect(retryDelayMs(1)).toBe(120_000);
    expect(retryDelayMs(2)).toBe(480_000);
    expect(retryDelayMs(99)).toBe(480_000);
    const now = new Date('2026-01-01T00:00:00Z');
    expect(nextRetryAt(0, now).toISOString()).toBe('2026-01-01T00:00:30.000Z');
  });

  it('creates readable references without patient identifiers', () => {
    const reference = generateBackupReference(new Date('2026-12-12T10:20:30Z'), new Uint8Array([0, 1, 2, 3, 4, 5]));
    expect(reference).toMatch(/^BKP-20261212-[A-Z2-9]{6}$/);
    expect(reference).not.toContain('patient');
  });
});
