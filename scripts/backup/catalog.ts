import { loadOfflineEnvironment, parseOfflineCliOptions } from './offline-bootstrap';

async function main() {
  const options = parseOfflineCliOptions(process.argv.slice(2));
  if (options.offline) {
    if (!options.envPath || !options.policyPath) {
      throw new Error('Offline mode requires --offline-env-file and --offline-policy-file.');
    }
    await loadOfflineEnvironment(options.envPath, options.policyPath);
  } else if (options.policyPath) {
    throw new Error('--offline-policy-file requires --offline-env-file.');
  } else {
    const environment = await import('./load-env');
    environment.loadBackupEnvironment();
  }
  const command = await import('./catalog-command');
  await command.runCatalogCommand();
}

main().catch((error: unknown) => {
  console.error('Catalog verification failed. Check the selected environment and backup integrity.');
  process.exitCode = 1;
});
