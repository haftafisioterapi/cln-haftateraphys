import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { and, eq, isNotNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { patientDocuments } from '@/db/schema';
import { getObjectFrom, headObjectFrom, iterateObjects, putFileTo, type R2Config } from '@/lib/storage/r2';
import { isAllowedDocumentMime } from '@/lib/documents';
import { readDocumentR2Config, requireTestRestoreR2Config } from './config';
import type { OfflineR2Target } from './offline-policy';
import { decryptFile, encryptFile, inspectEncryptedFile, sha256File } from './crypto';
import type { BackupJob } from './jobs';
import { buildDocumentInventoryChecksum, type BackupManifest, type DocumentInventoryEntry } from './manifest';
import { downloadBackupObjectToFile, opaqueDocumentObjectKey, uploadFileToBackup } from './storage';

const SKIPPED_PREFIXES = ['_system-checks/', 'backups/'];

export type DocumentBackupResult = {
  inventory: DocumentInventoryEntry[];
  objectCount: number;
  totalBytes: number;
  encryptedBytes: number;
};

function validatedDocumentContentType(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'application/octet-stream') return null;
  if (normalized.length > 128 || /[\u0000-\u0020\u007f;]/.test(normalized) || !isAllowedDocumentMime(normalized)) {
    throw new Error('Metadata Content-Type dokumen tidak valid atau tidak diizinkan.');
  }
  return normalized;
}

async function resolveRestoredContentType(
  entry: DocumentInventoryEntry,
  resolveFromDatabase?: (sourceKey: string) => Promise<string | null>,
) {
  const manifestType = validatedDocumentContentType(entry.contentType);
  const databaseValue = resolveFromDatabase ? await resolveFromDatabase(entry.sourceKey) : null;
  const databaseType = validatedDocumentContentType(databaseValue);
  if (manifestType && databaseType && manifestType !== databaseType) {
    throw new Error('Metadata Content-Type manifest berbeda dari snapshot database.');
  }
  if (manifestType) return { contentType: manifestType, source: 'MANIFEST' as const };
  if (databaseType) return { contentType: databaseType, source: 'DATABASE_SNAPSHOT' as const };
  return { contentType: 'application/octet-stream', source: 'SAFE_DEFAULT' as const };
}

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
        const responseEtag = response.headers.get('etag')?.replace(/^"|"$/g, '');
        if (object.etag && responseEtag !== object.etag.replace(/^"|"$/g, '')) {
          throw new Error('Objek sumber berubah setelah inventaris dokumen dibuat.');
        }
        await pipeline(
          Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
          createWriteStream(plainPath, { mode: 0o600 }),
        );
        const plainStat = await stat(plainPath);
        if (plainStat.size !== object.size) throw new Error('Ukuran dokumen sumber berubah setelah inventaris dibuat.');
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

        const encryptedInfo = await sha256File(encPath);
        encryptedBytes += encryptedInfo.bytes;
        totalBytes += plainStat.size;
        processed += 1;
        const entry: DocumentInventoryEntry = {
          sourceKey: object.key,
          backupKey,
          sizeBytes: plainStat.size,
          sha256,
          contentType: response.headers.get('content-type') ?? object.contentType,
          sourceEtag: object.etag,
          encryptedBytes: encryptedInfo.bytes,
          encryptedSha256: encryptedInfo.sha256,
          keyId: encrypted.keyId,
        };
        inventory.push(entry);
        await params.onObjectUploaded?.(entry);
        await params.onProgress?.(processed, totalBytes);
        await rm(plainPath, { force: true });
        await rm(encPath, { force: true });
      }
    }

    const results = await Promise.allSettled(Array.from({ length: Math.min(concurrency, Math.max(1, objects.length)) }, worker));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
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

export type DocumentRestoreDestinationMode = 'ISOLATED_PREFIX' | 'APPLICATION_READY';
export type RestoredApplicationDocumentReference = {
  storageKey: string;
  patientId: string;
  sizeBytes: number;
  contentType: string;
};

/**
 * Resolve the single destination key contract used by every restore path.
 * Drill objects stay namespaced; application-ready recovery uses the exact
 * canonical key persisted in patient_documents.storage_key.
 */
export function resolveDocumentRestoreDestinationKey(
  sourceKey: string,
  mode: DocumentRestoreDestinationMode,
  restoreId: string,
) {
  const parts = sourceKey.split('/');
  if (!sourceKey || sourceKey.startsWith('/') || parts.some((part) => !part || part === '.' || part === '..') ||
      sourceKey.includes('\\') || /[\x00-\x1f\x7f]/.test(sourceKey) || Buffer.byteLength(sourceKey) > 950 ||
      sourceKey.normalize('NFC') !== sourceKey ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(restoreId)) {
    throw new Error('Kunci dokumen kanonis tidak valid.');
  }
  if (mode === 'APPLICATION_READY') return sourceKey;
  if (mode !== 'ISOLATED_PREFIX') throw new Error('Mode tujuan pemulihan dokumen tidak valid.');
  return `drills/${restoreId}/${sourceKey}`;
}

/** Restore a signed inventory using the explicit isolated or app-ready key contract. */
export async function restoreDocumentObjects(params: {
  manifest: BackupManifest;
  target: OfflineR2Target;
  restoreId: string;
  directory: string;
  beforeWrite: () => Promise<void>;
  resolveActiveTarget?: () => OfflineR2Target;
  resolveContentType?: (sourceKey: string) => Promise<string | null>;
  destinationMode?: DocumentRestoreDestinationMode;
  /** Required proof that an application-ready target is independently allowlisted and empty. */
  authorizeApplicationReady?: (inventory: DocumentInventoryEntry[]) => Promise<boolean>;
  /** Required snapshot lookup for application-ready restore; prevents orphaned or misowned keys. */
  resolveDocumentOwner?: (sourceKey: string) => Promise<string | null>;
  onVerified?: (objectCount: number, totalBytes: number) => void;
}) {
  const { manifest, target, restoreId, directory } = params;
  const destinationMode = params.destinationMode ?? 'ISOLATED_PREFIX';
  const { inventory, inventoryChecksum, objectCount, totalBytes, prefix } = manifest.documents;
  const base = manifest.backupType === 'DOCUMENTS' ? 'documents' : 'full-system';
  if (!prefix || !new RegExp(`^${base}/[0-9]{4}/[0-9]{2}/[0-9]{2}/[A-Z0-9-]+(?:/attempt-(?:[2-9]|[1-9][0-9]+))?/objects$`).test(prefix) ||
      prefix.split('/')[4] !== manifest.backupId || !Array.isArray(inventory) ||
      inventory.length !== objectCount || buildDocumentInventoryChecksum(inventory) !== inventoryChecksum) {
    throw new Error('Inventaris dokumen pada manifest tidak valid.');
  }

  const sourceKeys = new Set<string>();
  let expectedBytes = 0;
  for (const entry of inventory) {
    try {
      resolveDocumentRestoreDestinationKey(entry.sourceKey, destinationMode, restoreId);
    } catch {
      throw new Error('Referensi artefak dokumen tidak valid.');
    }
    if (
        entry.backupKey !== opaqueDocumentObjectKey(prefix, entry.sourceKey) ||
        sourceKeys.has(entry.sourceKey) || !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0 ||
        !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error('Referensi artefak dokumen tidak valid.');
    }
    sourceKeys.add(entry.sourceKey);
    expectedBytes += entry.sizeBytes;
  }
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes !== totalBytes) {
    throw new Error('Jumlah byte dokumen tidak cocok dengan manifest.');
  }

  if (destinationMode === 'APPLICATION_READY') {
    if (!params.authorizeApplicationReady || !(await params.authorizeApplicationReady(inventory)) || !params.resolveDocumentOwner) {
      throw new Error('Tujuan application-ready tidak memiliki otorisasi target kosong dan referensi snapshot.');
    }
    const owners = await Promise.all(inventory.map((entry) => params.resolveDocumentOwner!(entry.sourceKey)));
    const ownershipMismatch = inventory.some((entry, index) => entry.sourceKey.startsWith('patients/') &&
      entry.sourceKey.split('/')[1] !== owners[index]);
    if (owners.some((owner) => !owner) || ownershipMismatch ||
        new Set(inventory.map((entry) => entry.sourceKey)).size !== inventory.length) {
      throw new Error('Inventaris application-ready memiliki referensi database yang hilang atau duplikat.');
    }
  }

  // Resolve and validate all content types before the first destination write.
  const contentTypes = new Map<string, Awaited<ReturnType<typeof resolveRestoredContentType>>>();
  for (const entry of inventory) {
    contentTypes.set(entry.sourceKey, await resolveRestoredContentType(entry, params.resolveContentType));
  }

  const restoredPrefix = destinationMode === 'ISOLATED_PREFIX' ? `drills/${restoreId}/` : '';
  const activeTarget = (params.resolveActiveTarget ?? requireTestRestoreR2Config)();
  if (activeTarget.identity !== target.identity) throw new Error('Target pemulihan dokumen telah berubah.');
  const encryptedPath = join(directory, 'document.enc');
  const plaintextPath = join(directory, 'document.plain');
  const destinationKeys = inventory.map((entry) => resolveDocumentRestoreDestinationKey(entry.sourceKey, destinationMode, restoreId));
  if (new Set(destinationKeys).size !== destinationKeys.length) throw new Error('Kunci tujuan dokumen duplikat.');
  // Refuse collisions before any write. Application-ready also requires an empty
  // bucket; this per-key check closes the gap between bucket inventory and PUT.
  for (const key of destinationKeys) {
    if (await headObjectFrom(activeTarget.config, key)) throw new Error('Kunci tujuan dokumen sudah digunakan.');
  }
  let restoredBytes = 0;
  let restoredObjects = 0;

  for (const entry of inventory) {
    try {
      const maxBytes = entry.sizeBytes + 8192;
      if (entry.encryptedBytes !== undefined &&
          (!Number.isSafeInteger(entry.encryptedBytes) || entry.encryptedBytes < entry.sizeBytes || entry.encryptedBytes > maxBytes)) {
        throw new Error('Panjang artefak dokumen tidak valid.');
      }
      const downloadedBytes = await downloadBackupObjectToFile({ key: entry.backupKey, filePath: encryptedPath, maxBytes });
      if (downloadedBytes > maxBytes || (entry.encryptedBytes !== undefined && entry.encryptedBytes !== downloadedBytes)) {
        throw new Error('Panjang artefak dokumen tidak cocok.');
      }
      const envelope = await inspectEncryptedFile(encryptedPath);
      if (entry.keyId && envelope.keyId !== entry.keyId) throw new Error('ID kunci dokumen tidak cocok.');
      if (entry.encryptedSha256 && (await sha256File(encryptedPath)).sha256 !== entry.encryptedSha256) {
        throw new Error('Checksum artefak terenkripsi tidak cocok.');
      }
      await decryptFile(encryptedPath, plaintextPath);
      const plaintext = await sha256File(plaintextPath);
      if (plaintext.sha256 !== entry.sha256 || plaintext.bytes !== entry.sizeBytes) {
        throw new Error('Checksum atau ukuran dokumen asli tidak cocok.');
      }

      const key = resolveDocumentRestoreDestinationKey(entry.sourceKey, destinationMode, restoreId);
      await params.beforeWrite();
      const resolvedType = contentTypes.get(entry.sourceKey)!;
      const contentType = resolvedType.contentType;
      await putFileTo(activeTarget.config, { key, filePath: plaintextPath, contentType });
      const response = await getObjectFrom(activeTarget.config, key);
      const readBackContentType = validatedDocumentContentType(response.headers.get('content-type'));
      const reader = response.body!.getReader();
      const hash = createHash('sha256');
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > entry.sizeBytes) throw new Error('Ukuran dokumen hasil pemulihan tidak cocok.');
          hash.update(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      if (bytes !== entry.sizeBytes || hash.digest('hex') !== entry.sha256) {
        throw new Error('Checksum dokumen hasil pemulihan tidak cocok.');
      }
      if (readBackContentType !== validatedDocumentContentType(contentType)) {
        throw new Error('Metadata Content-Type objek hasil pemulihan tidak cocok.');
      }
      restoredBytes += bytes;
      restoredObjects += 1;
      params.onVerified?.(restoredObjects, restoredBytes);
    } finally {
      await rm(encryptedPath, { force: true });
      await rm(plaintextPath, { force: true });
    }
  }
  const metadataSources = [...contentTypes.values()].reduce((counts, value) => {
    counts[value.source] += 1;
    return counts;
  }, { MANIFEST: 0, DATABASE_SNAPSHOT: 0, SAFE_DEFAULT: 0 });
  return {
    objectCount: restoredObjects,
    totalBytes: restoredBytes,
    checksumVerified: true,
    bytesVerified: true,
    objectMetadataVerified: true,
    originalMimeFidelity: metadataSources.SAFE_DEFAULT === 0,
    metadataFidelity: metadataSources.SAFE_DEFAULT === 0 ? 'VERIFIED' as const : 'PARTIAL' as const,
    metadataSources,
    complete: true,
    prefix: restoredPrefix,
    destinationMode,
    destinationCount: destinationKeys.length,
    applicationStorageResolution: destinationMode === 'APPLICATION_READY' ? 'PENDING_REFERENCE_VALIDATION' as const : 'NOT_ASSESSED' as const,
  };
}

/**
 * Application-aware proof: database references must map to exact canonical
 * keys, and those keys must be readable through the same R2 GET primitive as
 * the normal application storage resolver.
 */
export async function verifyApplicationReadyDocumentObjects(params: {
  target: OfflineR2Target;
  inventory: DocumentInventoryEntry[];
  databaseReferences: RestoredApplicationDocumentReference[];
}) {
  const inventoryByKey = new Map(params.inventory.map((entry) => [entry.sourceKey, entry]));
  const referenceKeys = params.databaseReferences.map((reference) => reference.storageKey);
  const duplicateReferenceKeys = referenceKeys.length !== new Set(referenceKeys).size;
  const missingReferences = params.databaseReferences.filter((reference) => !inventoryByKey.has(reference.storageKey));
  const orphanObjects = params.inventory.filter((entry) => !referenceKeys.includes(entry.sourceKey));
  if (duplicateReferenceKeys || missingReferences.length || orphanObjects.length ||
      params.databaseReferences.length !== params.inventory.length) {
    return { checked: 0, missingReferences: missingReferences.length, orphanObjects: orphanObjects.length, failed: 1 };
  }

  let checked = 0;
  let failed = 0;
  for (const reference of params.databaseReferences) {
    const entry = inventoryByKey.get(reference.storageKey)!;
    if (resolveDocumentRestoreDestinationKey(entry.sourceKey, 'APPLICATION_READY', '00000000-0000-4000-8000-000000000000') !== reference.storageKey ||
        reference.sizeBytes !== entry.sizeBytes ||
        (reference.storageKey.startsWith('patients/') && reference.storageKey.split('/')[1] !== reference.patientId)) {
      failed += 1;
      continue;
    }
    try {
      const response = await getObjectFrom(params.target.config, reference.storageKey);
      const contentType = validatedDocumentContentType(response.headers.get('content-type'));
      const expectedType = validatedDocumentContentType(reference.contentType);
      if (contentType !== expectedType) throw new Error('Content-Type tidak cocok.');
      if (!response.body) throw new Error('Objek tidak memiliki body.');
      const reader = response.body.getReader();
      const hash = createHash('sha256');
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > reference.sizeBytes) throw new Error('Ukuran melebihi metadata database.');
          hash.update(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      if (bytes !== reference.sizeBytes || bytes !== entry.sizeBytes || hash.digest('hex') !== entry.sha256) {
        throw new Error('Ukuran atau checksum tidak cocok.');
      }
      checked += 1;
    } catch {
      failed += 1;
    }
  }
  return { checked, missingReferences: 0, orphanObjects: 0, failed };
}
