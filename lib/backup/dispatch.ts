import { getBackupWorkerSecret, getBackupWorkerUrl } from './config';
import { getDb } from '@/db';
import { appSettings } from '@/db/schema';

/**
 * Fire-and-forget dispatch to the dedicated backup worker.
 * The job is already persisted; a dispatch failure never loses the job.
 */
export async function dispatchBackupWorker(jobId: string): Promise<{ dispatched: boolean; reason?: string }> {
  const url = getBackupWorkerUrl();
  const secret = getBackupWorkerSecret();
  if (!url || !secret) {
    return { dispatched: false, reason: 'worker-not-configured' };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secret}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jobId }),
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return { dispatched: false, reason: `worker-http-${response.status}` };
    return { dispatched: true };
  } catch {
    return { dispatched: false, reason: 'worker-unreachable' };
  }
}

export async function recordWorkerHeartbeat(workerId: string) {
  try {
    const now = new Date().toISOString();
    const db = getDb();
    for (const [key, value] of [
      ['backup_worker_heartbeat_at', now],
      ['backup_worker_id', workerId],
    ] as const) {
      await db
        .insert(appSettings)
        .values({ key, value })
        .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    }
  } catch {
    // diagnostic only
  }
}

export async function getWorkerHeartbeat(): Promise<{ at: Date | null; workerId: string | null }> {
  try {
    const rows = await getDb().select({ key: appSettings.key, value: appSettings.value }).from(appSettings);
    const map = new Map(rows.map((row) => [row.key, row.value]));
    const raw = map.get('backup_worker_heartbeat_at');
    const date = raw ? new Date(raw) : null;
    return {
      at: date && !Number.isNaN(date.getTime()) ? date : null,
      workerId: map.get('backup_worker_id') ?? null,
    };
  } catch {
    return { at: null, workerId: null };
  }
}
