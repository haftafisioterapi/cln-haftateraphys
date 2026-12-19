/**
 * Dedicated backup worker loop.
 *
 * Requirements:
 * - PostgreSQL client tools (pg_dump/pg_restore) available on PATH.
 * - DIRECT_DATABASE_URL / DIRECT_URL (unpooled).
 * - BACKUP_R2_* credentials and BACKUP_ENCRYPTION_KEY.
 *
 * Run:
 *   pnpm backup:worker
 *   pnpm backup:worker --once
 */
import { loadBackupEnvironment } from './load-env';
import { processNextBackupJob } from '@/lib/backup/worker';
import { recordWorkerHeartbeat } from '@/lib/backup/dispatch';
import { releaseStaleJobs } from '@/lib/backup/jobs';
import { sanitizeBackupError } from '@/lib/backup/errors';
import { runBackupScheduler } from '@/lib/backup/scheduler';

loadBackupEnvironment();

const once = process.argv.includes('--once');
const schedule = process.argv.includes('--schedule');
const drain = process.argv.includes('--drain');
const backupOnly = process.argv.includes('--backup-only');
const backupOperations = ['BACKUP', 'VERIFY', 'RETENTION'] as const;
const configuredPollMs = Number(process.env.BACKUP_WORKER_POLL_MS ?? '5000');
const pollMs = Number.isFinite(configuredPollMs) ? Math.min(60_000, Math.max(1_000, configuredPollMs)) : 5_000;
const workerId = `cli-${process.pid}-${Date.now().toString(36)}`;

let running = true;
let stopping = false;
const shutdownController = new AbortController();

function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  shutdownController.abort();
  console.log(`[backup-worker] ${signal} received; finishing current job before exit.`);
  running = false;
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

async function sleep(ms: number, signal: AbortSignal) {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function main() {
  console.log(`[backup-worker] started id=${workerId} once=${once}`);
  let nextMaintenance = 0;
  let nextSchedule = 0;

  while (running) {
    try {
      if (schedule && Date.now() >= nextSchedule) {
        const scheduled = await runBackupScheduler({ enqueue: async () => undefined });
        console.log(
          `[backup-worker] scheduler due=${scheduled.due} enqueued=${scheduled.enqueued.length} skipped=${scheduled.skipped.length} missed=${scheduled.missed.length}`,
        );
        nextSchedule = Date.now() + 60_000;
      }

      if (Date.now() >= nextMaintenance) {
        await releaseStaleJobs();
        await recordWorkerHeartbeat(workerId);
        nextMaintenance = Date.now() + 60_000;
      }
      const result = await processNextBackupJob(workerId, {
        claimSignal: shutdownController.signal,
        ...(backupOnly ? { allowedOperations: backupOperations } : {}),
      });
      if (result) {
        console.log(`[backup-worker] ${result.status.toLowerCase()} ${result.reference}: ${result.message}`);
        if (once && (result.status === 'FAILED' || result.status === 'QUEUED')) process.exitCode = 1;
      }
      if (once && (!drain || !result || result.status === 'QUEUED')) break;
      if (!result && running) await sleep(pollMs, shutdownController.signal);
    } catch (error) {
      console.error(`[backup-worker] error: ${sanitizeBackupError(error)}`);
      if (once) {
        process.exitCode = 1;
        break;
      }
      if (running) await sleep(Math.max(2_000, pollMs), shutdownController.signal);
    }
  }

  console.log('[backup-worker] stopped');
}

main().catch((error) => {
  console.error(`[backup-worker] fatal: ${sanitizeBackupError(error)}`);
  process.exitCode = 1;
});
