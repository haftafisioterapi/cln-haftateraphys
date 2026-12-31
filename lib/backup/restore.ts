import { join } from 'node:path';
import { statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { headObjectFrom } from '@/lib/storage/r2';
import { BACKUP_FORMAT_VERSION, getBackupEncryptionStatus, requireBackupR2Config } from './config';
import { BackupArtifactKeyMissingError, BackupKeyUnavailableError, decryptFile, inspectEncryptedFile, sha256File } from './crypto';
import type { BackupManifest } from './manifest';
import type { BackupJob } from './jobs';
import { RECOVERY_SOURCE_LABEL, type RecoverySourceCode } from './readiness';
import { downloadBackupObjectToFile, loadManifest, opaqueDocumentObjectKey, readStoredBackupKeyId } from './storage';
import { neon } from '@neondatabase/serverless';
import { assertIsolatedRestoreTarget, inspectSnapshotTables, listArchive, type RestoreTargetValidator } from './postgres';

const CRITICAL_TABLES = [
  'users',
  'patients',
  'appointments',
  'patient_documents',
  'therapy_progress_records',
  'audit_logs',
] as const;

export type RestoredDatabaseCheck = {
  tableCount: number;
  foreignKeyCount: number;
  sequenceCount: number;
  criticalTables: Record<string, boolean>;
  allCriticalTablesPresent: boolean;
  userCount: number | null;
};

/**
 * Read-only validation of an isolated restored database. Only aggregate counts
 * and existence checks are returned; no clinical rows are read into logs.
 */
export async function inspectRestoredDatabase(
  databaseUrl: string, validateTarget: RestoreTargetValidator = assertIsolatedRestoreTarget,
): Promise<RestoredDatabaseCheck> {
  validateTarget(databaseUrl);
  const sql = neon(databaseUrl);

  const [tables] = (await sql`
    SELECT count(*)::int AS count
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `) as { count: number }[];
  const [foreignKeys] = (await sql`
    SELECT count(*)::int AS count
    FROM pg_constraint
    WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND convalidated
  `) as { count: number }[];
  const [sequences] = (await sql`
    SELECT count(*)::int AS count
    FROM information_schema.sequences
    WHERE sequence_schema = 'public'
  `) as { count: number }[];
  const tableRows = (await sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `) as { table_name: string }[];
  const [users] = (await sql`SELECT count(*)::int AS count FROM users`) as { count: number }[];

  const present = new Set(tableRows.map((row) => row.table_name));
  const criticalTables = Object.fromEntries(CRITICAL_TABLES.map((table) => [table, present.has(table)]));

  return {
    tableCount: tables?.count ?? 0,
    foreignKeyCount: foreignKeys?.count ?? 0,
    sequenceCount: sequences?.count ?? 0,
    criticalTables,
    allCriticalTablesPresent: CRITICAL_TABLES.every((table) => present.has(table)),
    userCount: users?.count ?? null,
  };
}

export async function inspectRestoredDocumentReferences(
  databaseUrl: string, sourceKeys: ReadonlySet<string>, validateTarget: RestoreTargetValidator = assertIsolatedRestoreTarget,
) {
  validateTarget(databaseUrl);
  const sql = neon(databaseUrl);
  const rows = await sql`SELECT DISTINCT storage_key FROM public.patient_documents WHERE status = 'ACTIVE'`;
  const missingCount = rows.filter((row) => typeof row.storage_key !== 'string' || !sourceKeys.has(row.storage_key)).length;
  return { checkedCount: rows.length, missingCount };
}

/** Resolve an exact active snapshot key to its owning patient without exposing row data. */
export async function resolveRestoredDocumentOwner(
  databaseUrl: string,
  storageKey: string,
  validateTarget: RestoreTargetValidator = assertIsolatedRestoreTarget,
) {
  validateTarget(databaseUrl);
  const sql = neon(databaseUrl);
  const rows = await sql`
    SELECT patient_id FROM public.patient_documents
    WHERE storage_key = ${storageKey} AND status = 'ACTIVE'
    LIMIT 2
  ` as { patient_id: string }[];
  return rows.length === 1 ? rows[0].patient_id : null;
}

/** Minimum active document metadata needed to prove application-ready object mapping. */
export async function listRestoredApplicationDocumentReferences(
  databaseUrl: string,
  validateTarget: RestoreTargetValidator = assertIsolatedRestoreTarget,
) {
  validateTarget(databaseUrl);
  const sql = neon(databaseUrl);
  const rows = await sql`
    SELECT storage_key, patient_id, size_bytes, mime_type
    FROM public.patient_documents
    WHERE status = 'ACTIVE'
    ORDER BY storage_key
  ` as { storage_key: string; patient_id: string; size_bytes: number; mime_type: string }[];
  return rows.map((row) => ({
    storageKey: row.storage_key,
    patientId: row.patient_id,
    sizeBytes: Number(row.size_bytes),
    contentType: row.mime_type,
  }));
}

/** Read the restored snapshot MIME for legacy manifests that did not record it. */
export async function resolveRestoredDocumentMimeType(
  databaseUrl: string,
  storageKey: string,
  validateTarget: RestoreTargetValidator = assertIsolatedRestoreTarget,
) {
  validateTarget(databaseUrl);
  const sql = neon(databaseUrl);
  const rows = await sql`SELECT mime_type FROM public.patient_documents WHERE storage_key = ${storageKey} LIMIT 1`;
  const value = rows[0]?.mime_type;
  return typeof value === 'string' ? value : null;
}

export function getRecoverySourcePrerequisite(job: BackupJob): RecoverySourceCode {
  const deleting = job.metadata && typeof job.metadata === 'object' && 'artifactDeletion' in job.metadata;
  if (job.operation !== 'BACKUP' || job.status !== 'COMPLETED' ||
      job.verificationStatus !== 'VERIFIED' || job.deletedAt || deleting) return 'BACKUP_NOT_VERIFIED';
  if (!job.manifestObjectKey || (job.type !== 'DOCUMENTS' && !job.archiveObjectKey)) return 'ARTIFACT_MISSING';
  return 'AVAILABLE';
}

class RecoveryManifestError extends Error {
  constructor(readonly code: RecoverySourceCode) {
    super(RECOVERY_SOURCE_LABEL[code]);
  }
}

export async function loadRecoverySourceManifest(job: BackupJob, signal?: AbortSignal) {
  const prerequisite = getRecoverySourcePrerequisite(job);
  if (prerequisite !== 'AVAILABLE') throw new RecoveryManifestError(prerequisite);
  const loaded = await loadManifest(job, true, signal);
  const { manifest, signatureValid } = loaded;
  const encryption = getBackupEncryptionStatus();
  if (!signatureValid && manifest.signature?.keyId && encryption.code === 'AVAILABLE' &&
      !encryption.keyIds.includes(manifest.signature.keyId)) {
    throw new RecoveryManifestError('HISTORICAL_KEY_UNAVAILABLE');
  }
  const includesDatabase = job.type !== 'DOCUMENTS';
  const includesDocuments = job.type !== 'DATABASE';
  if (!signatureValid || manifest.backupFormatVersion !== BACKUP_FORMAT_VERSION ||
      manifest.jobId !== job.id || manifest.backupId !== job.reference ||
      manifest.operation !== 'BACKUP' || manifest.backupType !== job.type ||
      manifest.verificationStatus !== 'VERIFIED' || manifest.database?.included !== includesDatabase ||
      manifest.documents?.included !== includesDocuments ||
      (includesDatabase && manifest.archive?.objectKey !== job.archiveObjectKey)) {
    throw new RecoveryManifestError('MANIFEST_INVALID');
  }
  return manifest;
}

export type RecoverySourceEvidence = {
  code: RecoverySourceCode;
  keyIds: string[];
  recoveryPointAt: Date | null;
  hasSnapshotFingerprint: boolean | null;
};

/** Read metadata only. The worker still authenticates and verifies each payload before restore. */
export async function inspectRecoverySource(
  job: BackupJob,
  options: { storageAvailable?: boolean; signal?: AbortSignal } = {},
): Promise<RecoverySourceEvidence> {
  const evidence: RecoverySourceEvidence = {
    code: getRecoverySourcePrerequisite(job),
    keyIds: [],
    recoveryPointAt: job.recoveryPointAt,
    hasSnapshotFingerprint: null,
  };
  if (evidence.code !== 'AVAILABLE') return evidence;

  const encryption = getBackupEncryptionStatus();
  if (encryption.code !== 'AVAILABLE') return { ...evidence, code: encryption.code };
  if (options.storageAvailable === false) return { ...evidence, code: 'BACKUP_STORAGE_UNAVAILABLE' };

  try {
    requireBackupR2Config();
  } catch {
    return { ...evidence, code: 'BACKUP_STORAGE_UNAVAILABLE' };
  }

  const signal = options.signal ?? AbortSignal.timeout(6_000);
  try {
    const manifest = await loadRecoverySourceManifest(job, signal);
    const point = manifest.recoveryPointAt ? new Date(manifest.recoveryPointAt) : null;
    if (point && !Number.isNaN(point.getTime())) evidence.recoveryPointAt = point;
    evidence.hasSnapshotFingerprint = job.type === 'DOCUMENTS' ? null : Boolean(manifest.database.snapshot);
    const keys = new Set<string>();
    if (manifest.signature?.keyId) keys.add(manifest.signature.keyId);
    if (job.type !== 'DOCUMENTS') {
      if (!manifest.archive?.encryption?.keyId) return { ...evidence, code: 'ARTIFACT_KEY_MISSING' };
      keys.add(manifest.archive.encryption.keyId);
    }
    if (manifest.documents.included) {
      const { inventory, prefix } = manifest.documents;
      if (!Array.isArray(inventory) || inventory.length !== manifest.documents.objectCount) {
        return { ...evidence, code: 'MANIFEST_INVALID' };
      }
      for (const entry of inventory) {
        if (!prefix || entry.backupKey !== opaqueDocumentObjectKey(prefix, entry.sourceKey)) {
          return { ...evidence, code: 'MANIFEST_INVALID' };
        }
        if (entry.keyId) {
          keys.add(entry.keyId);
          continue;
        }
        // Older document manifests did not store per-object key IDs.
        const object = await headObjectFrom(requireBackupR2Config(), entry.backupKey, signal);
        if (!object) return { ...evidence, code: 'ARTIFACT_MISSING' };
        const keyId = object.headers.get('x-amz-meta-key-id')?.trim() ||
          await readStoredBackupKeyId(entry.backupKey, signal);
        keys.add(keyId);
      }
    }
    return {
      ...evidence,
      keyIds: [...keys],
      code: [...keys].every((id) => encryption.keyIds.includes(id)) ? 'AVAILABLE' : 'HISTORICAL_KEY_UNAVAILABLE',
    };
  } catch (error) {
    return {
      ...evidence,
      code: error instanceof BackupKeyUnavailableError ? 'HISTORICAL_KEY_UNAVAILABLE'
        : error instanceof BackupArtifactKeyMissingError ? 'ARTIFACT_KEY_MISSING'
        : error instanceof RecoveryManifestError ? error.code : 'MANIFEST_UNVERIFIED',
    };
  }
}

/** Shared by the isolated worker and the offline operator CLI. */
export async function prepareRecoveryArchive(archive: NonNullable<BackupManifest['archive']>, directory: string) {
  if (!Number.isSafeInteger(archive.encryptedBytes) || archive.encryptedBytes <= 0 ||
      !Number.isSafeInteger(archive.plaintextBytes) || archive.plaintextBytes <= 0) {
    throw new Error('Ukuran arsip database tidak valid.');
  }
  if (process.env.VERCEL) {
    const filesystem = await statfs(tmpdir());
    const availableBytes = Number(filesystem.bavail) * Number(filesystem.bsize);
    const requiredBytes = archive.encryptedBytes + archive.plaintextBytes + 32 * 1024 * 1024;
    const safeAvailableBytes = Math.min(availableBytes, 450 * 1024 * 1024);
    if (!Number.isSafeInteger(requiredBytes) || requiredBytes > safeAvailableBytes) {
      throw new Error('Arsip melebihi kapasitas sementara aman worker Vercel. Target pemulihan belum disentuh.');
    }
  }
  const encryptedPath = join(directory, 'restore.enc');
  const path = join(directory, 'restore.dump');
  await downloadBackupObjectToFile({ key: archive.objectKey, filePath: encryptedPath, maxBytes: archive.encryptedBytes });
  const encrypted = await sha256File(encryptedPath);
  const envelope = await inspectEncryptedFile(encryptedPath);
  if (encrypted.sha256 !== archive.encryptedSha256 || encrypted.bytes !== archive.encryptedBytes ||
      envelope.keyId !== archive.encryption.keyId || envelope.algorithm !== archive.encryption.algorithm) {
    throw new Error('Integritas arsip database terenkripsi tidak cocok.');
  }
  await decryptFile(encryptedPath, path);
  const info = await sha256File(path);
  if (info.sha256 !== archive.plaintextSha256 || info.bytes !== archive.plaintextBytes) {
    throw new Error('Checksum atau ukuran arsip database tidak cocok.');
  }
  return { path, inventory: await listArchive({ archivePath: path }) };
}

export async function verifyRecoveredSnapshot(
  databaseUrl: string, manifest: BackupManifest, inventory: Awaited<ReturnType<typeof listArchive>>,
  validateTarget: RestoreTargetValidator = assertIsolatedRestoreTarget,
) {
  const check = await inspectRestoredDatabase(databaseUrl, validateTarget);
  if (!check.allCriticalTablesPresent) throw new Error('Tabel kritis tidak lengkap pada database hasil pemulihan.');
  if (check.sequenceCount !== inventory.publicSequenceCount) {
    throw new Error('Jumlah sequence di schema public tidak cocok dengan arsip.');
  }
  const expected = manifest.database.snapshot;
  if (!expected) return { ...check, verified: true, snapshotEquivalenceVerified: false };
  if (expected.algorithm !== 'public-table-sha256-sums-v1' || !Array.isArray(expected.tables)) {
    throw new Error('Format bukti snapshot database tidak dikenal.');
  }
  const actual = await inspectSnapshotTables(databaseUrl, undefined, validateTarget);
  const matches = actual.length === expected.tables.length &&
    actual.every((row, index) => {
      const table = expected.tables[index];
      return row.table === table.table && row.definition === table.definition &&
        row.count === table.count && row.first === table.first && row.second === table.second;
    });
  if (!matches) throw new Error('Data pada target berbeda dari snapshot backup.');
  return { ...check, verified: true, snapshotEquivalenceVerified: true };
}
