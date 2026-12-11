import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, isNotNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { patientDocuments } from '@/db/schema';
import { getObjectFrom, iterateObjects, type R2Config } from '@/lib/storage/r2';
import { readDocumentR2Config } from './config';
import { decryptFile, encryptFile, sha256File } from './crypto';
import type { BackupJob } from './jobs';
import type { DocumentInventoryEntry } from './manifest';
import { downloadBackupObjectToFile, opaqueDocumentObjectKey, uploadFileToBackup } from './storage';

const SKIPPED_PREFIXES = ['_system-checks/', 'backups/'];

export type DocumentBackupResult = {
  inventory: DocumentInventoryEntry[];
  objectCount: number;
  totalBytes: number;
  encryptedBytes: number;
};

/**
 * Copy every document object into the backup bucket, encrypted individually.
 * Object keys are opaque SHA-256 identifiers so patient identifiers never leak
 * into backup object names. The mapping lives only in the encrypted manifest.
 */
export async function backupDocumentObjects(params: {
  job: BackupJob;
  documentPrefix: string;
  onProgress?: (processed: number, totalBytes: number) => Promise<void> | void;
  onObjectUploaded?: (entry: DocumentInventoryEntry) => Promise<void> | void;
  shouldCancel?: () => Promise<boolean>;
  concurrency?: number;
}): Promise<DocumentBackupResult> {
  const source: R2Config | null = readDocumentR2Config();
  if (!source) {
    throw new Error('Penyimpanan dokumen belum dikonfigurasi; backup dokumen tidak dapat dijalankan.');
  }
  const sourceConfig = source;

  const objects: { key: string; size: number; etag: string | null; contentType: string | null }[] = [];
  for await (const object of iterateObjects(sourceConfig)) {
    if (SKIPPED_PREFIXES.some((prefix) => object.key.startsWith(prefix))) continue;
    objects.push({ key: object.key, size: object.size, etag: object.etag, contentType: null });
  }
  objects.sort((a, b) => a.key.localeCompare(b.key));

  const directory = await mkdtemp(join(tmpdir(), 'hafta-doc-backup-'));
  const inventory: DocumentInventoryEntry[] = [];
  let totalBytes = 0;
  let encryptedBytes = 0;
  let processed = 0;

  try {
    const concurrency = Math.max(1, Math.min(4, params.concurrency ?? 2));
    let cursor = 0;

    async function worker() {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= objects.length) return;
        if (params.shouldCancel && (await params.shouldCancel())) {
          throw new Error('Job dibatalkan saat menyalin dokumen.');
        }

        const object = objects[index];
        const plainPath = join(directory, `${index}.plain`);
        const encPath = join(directory, `${index}.enc`);

        const response = await getObjectFrom(sourceConfig, object.key);
        if (!response.body) throw new Error('Objek dokumen tidak dapat dibaca.');
        await pipeline(
          Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
          createWriteStream(plainPath, { mode: 0o600 }),
        );
        const plainStat = await stat(plainPath);
        const { sha256 } = await sha256File(plainPath);
        const encrypted = await encryptFile(plainPath, encPath);
        const backupKey = opaqueDocumentObjectKey(params.documentPrefix, object.key);
        await uploadFileToBackup({
          key: backupKey,
          filePath: encPath,
          contentType: 'application/octet-stream',
          metadata: {
            'backup-id': params.job.reference,
            artifact: 'document',
            'format-version': '1.0',
            'key-id': encrypted.keyId,
          },
        });

        const encStat = await stat(encPath);
        encryptedBytes += encStat.size;
        totalBytes += plainStat.size;
        processed += 1;
        inventory.push({
          sourceKey: object.key,
          backupKey,
          sizeBytes: plainStat.size,
          sha256,
          contentType: response.headers.get('content-type') ?? object.contentType,
          sourceEtag: object.etag,
        });
        await params.onObjectUploaded?.(inventory[inventory.length - 1]);
        await params.onProgress?.(processed, totalBytes);
        await rm(plainPath, { force: true });
        await rm(encPath, { force: true });
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, objects.length)) }, worker));
    inventory.sort((a, b) => a.sourceKey.localeCompare(b.sourceKey));
    return { inventory, objectCount: inventory.length, totalBytes, encryptedBytes };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export type DocumentConsistencyResult = {
  databaseDocuments: number;
  missingFromBackup: string[];
  orphanedInBackup: number;
  consistent: boolean;
};

/**
 * Verify that every active document referenced by the database exists in the
 * backup inventory. Only counts/keys are returned; no clinical content.
 */
export async function checkDocumentReferences(inventory: DocumentInventoryEntry[]): Promise<DocumentConsistencyResult> {
  const db = getDb();
  const rows = await db
    .select({ storageKey: patientDocuments.storageKey })
    .from(patientDocuments)
    .where(and(eq(patientDocuments.status, 'ACTIVE'), isNotNull(patientDocuments.storageKey)));

  const available = new Set(inventory.map((entry) => entry.sourceKey));
  const missing = rows.map((row) => row.storageKey).filter((key) => !available.has(key));
  return {
    databaseDocuments: rows.length,
    missingFromBackup: missing.slice(0, 100),
    orphanedInBackup: Math.max(0, inventory.length - rows.length),
    consistent: missing.length === 0,
  };
}

/**
 * Verify encrypted document objects by downloading and decrypting each object
 * and comparing the SHA-256 of the plaintext. This is intentionally strict:
 * object size/ETag alone is not proof of integrity.
 */
export async function verifyDocumentObjects(params: {
  inventory: DocumentInventoryEntry[];
  onProgress?: (checked: number, total: number) => Promise<void> | void;
}): Promise<{ checked: number; failed: { sourceKey: string; reason: string }[] }> {
  const directory = await mkdtemp(join(tmpdir(), 'hafta-doc-verify-'));
  const failed: { sourceKey: string; reason: string }[] = [];
  let checked = 0;
  try {
    for (const entry of params.inventory) {
      const encPath = join(directory, `${checked}.enc`);
      const plainPath = join(directory, `${checked}.plain`);
      try {
        await downloadBackupObjectToFile({ key: entry.backupKey, filePath: encPath });
        await decryptFile(encPath, plainPath);
        const { sha256, bytes } = await sha256File(plainPath);
        if (sha256 !== entry.sha256 || bytes !== entry.sizeBytes) {
          failed.push({ sourceKey: entry.sourceKey, reason: 'Checksum atau ukuran tidak cocok.' });
        }
      } catch {
        failed.push({ sourceKey: entry.sourceKey, reason: 'Objek tidak dapat didekripsi/dibaca.' });
      } finally {
        checked += 1;
        await rm(encPath, { force: true });
        await rm(plainPath, { force: true });
        await params.onProgress?.(checked, params.inventory.length);
      }
    }
    return { checked, failed };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
