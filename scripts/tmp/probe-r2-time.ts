import { listObjectsFrom, readR2ConfigFromEnv } from '@/lib/storage/r2';
async function main() {
  const config = readR2ConfigFromEnv('R2_');
  if (!config) return;
  for (let i = 0; i < 3; i += 1) {
    const started = Date.now();
    try {
      await listObjectsFrom(config, { maxKeys: 1 });
      console.log('attempt', i, 'ms', Date.now() - started);
    } catch (e) {
      console.log('attempt', i, 'failed ms', Date.now() - started, e instanceof Error ? e.message : e);
    }
  }
  process.exit(0);
}
main();
