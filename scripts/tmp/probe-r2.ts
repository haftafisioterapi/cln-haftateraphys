import { listObjectsFrom, readR2ConfigFromEnv } from '@/lib/storage/r2';

async function main() {
  const config = readR2ConfigFromEnv('R2_');
  console.log('r2 configured:', Boolean(config), 'bucket:', config?.bucket, 'endpoint:', config?.endpoint);
  if (!config) return;
  try {
    const page = await listObjectsFrom(config, { maxKeys: 1 });
    console.log('list ok objects:', page.objects.length, 'truncated:', page.isTruncated);
  } catch (error) {
    console.error('list failed:', error instanceof Error ? error.message : error);
  }
  process.exit(0);
}
main();
