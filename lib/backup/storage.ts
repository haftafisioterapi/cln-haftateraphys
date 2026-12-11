import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { deleteObjectFrom, getObjectFrom, putFileTo, putObjectTo, type R2Config } from '@/lib/storage/r2';
import { requireBackupR2Config } from './config';
import { decryptBuffer, encryptBuffer, sha256Buffer } from './crypto';
import type { BackupJob } from './jobs';
import type { BackupManifest } from './manifest';
import { verifyManifestSignature } from './manifest';

function datePrefix(date: Date) {
  return `${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
}

export function buildBackupObjectKeys(job: Pick<BackupJob, 'id' | 'reference' | 'type'>, date = new Date()) {
  const prefix = datePrefix(date);
  const reference = job.reference;
  const base = job.type === 'DATABASE' ? 'database' : job.type === 'DOCUMENTS' ? 'documents' : 'full-system';
  return {
    archiveObjectKey: job.type === 'DOCUMENTS' ? null : `${base}/${prefix}/backup-${reference}.dump.enc`,
    manifestObjectKey: `manifests/${prefix}/manifest-${reference}.json.enc`,
    documentPrefix:
      job.type === 'DOCUMENTS' || job.type === 'FULL_SYSTEM' ? `${base}/${prefix}/${reference}/objects` : null,
    recoveryCatalogKey: `recovery-catalog/${reference}.json.enc`,
  };
}

export function opaqueDocumentObjectKey(prefix: string, sourceKey: string) {
  return `${prefix}/${createHash('sha256').update(sourceKey).digest('hex')}.enc`;
}

export async function uploadBufferToBackup(params: {
  key: string;
  body: Buffer;
  contentType?: string;
  metadata?: Record<string, string>;
}) {
  const config = requireBackupR2Config();
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(params.metadata ?? {})) {
    headers[`x-amz-meta-${name.toLowerCase()}`] = value;
  }
  return putObjectTo(config, {
    key: params.key,
    body: params.body,
    contentType: params.contentType ?? 'application/octet-stream',
    headers,
  });
}

export async function uploadFileToBackup(params: {
  key: string;
  filePath: string;
  contentType?: string;
  metadata?: Record<string, string>;
}) {
  const config = requireBackupR2Config();
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(params.metadata ?? {})) {
    headers[`x-amz-meta-${name.toLowerCase()}`] = value;
  }
  return putFileTo(config, {
    key: params.key,
    filePath: params.filePath,
    contentType: params.contentType ?? 'application/octet-stream',
    headers,
  });
}

export async function downloadBackupObjectToBuffer(key: string) {
  const config = requireBackupR2Config();
  const response = await getObjectFrom(config, key);
  return Buffer.from(await response.arrayBuffer());
}

export async function downloadBackupObjectToFile(params: { key: string; filePath: string }) {
  const config = requireBackupR2Config();
  const response = await getObjectFrom(config, params.key);
  if (!response.body) throw new Error('Objek backup tidak dapat diambil.');
  await pipeline(
    Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
    createWriteStream(params.filePath, { mode: 0o600 }),
  );
  const { stat } = await import('node:fs/promises');
  return (await stat(params.filePath)).size;
}

export async function storeEncryptedManifest(job: BackupJob, manifest: BackupManifest) {
  const keys = buildBackupObjectKeys(job, job.createdAt);
  const plaintext = Buffer.from(JSON.stringify(manifest), 'utf8');
  const encrypted = encryptBuffer(plaintext);
  await uploadBufferToBackup({
    key: keys.manifestObjectKey,
    body: encrypted,
    contentType: 'application/octet-stream',
    metadata: {
      'backup-id': job.reference,
      artifact: 'manifest',
      'format-version': manifest.backupFormatVersion,
    },
  });
  return {
    key: keys.manifestObjectKey,
    checksumSha256: sha256Buffer(plaintext),
    encryptedChecksumSha256: sha256Buffer(encrypted),
  };
}

export async function loadManifest(job: BackupJob): Promise<{
  manifest: BackupManifest;
  signatureValid: boolean;
  reason: string | null;
}> {
  if (!job.manifestObjectKey) throw new Error('Manifest backup tidak tercatat pada job.');
  const encrypted = await downloadBackupObjectToBuffer(job.manifestObjectKey);
  const plaintext = decryptBuffer(encrypted);
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(plaintext.toString('utf8')) as BackupManifest;
  } catch {
    throw new Error('Manifest backup tidak dapat diparse.');
  }
  const verification = verifyManifestSignature(manifest);
  return { manifest, signatureValid: verification.valid, reason: verification.reason };
}

export type VerificationObjectCheck = {
  key: string;
  expectedBytes: number | null;
  actualBytes: number | null;
  ok: boolean;
  detail: string;
};

export async function deleteBackupObjects(job: BackupJob, extraKeys: string[] = []) {
  const config: R2Config = requireBackupR2Config();
  const keys = new Set<string>();
  if (job.archiveObjectKey) keys.add(job.archiveObjectKey);
  if (job.manifestObjectKey) keys.add(job.manifestObjectKey);
  for (const key of extraKeys) keys.add(key);

  const results: { key: string; ok: boolean }[] = [];
  for (const key of keys) {
    try {
      await deleteObjectFrom(config, key);
      results.push({ key, ok: true });
    } catch {
      results.push({ key, ok: false });
    }
  }
  return results;
}
