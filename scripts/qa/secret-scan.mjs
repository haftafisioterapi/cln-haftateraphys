#!/usr/bin/env node
/**
 * Client-bundle secret scan.
 *
 * Reads secret values from `.env` (never printing them) and checks whether any
 * value appears in the browser bundle under `.next/static`. Server bundles are
 * excluded on purpose: they legitimately read `process.env` at runtime, while
 * the client bundle must never contain the values.
 *
 * Usage: node scripts/qa/secret-scan.mjs [--json]
 * Exit code 1 when a secret value is found in client output.
 */
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const ENV_FILE = '.env';
const CLIENT_DIR = '.next/static';
const REPORT_PATH = 'docs/reports/superadmin-system-control-center/evidence/security/secret-scan.json';

const SECRET_KEYS = [
  'DATABASE_URL',
  'DIRECT_URL',
  'BETTER_AUTH_SECRET',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'BACKUP_R2_ACCOUNT_ID',
  'BACKUP_R2_ACCESS_KEY_ID',
  'BACKUP_R2_SECRET_ACCESS_KEY',
  'BACKUP_ENCRYPTION_KEY',
  'BACKUP_WORKER_AUTH_SECRET',
  'EMAIL_PROVIDER_API_KEY',
  'CRON_SECRET',
  'SENTRY_AUTH_TOKEN',
  'SUPER_ADMIN_PASSWORD',
];

const MIN_LENGTH = 8;

function parseEnv(text) {
  const values = new Map();
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (value.length >= MIN_LENGTH) values.set(match[1], value);
  }
  return values;
}

/** Also check URL credentials separately so a password alone is detected. */
function expandValues(key, value) {
  const candidates = [value];
  if (value.includes('://')) {
    try {
      const url = new URL(value);
      if (url.password) candidates.push(decodeURIComponent(url.password));
      if (url.username) candidates.push(decodeURIComponent(url.username));
    } catch {
      // ignore malformed URL
    }
  }
  return candidates.filter((candidate) => candidate.length >= MIN_LENGTH);
}

async function* walk(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else yield full;
  }
}

async function main() {
  let envText = '';
  try {
    envText = await readFile(ENV_FILE, 'utf8');
  } catch {
    console.error(`Tidak dapat membaca ${ENV_FILE}. Jalankan scan di root proyek.`);
    process.exit(1);
  }

  const secrets = parseEnv(envText);
  const targets = [];
  for (const key of SECRET_KEYS) {
    const value = secrets.get(key);
    if (!value) continue;
    for (const candidate of expandValues(key, value)) targets.push({ key, candidate });
  }

  const files = [];
  for await (const file of walk(CLIENT_DIR)) files.push(file);

  const leaks = [];
  let scannedBytes = 0;
  for (const file of files) {
    const info = await stat(file);
    if (!info.isFile()) continue;
    const content = await readFile(file, 'utf8').catch(() => '');
    scannedBytes += content.length;
    for (const target of targets) {
      if (content.includes(target.candidate)) {
        leaks.push({ key: target.key, file });
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    scope: CLIENT_DIR,
    filesScanned: files.length,
    bytesScanned: scannedBytes,
    secretsChecked: [...new Set(targets.map((t) => t.key))],
    minimumSecretLength: MIN_LENGTH,
    leaks: leaks.map((leak) => ({ key: leak.key, file: leak.file })),
    result: leaks.length === 0 ? 'PASS' : 'FAIL',
  };

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Client secret scan: ${report.result}`);
    console.log(`  files: ${report.filesScanned}, bytes: ${report.bytesScanned}`);
    console.log(`  secrets checked: ${report.secretsChecked.length}`);
    for (const leak of report.leaks) console.log(`  LEAK ${leak.key} in ${leak.file}`);
  }

  try {
    await mkdir(join(REPORT_PATH, '..'), { recursive: true });
    await writeFile(REPORT_PATH, JSON.stringify(report, null, 2));
  } catch {
    // report is best-effort
  }

  process.exit(leaks.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
