/**
 * Verifikasi seluruh referensi `patient_documents.storage_key` terhadap bucket
 * target (read-only). Tidak pernah mengubah database atau objek.
 *
 *   pnpm r2:verify-references -- --confirm
 *
 * Output hanya agregat + ID dokumen yang gagal; storage key dan data pasien
 * tidak dicetak ke konsol.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { asc } from 'drizzle-orm';
import { getDb } from '../../db';
import { patientDocuments } from '../../db/schema';
import { getObjectFrom, headObjectFrom, readR2ConfigFromEnv } from '../../lib/storage/r2';
import { mapLimit, sanitizeError, sha256Hex } from '../../lib/storage/r2-migration';

type Failure = {
  documentId: string;
  patientId: string;
  reason: 'missing' | 'size-mismatch' | 'checksum-mismatch' | 'invalid-key' | 'read-error';
};

function readArg(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) {
    return process.argv[index + 1];
  }
  return undefined;
}

function validObjectKey(key: string) {
  return (
    key.length > 0 &&
    !key.startsWith('/') &&
    !key.includes('..') &&
    !key.includes('\\') &&
    key.startsWith('patients/')
  );
}

async function main() {
  if (!process.argv.includes('--confirm')) {
    console.error('Perintah ini membaca metadata production. Jalankan dengan --confirm.');
    process.exitCode = 2;
    return;
  }

  const config = (() => {
    try {
      return readR2ConfigFromEnv();
    } catch {
      return null;
    }
  })();
  if (!config) {
    console.error('BLOCKED: konfigurasi R2 target belum lengkap.');
    process.exitCode = 2;
    return;
  }

  const db = getDb();
  const rows = await db
    .select({
      id: patientDocuments.id,
      patientId: patientDocuments.patientId,
      storageKey: patientDocuments.storageKey,
      sizeBytes: patientDocuments.sizeBytes,
      checksum: patientDocuments.checksum,
      status: patientDocuments.status,
    })
    .from(patientDocuments)
    .orderBy(asc(patientDocuments.createdAt));

  const failures: Failure[] = [];
  let checked = 0;
  let withChecksum = 0;

  await mapLimit(rows, 4, async (row) => {
    checked += 1;
    if (!validObjectKey(row.storageKey)) {
      failures.push({ documentId: row.id, patientId: row.patientId, reason: 'invalid-key' });
      return;
    }

    try {
      const head = await headObjectFrom(config, row.storageKey);
      if (!head) {
        failures.push({ documentId: row.id, patientId: row.patientId, reason: 'missing' });
        return;
      }
      const response = await getObjectFrom(config, row.storageKey);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength !== row.sizeBytes || (head.size !== null && head.size !== bytes.byteLength)) {
        failures.push({ documentId: row.id, patientId: row.patientId, reason: 'size-mismatch' });
        return;
      }
      if (row.checksum) {
        withChecksum += 1;
        const hash = sha256Hex(bytes);
        if (hash !== row.checksum) {
          failures.push({
            documentId: row.id,
            patientId: row.patientId,
            reason: 'checksum-mismatch',
          });
        }
      }
    } catch (error) {
      failures.push({
        documentId: row.id,
        patientId: row.patientId,
        reason: 'read-error',
      });
      console.error('Read error:', sanitizeError(error, config));
    }
  });

  const active = rows.filter((row) => row.status === 'ACTIVE').length;
  const archived = rows.length - active;
  const report = {
    checkedAt: new Date().toISOString(),
    bucket: config.bucket,
    totalReferences: rows.length,
    active,
    archived,
    checked,
    withChecksum,
    withoutChecksum: rows.length - withChecksum,
    failures,
  };

  const path = resolve(
    readArg('json') ?? 'artifacts/r2-migration/document-reference-verification.json',
  );
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    `Referensi diperiksa=${checked} aktif=${active} arsip=${archived} checksum=${withChecksum} gagal=${failures.length}`,
  );
  if (failures.length > 0) {
    const byReason = failures.reduce<Record<string, number>>((accumulator, failure) => {
      accumulator[failure.reason] = (accumulator[failure.reason] ?? 0) + 1;
      return accumulator;
    }, {});
    console.log('Kegagalan:', byReason);
    console.log(`Detail (ID dokumen): ${path}`);
    process.exitCode = 1;
  } else {
    console.log('Semua referensi dokumen cocok dengan bucket target.');
  }
}

main().catch((error) => {
  console.error('Verifikasi referensi gagal:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
