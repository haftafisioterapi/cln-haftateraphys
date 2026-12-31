import { randomBytes as nodeRandomBytes } from 'node:crypto';

export type BackupJobStatus =
  | 'QUEUED'
  | 'PROCESSING'
  | 'DUMPING'
  | 'COMPRESSING'
  | 'ENCRYPTING'
  | 'UPLOADING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCEL_REQUESTED'
  | 'CANCELLED';

/** Legal terminalization for transient state restored from an older snapshot. */
export const RESTORED_SNAPSHOT_JOB_TRANSITIONS: Partial<Record<BackupJobStatus, BackupJobStatus>> = {
  QUEUED: 'CANCELLED',
  PROCESSING: 'FAILED',
  DUMPING: 'FAILED',
  COMPRESSING: 'FAILED',
  ENCRYPTING: 'FAILED',
  UPLOADING: 'FAILED',
  VERIFYING: 'FAILED',
  CANCEL_REQUESTED: 'CANCELLED',
};

export const RESTORED_SNAPSHOT_RESTORE_TRANSITIONS = {
  REQUESTED: 'CANCELLED',
  APPROVED: 'REVOKED',
  RUNNING: 'CANCELLED',
} as const;

export function getRestoredSnapshotJobStatus(status: BackupJobStatus): BackupJobStatus | null {
  return RESTORED_SNAPSHOT_JOB_TRANSITIONS[status] ?? null;
}

export const BACKUP_JOB_STATUSES: readonly BackupJobStatus[] = [
  'QUEUED',
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'COMPLETED',
  'FAILED',
  'CANCEL_REQUESTED',
  'CANCELLED',
];

export const TERMINAL_STATUSES: readonly BackupJobStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED'];

export const ACTIVE_STATUSES: readonly BackupJobStatus[] = [
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'CANCEL_REQUESTED',
];

const TRANSITIONS: Record<BackupJobStatus, readonly BackupJobStatus[]> = {
  QUEUED: ['PROCESSING', 'CANCELLED', 'CANCEL_REQUESTED', 'FAILED'],
  PROCESSING: ['DUMPING', 'ENCRYPTING', 'UPLOADING', 'VERIFYING', 'COMPLETED', 'FAILED', 'CANCEL_REQUESTED'],
  DUMPING: ['COMPRESSING', 'ENCRYPTING', 'FAILED', 'CANCEL_REQUESTED'],
  COMPRESSING: ['ENCRYPTING', 'FAILED', 'CANCEL_REQUESTED'],
  ENCRYPTING: ['UPLOADING', 'FAILED', 'CANCEL_REQUESTED'],
  UPLOADING: ['VERIFYING', 'FAILED', 'CANCEL_REQUESTED'],
  VERIFYING: ['COMPLETED', 'FAILED', 'CANCEL_REQUESTED'],
  COMPLETED: [],
  FAILED: [],
  CANCEL_REQUESTED: ['CANCELLED', 'FAILED'],
  CANCELLED: [],
};

export function canTransition(from: BackupJobStatus, to: BackupJobStatus): boolean {
  if (from === to) return false;
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function isTerminal(status: BackupJobStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function isActive(status: BackupJobStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

export function isCancellable(status: BackupJobStatus, operation: string): boolean {
  return operation === 'BACKUP' && (status === 'QUEUED' || canTransition(status, 'CANCEL_REQUESTED'));
}

/** Exponential backoff: 30s, 2m, 8m (bounded). */
export function retryDelayMs(retryCount: number): number {
  const safe = Math.max(0, Math.min(10, Math.trunc(retryCount)));
  return Math.min(8 * 60_000, 30_000 * 4 ** safe);
}

export function nextRetryAt(retryCount: number, now = new Date()): Date {
  return new Date(now.getTime() + retryDelayMs(retryCount));
}

const REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateBackupReference(date = new Date(), randomBytes?: Uint8Array): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const source =
    randomBytes ??
    (() => {
      return nodeRandomBytes(6);
    })();
  let suffix = '';
  for (let index = 0; index < 6; index += 1) {
    suffix += REFERENCE_ALPHABET[source[index % source.length] % REFERENCE_ALPHABET.length];
  }
  return `BKP-${year}${month}${day}-${suffix}`;
}
