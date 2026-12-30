import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { deleteObjectFrom, getObjectFrom, putFileTo, putObjectTo, type R2Config } from '@/lib/storage/r2';
import { requireBackupR2Config } from './config';
import { BACKUP_ENVELOPE_PREFIX_BYTES, decryptBuffer, encryptBuffer, readBackupEnvelopeKeyId, sha256Buffer } from './crypto';
import type { BackupJob } from './jobs';
import type { BackupManifest } from './manifest';
import { verifyManifestSignature } from './manifest';

function datePrefix(date: Date) {
  return `${date.getUTCFullYear()}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
}

export function buildBackupObjectKeys(job: Pick<BackupJob, 'id' | 'reference' | 'type'> & Partial<Pick<BackupJob, 'attempt'>>, date = new Date()) {
  const prefix = datePrefix(date);
  const reference = job.reference;
  const base = job.type === 'DATABASE' ? 'database' : job.type === 'DOCUMENTS' ? 'documents' : 'full-system';
  const attempt = Math.max(1, job.attempt ?? 1);
  const attemptSuffix = attempt > 1 ? `.attempt-${attempt}` : '';
  const documentAttemptPath = attempt > 1 ? `/attempt-${attempt}` : '';
  return {
    archiveObjectKey: job.type === 'DOCUMENTS' ? null : `${base}/${prefix}/backup-${reference}${attemptSuffix}.dump.enc`,
    manifestObjectKey: `manifests/${prefix}/manifest-${reference}${attemptSuffix}.json.enc`,
    documentPrefix:
      job.type === 'DOCUMENTS' || job.type === 'FULL_SYSTEM' ? `${base}/${prefix}/${reference}${documentAttemptPath}/objects` : null,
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

export async function downloadBackupObjectToBuffer(key: string, maxBytes = 32 * 1024 * 1024, signal?: AbortSignal) {
  const config = requireBackupR2Config();
  const response = await getObjectFrom(config, key, signal);
  const chunks: Buffer[] = [];
  let bytes = 0;
  const reader = response.body!.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, bytes);
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error('Manifest backup melebihi batas ukuran.');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Inspect the legacy envelope header when a signed inventory has no per-object key. */
export async function readStoredBackupKeyId(key: string, signal: AbortSignal) {
  const limit = BACKUP_ENVELOPE_PREFIX_BYTES;
  const response = await getObjectFrom(requireBackupR2Config(), key, signal, limit);
  if (!response.body) throw new Error('Header artefak backup tidak dapat diambil.');
  const reader = response.body.getReader();
  const prefix = Buffer.alloc(limit);
  let length = 0;
  try {
    while (length < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, limit - length);
      prefix.set(chunk, length);
      length += chunk.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return readBackupEnvelopeKeyId(prefix.subarray(0, length));
}

export async function downloadBackupObjectToFile(params: { key: string; filePath: string; maxBytes?: number }) {
  const config = requireBackupR2Config();
  const response = await getObjectFrom(config, params.key);
  if (!response.body) throw new Error('Objek backup tidak dapat diambil.');
  let bytes = 0;
  await pipeline(
    Readable.fromWeb(response.body as import('node:stream/web').ReadableStream),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        bytes += chunk.length;
        if (params.maxBytes !== undefined && bytes > params.maxBytes) {
          throw new Error('Ukuran artefak melebihi batas yang tercatat pada manifest.');
        }
        yield chunk;
      }
    },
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

export async function loadManifest(job: BackupJob, pinChecksum = false, signal?: AbortSignal): Promise<{
  manifest: BackupManifest;
  signatureValid: boolean;
  reason: string | null;
}> {
  if (!job.manifestObjectKey) throw new Error('Manifest backup tidak tercatat pada job.');
  const encrypted = await downloadBackupObjectToBuffer(job.manifestObjectKey, undefined, signal);
  const plaintext = decryptBuffer(encrypted);
  if (pinChecksum && job.manifestChecksumSha256 && sha256Buffer(plaintext) !== job.manifestChecksumSha256) {
    throw new Error('Checksum manifest tidak cocok dengan catatan backup.');
  }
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

/** Reserve the artifact against recovery before deleting any object from R2. */
export async function removeUnreferencedBackup(input: {
  job: BackupJob;
  actorId: string | null;
  minimumVerifiedCopies: number;
  reason: string;
}) {
  const { job, actorId, minimumVerifiedCopies, reason } = input;
  const operationId = randomUUID();
  const previous = (job.metadata as { artifactDeletion?: { keys?: string[] } } | null)?.artifactDeletion;
  let documentKeys: string[] = previous?.keys ?? [];
  if (!previous && job.type !== 'DATABASE' && job.manifestObjectKey) {
    const { manifest, signatureValid } = await loadManifest(job, true);
    if (!signatureValid || manifest.jobId !== job.id || manifest.backupId !== job.reference) {
      throw new Error('Manifest backup tidak sah untuk penghapusan artefak.');
    }
    const prefix = manifest.documents.prefix;
    if (manifest.documents.inventory.length > 0 && (!prefix || prefix.split('/')[4] !== job.reference ||
        manifest.documents.inventory.some((entry) => entry.backupKey !== opaqueDocumentObjectKey(prefix, entry.sourceKey)))) {
      throw new Error('Inventaris penghapusan tidak sesuai dengan backup.');
    }
    documentKeys = manifest.documents.inventory.map((entry) => entry.backupKey);
  }
  const db = getDb();
  const [, , updated] = await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`backup-retention:${job.type}`}, 0))`),
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`backup-artifacts:${job.id}`}, 0))`),
    db.execute(sql`
      update backup_jobs b set metadata = coalesce(b.metadata, '{}'::jsonb) ||
        jsonb_build_object('artifactDeletion', jsonb_build_object(
          'id', ${operationId}::text, 'keys', ${JSON.stringify(documentKeys)}::jsonb,
          'leaseUntil', extract(epoch from now() + interval '2 hours')
        )), updated_at = now()
      where b.id = ${job.id}::uuid and b.operation = 'BACKUP' and b.deleted_at is null
        and b.status in ('COMPLETED', 'FAILED', 'CANCELLED')
        and coalesce(b.metadata->>'legalHold', '') <> 'true'
        and coalesce((b.metadata->'artifactDeletion'->>'leaseUntil')::numeric, 0) < extract(epoch from now())
        and not exists (select 1 from backup_restores
          where status in ('REQUESTED', 'APPROVED', 'RUNNING')
            and (backup_job_id = b.id or
              (b.trigger = 'RECOVERY_SAFETY' and b.metadata->>'emergencyRestoreId' = backup_restores.id::text)))
        and (coalesce(b.metadata, '{}'::jsonb) ? 'artifactDeletion' or (
          select count(*) from backup_jobs other where other.id <> b.id and other.type = b.type
            and other.operation = 'BACKUP' and other.status = 'COMPLETED' and other.verification_status = 'VERIFIED'
            and other.deleted_at is null and not (coalesce(other.metadata, '{}'::jsonb) ? 'artifactDeletion')
        ) >= ${minimumVerifiedCopies})
      returning id
    `),
  ]);
  if (updated.rows.length === 0) {
    throw new Error('Artefak dilindungi retensi, sedang dipakai untuk pemulihan, atau sedang dihapus.');
  }
  try {
    const keys = [...new Set([...documentKeys, ...(job.archiveObjectKey ? [job.archiveObjectKey] : [])])];
    // Keep the manifest available until all data objects have been removed.
    const results = await deleteBackupObjects({ ...job, manifestObjectKey: null }, keys);
    if (results.some(({ ok }) => !ok)) throw new Error('Sebagian objek backup gagal dihapus. Coba ulangi.');
    if (job.manifestObjectKey) await deleteObjectFrom(requireBackupR2Config(), job.manifestObjectKey);
    const objectCount = keys.length + Number(Boolean(job.manifestObjectKey));
    const result = await db.execute(sql`
      with removed as (
        update backup_jobs set deleted_at = now(), deleted_by = ${actorId}::uuid, updated_at = now(),
          metadata = (metadata - 'artifactDeletion') ||
            jsonb_build_object('retention', jsonb_build_object('reason', ${reason}::text))
        where id = ${job.id}::uuid and metadata->'artifactDeletion'->>'id' = ${operationId}
        returning id, reference, type
      ), audited as (
        insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
        select ${actorId}::uuid, 'backup.deleted', 'backup', id::text,
          jsonb_build_object('reference', reference, 'type', type, 'reason', ${reason}::text, 'objectCount', ${objectCount}::int)
        from removed
      )
      select id from removed
    `);
    if (result.rows.length !== 1) throw new Error('Penyelesaian penghapusan artefak belum tercatat.');
  } catch (error) {
    await db.execute(sql`
      update backup_jobs set metadata = jsonb_set(metadata, '{artifactDeletion,leaseUntil}', '0'::jsonb), updated_at = now()
      where id = ${job.id}::uuid and metadata->'artifactDeletion'->>'id' = ${operationId}
    `);
    throw error;
  }
}
