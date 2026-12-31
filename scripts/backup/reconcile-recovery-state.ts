import { loadOfflineEnvironment, parseOfflineCliOptions } from './offline-bootstrap';
import { reconcileRecoverySnapshot } from '@/lib/backup/recovery-reconciliation';

function option(args: string[], name: string) {
  const inline = args.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? '' : '';
}

async function main() {
  const args = process.argv.slice(2);
  const offline = parseOfflineCliOptions(args);
  if (!offline.offline || !offline.envPath || !offline.policyPath) {
    throw new Error('Reconciliation requires --offline-env-file and --offline-policy-file.');
  }
  const policy = await loadOfflineEnvironment(offline.envPath, offline.policyPath);
  if (!process.env.RECOVERY_QUARANTINE_FILE) throw new Error('External recovery quarantine file is required.');
  const result = await reconcileRecoverySnapshot({
    databaseUrl: process.env.OFFLINE_RECOVERY_DATABASE_URL ?? '',
    r2Identity: policy.r2.target,
    quarantineFile: process.env.RECOVERY_QUARANTINE_FILE,
    policy,
    operationReference: option(args, '--operation-reference'),
    restoreId: option(args, '--restore-id'),
    backupReference: option(args, '--confirm-backup'),
    operatorId: option(args, '--operator-id'),
    execute: args.includes('--execute'),
    authorize: args.includes('--authorize-reconciliation'),
    confirmTarget: option(args, '--confirm-target'),
    confirmBackup: option(args, '--confirm-backup'),
  });
  console.log(JSON.stringify({ status: result.mode, result: result.output || null }));
}

main().catch(() => {
  console.error('Recovery reconciliation ditolak atau gagal. Tidak ada target selain identity yang diizinkan yang diproses.');
  process.exitCode = 1;
});
