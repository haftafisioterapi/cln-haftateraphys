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
import { processNextBackupJob } from '@/lib/backup/worker';
import { recordWorkerHeartbeat } from '@/lib/backup/dispatch';
import { releaseStaleJobs } from '@/lib/backup/jobs';
import { sanitizeBackupError } from '@/lib/backup/errors';

const once = process.argv.includes('--once');
const configuredPollMs = Number(process.env.BACKUP_WORKER_POLL_MS ?? '5000');
const pollMs = Number.isFinite(configuredPollMs) ? Math.min(60_000, Math.max(1_000, configuredPollMs)) : 5_000;
const workerId = `cli-${process.pid}-${Date.now().toString(36)}`;

let running = true;
let stopping = false;

function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[backup-worker] ${signal} received; finishing current job before exit.`);
  running = false;
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log(`[backup-worker] started id=${workerId} once=${once}`);
  let nextMaintenance = 0;

  while (running) {
    try {
      if (Date.now() >= nextMaintenance) {
        await releaseStaleJobs();
        await recordWorkerHeartbeat(workerId);
        nextMaintenance = Date.now() + 60_000;
      }
      const result = await processNextBackupJob(workerId);
      if (result) {
        console.log(`[backup-worker] ${result.status.toLowerCase()} ${result.reference}: ${result.message}`);
        if (once && (result.status === 'FAILED' || result.status === 'QUEUED')) process.exitCode = 1;
      }
      if (once) break;
      if (!result && running) await sleep(pollMs);
    } catch (error) {
      console.error(`[backup-worker] error: ${sanitizeBackupError(error)}`);
      if (once) {
        process.exitCode = 1;
        break;
      }
      if (running) await sleep(Math.max(2_000, pollMs));
    }
  }

  console.log('[backup-worker] stopped');
}

main().catch((error) => {
  console.error(`[backup-worker] fatal: ${sanitizeBackupError(error)}`);
  process.exitCode = 1;
});
