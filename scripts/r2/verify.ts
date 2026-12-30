/**
 * Verifikasi koneksi dan operasi Cloudflare R2 dengan objek sintetis.
 *
 * Baca-only (default):
 *   pnpm r2:verify
 *
 * Uji tulis sintetis (PUT/HEAD/GET/DELETE + probe public + presigned):
 *   pnpm r2:verify -- --write
 *
 * Tidak pernah menyentuh objek pasien. Hanya membuat/menghapus key di bawah
 * `_system-checks/`. Credential tidak pernah dicetak.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  buildObjectUrl,
  createR2Client,
  deleteObjectFrom,
  getObjectFrom,
  headObjectFrom,
  listObjectsFrom,
  putObjectTo,
  readR2ConfigFromEnv,
  type R2Config,
} from '../../lib/storage/r2';
import { sanitizeError, sha256Hex } from '../../lib/storage/r2-migration';

type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'N/A';

type Check = {
  id: string;
  name: string;
  status: Status;
  detail?: string;
};

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

const MINIMAL_PDF = Buffer.from(
  [
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj',
    'trailer<</Root 1 0 R>>',
    '%%EOF',
    '',
  ].join('\n'),
  'utf8',
);

function argValue(name: string, fallback?: string) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) {
    return process.argv[index + 1];
  }
  return fallback;
}

function hasFlag(name: string) {
  return process.argv.includes(`--${name}`);
}

function jsonPath() {
  return resolve(argValue('json', 'artifacts/r2-migration/live-verification.json')!);
}

async function writeResults(checks: Check[], meta: Record<string, unknown>) {
  const path = jsonPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    `${JSON.stringify({ checkedAt: new Date().toISOString(), ...meta, checks }, null, 2)}\n`,
    'utf8',
  );
  return path;
}

async function probePublicAccess(config: R2Config, key: string) {
  // Tanpa signature: bucket privat harus menolak. 200 berarti objek publik.
  const response = await fetch(buildObjectUrl(config, key), { method: 'GET' });
  return response.status;
}

async function runObjectChecks(params: {
  config: R2Config;
  runId: string;
  name: string;
  contentType: string;
  body: Buffer;
  checks: Check[];
  withPresign: boolean;
  createdKeys: string[];
}) {
  const { config, runId, name, contentType, body, checks, withPresign, createdKeys } = params;
  const key = `_system-checks/${runId}/${name}`;
  createdKeys.push(key);
  const metadataValue = `r2-migration-${runId}`;
  let uploaded = false;

  try {
    const put = await putObjectTo(config, {
      key,
      body,
      contentType,
      headers: { 'x-amz-meta-check': metadataValue },
    });
    uploaded = true;
    checks.push({
      id: `PUT-${name}`,
      name: `Upload objek sintetis ${contentType}`,
      status: put.ok ? 'PASS' : 'FAIL',
      detail: `HTTP ${put.status}`,
    });

    const head = await headObjectFrom(config, key);
    const downloaded = Buffer.from(await (await getObjectFrom(config, key)).arrayBuffer());
    const headOk =
      head !== null &&
      (head.size === null || head.size === body.byteLength) &&
      downloaded.byteLength === body.byteLength &&
      head.contentType === contentType &&
      head.headers.get('x-amz-meta-check') === metadataValue;
    checks.push({
      id: `HEAD-${name}`,
      name: `Verifikasi metadata ${name}`,
      status: headOk ? 'PASS' : 'FAIL',
      detail: head
        ? `size=${head.size} contentType=${head.contentType ?? '-'} metadata=${
            head.headers.get('x-amz-meta-check') === metadataValue ? 'ok' : 'mismatch'
          }`
        : 'objek tidak ditemukan',
    });

    const hashOk = sha256Hex(downloaded) === sha256Hex(body);
    checks.push({
      id: `GET-${name}`,
      name: `Download + integritas SHA-256 ${name}`,
      status: hashOk ? 'PASS' : 'FAIL',
      detail: hashOk ? `sha256=${sha256Hex(body).slice(0, 12)}…` : 'checksum mismatch',
    });

    const publicStatus = await probePublicAccess(config, key);
    checks.push({
      id: `PUBLIC-${name}`,
      name: `Probe akses publik tanpa signature (${name})`,
      // Objek privat tidak boleh mengembalikan 200/206 tanpa signature.
      status: publicStatus === 200 || publicStatus === 206 ? 'FAIL' : 'PASS',
      detail: `HTTP ${publicStatus}`,
    });

    if (withPresign) {
      const client = createR2Client(config);
      const url = new URL(buildObjectUrl(config, key));
      url.searchParams.set('X-Amz-Expires', '60');
      const signed = await client.sign(url.toString(), {
        method: 'GET',
        aws: { signQuery: true },
      });
      const validResponse = await fetch(signed);
      checks.push({
        id: `PRESIGN-${name}`,
        name: `Presigned URL valid 60 detik (${name})`,
        status: validResponse.status === 200 ? 'PASS' : 'FAIL',
        detail: `HTTP ${validResponse.status}`,
      });

      const expiredUrl = new URL(buildObjectUrl(config, key));
      expiredUrl.searchParams.set('X-Amz-Expires', '60');
      const expired = await client.sign(expiredUrl.toString(), {
        method: 'GET',
        aws: { signQuery: true, datetime: '20200101T000000Z' },
      });
      const expiredResponse = await fetch(expired);
      checks.push({
        id: `PRESIGN-EXPIRED-${name}`,
        name: `Presigned URL kedaluwarsa ditolak (${name})`,
        status: expiredResponse.status === 401 || expiredResponse.status === 403 ? 'PASS' : 'FAIL',
        detail: `HTTP ${expiredResponse.status}`,
      });
    }

    await deleteObjectFrom(config, key);
    const afterDelete = await headObjectFrom(config, key);
    checks.push({
      id: `DELETE-${name}`,
      name: `Delete objek sintetis ${name}`,
      status: afterDelete === null ? 'PASS' : 'FAIL',
      detail: afterDelete === null ? 'objek tidak ditemukan setelah delete' : 'objek masih ada',
    });
  } catch (error) {
    checks.push({
      id: `WRITE-${name}`,
      name: `Uji tulis sintetis ${name}`,
      status: 'FAIL',
      detail: sanitizeError(error, config),
    });
    if (uploaded) {
      try {
        await deleteObjectFrom(config, key);
      } catch {
        // Key synthetic tetap dicatat untuk cleanup manual.
      }
    }
  }
}

async function main() {
  const withWrite = hasFlag('write');
  const withPresign = hasFlag('presign');
  const checks: Check[] = [];
  let config: R2Config | null = null;

  try {
    config = readR2ConfigFromEnv();
  } catch (error) {
    checks.push({
      id: 'CONFIG',
      name: 'Konfigurasi R2 valid',
      status: 'FAIL',
      detail: error instanceof Error ? error.message : 'Konfigurasi tidak valid.',
    });
  }

  if (!config) {
    checks.push({
      id: 'CONFIG',
      name: 'Konfigurasi R2 tersedia',
      status: 'BLOCKED',
      detail:
        'R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET_NAME belum lengkap.',
    });
    const path = await writeResults(checks, { mode: withWrite ? 'write' : 'read-only' });
    console.log(`BLOCKED: konfigurasi R2 belum lengkap. Hasil: ${path}`);
    process.exitCode = 2;
    return;
  }

  checks.push({
    id: 'CONFIG',
    name: 'Konfigurasi R2 tersedia',
    status: 'PASS',
    detail: `bucket=${config.bucket} region=auto endpoint=${
      process.env.R2_ENDPOINT?.trim() ? 'explicit' : 'account-derived'
    }`,
  });

  const runId = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const createdKeys: string[] = [];

  try {
    const page = await listObjectsFrom(config, { maxKeys: 1 });
    checks.push({
      id: 'CONNECT',
      name: 'Koneksi + izin baca bucket (ListObjectsV2)',
      status: 'PASS',
      detail: `bucket=${config.bucket} objekTerbaca=${page.objects.length}`,
    });
  } catch (error) {
    checks.push({
      id: 'CONNECT',
      name: 'Koneksi + izin baca bucket (ListObjectsV2)',
      status: 'FAIL',
      detail: sanitizeError(error, config),
    });
  }

  if (withWrite) {
    await runObjectChecks({
      config,
      runId,
      name: 'synthetic-image.png',
      contentType: 'image/png',
      body: ONE_PIXEL_PNG,
      checks,
      withPresign,
      createdKeys,
    });
    await runObjectChecks({
      config,
      runId,
      name: 'synthetic-document.pdf',
      contentType: 'application/pdf',
      body: MINIMAL_PDF,
      checks,
      withPresign,
      createdKeys,
    });
  } else {
    checks.push({
      id: 'WRITE',
      name: 'Uji tulis sintetis',
      status: 'BLOCKED',
      detail: 'Jalankan ulang dengan --write setelah bucket production diapprove.',
    });
  }

  checks.push({
    id: 'CORS',
    name: 'CORS',
    status: 'N/A',
    detail: 'Tidak ada request browser langsung ke R2; semua akses lewat server (aws4fetch).',
  });
  if (!withPresign) {
    checks.push({
      id: 'PRESIGN',
      name: 'Presigned URL',
      status: 'N/A',
      detail: 'Aplikasi tidak memakai presigned URL; download melalui /api/documents/[id].',
    });
  }

  const path = await writeResults(checks, {
    mode: withWrite ? 'write' : 'read-only',
    bucket: config.bucket,
    runId,
    syntheticKeys: createdKeys,
  });

  for (const check of checks) {
    console.log(`${check.status.padEnd(7)} ${check.id.padEnd(20)} ${check.name}${
      check.detail ? ` — ${check.detail}` : ''
    }`);
  }
  const failed = checks.filter((check) => check.status === 'FAIL').length;
  console.log(`\nHasil: ${checks.length - failed}/${checks.length} tidak FAIL. JSON: ${path}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error('Verifikasi R2 gagal tanpa detail credential:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
