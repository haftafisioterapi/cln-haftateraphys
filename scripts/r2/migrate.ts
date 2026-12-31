/**
 * Migrasi bucket R2 lama → baru dengan copy non-destruktif.
 *
 *   Dry-run (default, read-only):
 *     pnpm r2:migrate -- --prefix=patients/
 *
 *   Eksekusi (butuh approval eksplisit):
 *     pnpm r2:migrate -- --execute --approval "CHG-123" --prefix=patients/
 *
 *   Verifikasi ulang manifest:
 *     pnpm r2:migrate -- --verify-only --manifest artifacts/r2-migration/manifests/<file>.json
 *
 * Sumber memakai env `R2_SOURCE_*`; target memakai env runtime `R2_*`.
 * Script TIDAK PERNAH menghapus objek (tidak ada panggilan DELETE).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { readR2ConfigFromEnv, type R2Config } from '../../lib/storage/r2';
import {
  executeMigration,
  planMigration,
  sanitizeError,
  sha256Hex,
  summarizeMigration,
  verifyMigration,
  type MigrationEntry,
  type MigrationManifest,
} from '../../lib/storage/r2-migration';

const DEFAULT_MAX_OBJECTS = 20_000;
const DEFAULT_MAX_BYTES = 50 * 1024 * 1024 * 1024; // 50 GiB

type Options = {
  mode: 'dry-run' | 'execute' | 'verify';
  manifest: string;
  prefix?: string;
  overwrite: boolean;
  againstSource: boolean;
  approval?: string;
  expectTargetBucket?: string;
  concurrency: number;
  retries: number;
  maxObjects: number;
  maxBytes: number;
};

function readArg(name: string) {
  const argv = process.argv.slice(2);
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === `--${name}` && argv[index + 1] && !argv[index + 1].startsWith('--')) {
      return argv[index + 1];
    }
    if (item.startsWith(`--${name}=`)) return item.slice(name.length + 3);
  }
  return undefined;
}

function hasFlag(name: string) {
  return process.argv.includes(`--${name}`);
}

function parseNumber(name: string, fallback: number) {
  const raw = readArg(name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} harus angka positif.`);
  return Math.floor(value);
}

function parseOptions(): Options {
  const verify = hasFlag('verify-only');
  const execute = hasFlag('execute');
  if (verify && execute) throw new Error('Pilih salah satu: --verify-only atau --execute.');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return {
    mode: verify ? 'verify' : execute ? 'execute' : 'dry-run',
    manifest: resolve(
      readArg('manifest') ?? `artifacts/r2-migration/manifests/manifest-${stamp}.json`,
    ),
    prefix: readArg('prefix'),
    overwrite: hasFlag('overwrite'),
    againstSource: hasFlag('against-source'),
    approval: readArg('approval'),
    expectTargetBucket: readArg('expect-target-bucket'),
    concurrency: parseNumber('concurrency', 4),
    retries: parseNumber('retries', 3),
    maxObjects: parseNumber('max-objects', DEFAULT_MAX_OBJECTS),
    maxBytes: parseNumber('max-bytes', DEFAULT_MAX_BYTES),
  };
}

async function saveManifest(path: string, manifest: MigrationManifest) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
}

async function readManifest(path: string): Promise<MigrationManifest> {
  const parsed = JSON.parse(await readFile(path, 'utf8')) as MigrationManifest;
  if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error('Format manifest tidak dikenali.');
  }
  return parsed;
}

function keyFingerprint(key: string) {
  return sha256Hex(key).slice(0, 12);
}

function mergeEntries(entries: MigrationEntry[], results: MigrationEntry[]) {
  const byKey = new Map(results.map((entry) => [entry.key, entry]));
  return entries.map((entry) => byKey.get(entry.key) ?? entry);
}

function printSummary(label: string, entries: MigrationEntry[]) {
  const summary = summarizeMigration(entries);
  console.log(
    `${label}: total=${summary.total} planned=${summary.planned} identical=${summary.identical} ` +
      `conflict=${summary.conflict} copied=${summary.copied} verified=${summary.verified} ` +
      `failed=${summary.failed} bytes=${summary.totalBytes}`,
  );
  const attention = entries.filter(
    (entry) => entry.status === 'conflict' || entry.status === 'failed',
  );
  for (const entry of attention.slice(0, 10)) {
    console.log(
      `  ${entry.status.toUpperCase()} #${keyFingerprint(entry.key)} — ${entry.error ?? 'target sudah ada dengan isi berbeda'}`,
    );
  }
  if (attention.length > 10) {
    console.log(`  … ${attention.length - 10} entri lain perlu perhatian (lihat manifest).`);
  }
}

function requireTargetConfig(options: Options): { source: R2Config; target: R2Config } {
  const source = readR2ConfigFromEnv('R2_SOURCE_');
  const target = readR2ConfigFromEnv();
  if (!source || !target) {
    const missing = [
      !source
        ? 'R2_SOURCE_ACCOUNT_ID, R2_SOURCE_ACCESS_KEY_ID, R2_SOURCE_SECRET_ACCESS_KEY, R2_SOURCE_BUCKET_NAME'
        : null,
      !target ? 'R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME' : null,
    ]
      .filter(Boolean)
      .join(' | ');
    throw new Error(`Konfigurasi belum lengkap: ${missing}`);
  }
  if (source.endpoint === target.endpoint && source.bucket === target.bucket) {
    throw new Error('Bucket sumber dan target sama; migrasi dibatalkan.');
  }
  if (options.expectTargetBucket && target.bucket !== options.expectTargetBucket) {
    throw new Error(
      `Target bucket tidak sesuai ekspektasi (${options.expectTargetBucket}). Migrasi dibatalkan.`,
    );
  }
  return { source, target };
}

async function main() {
  const options = parseOptions();

  if (options.mode === 'verify') {
    const { source, target } = requireTargetConfig(options);
    const manifest = await readManifest(options.manifest);
    console.log(
      `Verifikasi manifest: source=${manifest.sourceBucket} target=${manifest.targetBucket} entries=${manifest.entries.length}`,
    );
    const verified = await verifyMigration({
      source,
      target,
      entries: manifest.entries,
      againstSource: options.againstSource,
      concurrency: options.concurrency,
    });
    const next: MigrationManifest = { ...manifest, mode: 'verify', entries: verified };
    await saveManifest(options.manifest, next);
    printSummary('Verifikasi', verified);
    if (verified.some((entry) => entry.status === 'failed')) process.exitCode = 1;
    return;
  }

  if (options.mode === 'execute' && !options.approval?.trim()) {
    throw new Error(
      'Eksekusi migrasi memerlukan persetujuan eksplisit: --approval "<referensi approval>".',
    );
  }

  const { source, target } = requireTargetConfig(options);
  console.log(
    `Mode=${options.mode} source=${source.bucket} target=${target.bucket} prefix=${
      options.prefix ?? '(semua)'
    } overwrite=${options.overwrite} approval=${options.approval ?? '-'}`,
  );

  const planned = await planMigration({
    source,
    target,
    prefix: options.prefix,
    overwrite: options.overwrite,
    maxObjects: options.maxObjects,
    maxBytes: options.maxBytes,
    onProgress: (checked) => {
      if (checked % 500 === 0) console.log(`  diperiksa=${checked}`);
    },
  });

  const manifest: MigrationManifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    mode: options.mode,
    sourceBucket: source.bucket,
    targetBucket: target.bucket,
    prefix: options.prefix ?? null,
    entries: planned,
  };

  if (options.mode === 'dry-run') {
    await saveManifest(options.manifest, manifest);
    printSummary('Rencana', planned);
    console.log(`Manifest: ${options.manifest} (belum ada objek yang disalin)`);
    if (planned.some((entry) => entry.status === 'conflict')) process.exitCode = 1;
    return;
  }

  printSummary('Rencana', planned);
  const copied = await executeMigration({
    source,
    target,
    entries: planned,
    overwrite: options.overwrite,
    concurrency: options.concurrency,
    retries: options.retries,
    onProgress: (completed, total) => {
      if (completed === total || completed % 250 === 0) {
        console.log(`  disalin/dilewati=${completed}/${total}`);
      }
    },
  });

  const afterCopy = mergeEntries(planned, copied);
  manifest.entries = afterCopy;
  await saveManifest(options.manifest, manifest);
  printSummary('Setelah salin', afterCopy);

  const verified = await verifyMigration({
    source,
    target,
    entries: afterCopy,
    againstSource: true,
    concurrency: options.concurrency,
  });
  manifest.mode = 'execute';
  manifest.entries = verified;
  await saveManifest(options.manifest, manifest);
  printSummary('Verifikasi akhir', verified);
  console.log(`Manifest: ${options.manifest}`);
  if (verified.some((entry) => entry.status === 'failed' || entry.status === 'conflict')) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  const config = (() => {
    try {
      return readR2ConfigFromEnv();
    } catch {
      return null;
    }
  })();
  console.error(
    'Migrasi R2 gagal:',
    config && error instanceof Error ? sanitizeError(error, config) : error instanceof Error ? error.message : error,
  );
  process.exitCode = 2;
});
