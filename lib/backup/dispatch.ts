import { getBackupWorkerSecret, getBackupWorkerUrl } from './config';
import { getDb } from '@/db';
import { appSettings } from '@/db/schema';
import { inArray, sql } from 'drizzle-orm';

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
    const headers: Record<string, string> = {
      authorization: `Bearer ${secret}`,
      'content-type': 'application/json',
    };
    const protectionBypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
    if (process.env.VERCEL === '1' && protectionBypass && process.env.VERCEL_URL) {
      const target = new URL(url);
      if (target.origin === `https://${process.env.VERCEL_URL}`) {
        // The project-level SSO protection blocks server-to-server Preview
        // dispatch unless this same-deployment bypass is present. The worker
        // still validates its separate BACKUP_WORKER_AUTH_SECRET bearer.
        headers['x-vercel-protection-bypass'] = protectionBypass;
      }
    }
    const response = await fetch(url, {
      method: 'POST',
      headers,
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
    const now = new Date();
    await getDb()
      .insert(appSettings)
      .values([
        { key: 'backup_worker_heartbeat_at', value: now.toISOString(), updatedAt: now },
        { key: 'backup_worker_id', value: workerId, updatedAt: now },
      ])
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` },
        setWhere: sql`${appSettings.updatedAt} <= excluded.updated_at`,
      });
  } catch {
    // diagnostic only
  }
}

export async function getWorkerHeartbeat(): Promise<{ at: Date | null; workerId: string | null }> {
  try {
    const rows = await getDb()
      .select({ key: appSettings.key, value: appSettings.value })
      .from(appSettings)
      .where(inArray(appSettings.key, ['backup_worker_heartbeat_at', 'backup_worker_id']));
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
