import { loadOfflineEnvironment, parseOfflineCliOptions } from './offline-bootstrap';

async function main() {
  const options = parseOfflineCliOptions(process.argv.slice(2));
  let policy = null;
  if (options.offline) {
    if (!options.envPath || !options.policyPath) {
      throw new Error('Offline mode requires --offline-env-file and --offline-policy-file.');
    }
    policy = await loadOfflineEnvironment(options.envPath, options.policyPath);
  } else if (options.policyPath) {
    throw new Error('--offline-policy-file requires --offline-env-file.');
  } else {
    const environment = await import('./load-env');
    environment.loadBackupEnvironment();
  }

  const command = await import('./restore-command');
  await command.runRestoreCommand(policy);
}

main().catch(() => {
  console.error('Pemulihan tidak dijalankan. Periksa file konfigurasi offline, policy, integritas backup, dan otorisasi.');
  process.exitCode = 1;
});
