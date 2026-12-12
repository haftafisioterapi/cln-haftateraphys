import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { backupJobs, backupRestores } from '@/db/schema';
import {
  getApplicationVersion,
  getDirectDatabaseUrl,
  getEncryptionKeyring,
  getGitCommitSha,
  getMigrationVersion,
  getSourceEnvironment,
  readDocumentR2Config,
  requireBackupR2Config,
  BACKUP_FORMAT_VERSION,
} from './config';
import { decryptFile, encryptFile, inspectEncryptedFile, sha256File } from './crypto';
import { backupDocumentObjects, checkDocumentReferences, verifyDocumentObjects } from './documents';
import { recordWorkerHeartbeat } from './dispatch';
import { classifyBackupError, sanitizeBackupError } from './errors';
import {
  claimNextJob,
  getBackupJob,
  heartbeatJob,
  isCancelRequested,
  markJobCancelled,
  markJobFailed,
  recordVerification,
  transitionJob,
  type BackupJob,
} from './jobs';
import {
  DATABASE_BACKUP_LIMITATIONS,
  DATABASE_BACKUP_SCOPE,
  RECOVERY_DEPENDENCIES,
  buildDocumentInventoryChecksum,
  signManifest,
  type BackupManifest,
  type DocumentInventoryEntry,
} from './manifest';
import { notifyBackupOperators } from './notifications';
import { writeBackupAudit } from './audit';
import { dumpDatabase, listArchive, restoreArchiveToDatabase } from './postgres';
import { inspectRestoredDatabase } from './restore';
import { applyRetentionPolicy } from './retention';
import {
  buildBackupObjectKeys,
  deleteBackupObjects,
  downloadBackupObjectToFile,
  loadManifest,
  storeEncryptedManifest,
  uploadFileToBackup,
} from './storage';

export type WorkerResult = {
  jobId: string;
  reference: string;
  status: 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'QUEUED';
  message: string;
};

class JobCancelledError extends Error {
  constructor(message = 'Job dibatalkan oleh operator.') {
    super(message);
    this.name = 'JobCancelledError';
  }
}

function includesDatabase(job: BackupJob) {
  return job.type === 'DATABASE' || job.type === 'FULL_SYSTEM';
}

function includesDocuments(job: BackupJob) {
  return job.type === 'DOCUMENTS' || job.type === 'FULL_SYSTEM';
}

async function updateJob(jobId: string, patch: Partial<typeof backupJobs.$inferInsert>) {
  await getDb()
    .update(backupJobs)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(backupJobs.id, jobId));
}

async function mergeJobMetadata(job: BackupJob, patch: Record<string, unknown>) {
  const existing = job.metadata && typeof job.metadata === 'object' ? (job.metadata as Record<string, unknown>) : {};
  const merged = { ...existing, ...patch };
  await updateJob(job.id, { metadata: merged });
  return merged;
}

async function serverVersion(): Promise<string | null> {
  try {
    const result = await getDb().execute(sql`select version() as version`);
    const raw = result as unknown as { rows?: { version?: string }[] } | { version?: string }[];
    const rows = Array.isArray(raw) ? raw : (raw.rows ?? []);
    return rows[0]?.version ?? null;
  } catch {
    return null;
  }
}

async function cleanupJobArtifacts(jobId: string) {
  try {
    const job = await getBackupJob(jobId);
    if (!job) return;
    let documentKeys: string[] = [];
    const metadata = (job.metadata ?? {}) as Record<string, unknown>;
    if (Array.isArray(metadata.uploadedDocumentKeys)) {
      documentKeys = metadata.uploadedDocumentKeys.filter((value): value is string => typeof value === 'string');
    }
    if (job.manifestObjectKey) {
      try {
        const loaded = await loadManifest(job);
        documentKeys.push(...loaded.manifest.documents.inventory.map((entry) => entry.backupKey));
      } catch {
        // Manifest may not exist yet.
      }
    }
    if (job.archiveObjectKey || job.manifestObjectKey || documentKeys.length > 0) {
      await deleteBackupObjects(job, documentKeys);
    }
  } catch {
    // Best-effort; lifecycle rules are still required for crash cleanup.
  }
}

async function buildManifestForJob(input: {
  job: BackupJob;
  archive: {
    objectKey: string;
    plaintextBytes: number;
    encryptedBytes: number;
    plaintextSha256: string;
    encryptedSha256: string;
    encryptionKeyId: string;
    compression: string;
  } | null;
  documents: {
    inventory: DocumentInventoryEntry[];
    objectCount: number;
    totalBytes: number;
    consistent: boolean | null;
    prefix: string | null;
  };
  startedAt: Date;
  completedAt: Date;
  recoveryPointAt: Date;
  databaseObjectCount: number | null;
  databaseTableCount: number | null;
  postgresVersion: string | null;
  verificationStatus: BackupManifest['verificationStatus'];
}): Promise<BackupManifest> {
  const unsigned: Omit<BackupManifest, 'signature'> = {
    manifestVersion: BACKUP_FORMAT_VERSION,
    backupId: input.job.reference,
    jobId: input.job.id,
    backupType: input.job.type,
    operation: input.job.operation,
    sourceEnvironment: getSourceEnvironment(),
    backupFormatVersion: BACKUP_FORMAT_VERSION,
    applicationVersion: getApplicationVersion(),
    gitCommitSha: getGitCommitSha(),
    migrationVersion: getMigrationVersion(),
    postgresVersion: input.postgresVersion,
    snapshotReference: includesDatabase(input.job) ? `pg_dump-snapshot@${input.recoveryPointAt.toISOString()}` : null,
    recoveryPointAt: input.recoveryPointAt.toISOString(),
    startedAt: input.startedAt.toISOString(),
    completedAt: input.completedAt.toISOString(),
    archive: input.archive
      ? {
          objectKey: input.archive.objectKey,
          plaintextBytes: input.archive.plaintextBytes,
          encryptedBytes: input.archive.encryptedBytes,
          plaintextSha256: input.archive.plaintextSha256,
          encryptedSha256: input.archive.encryptedSha256,
          compression: input.archive.compression,
          encryption: { algorithm: 'AES-256-GCM', keyId: input.archive.encryptionKeyId },
        }
      : undefined,
    database: {
      included: includesDatabase(input.job),
      scope: includesDatabase(input.job) ? [...DATABASE_BACKUP_SCOPE] : [],
      tableCount: input.databaseTableCount,
      objectCount: input.databaseObjectCount,
      limitations: includesDatabase(input.job) ? [...DATABASE_BACKUP_LIMITATIONS] : [],
    },
    documents: {
      included: includesDocuments(input.job),
      objectCount: input.documents.objectCount,
      totalBytes: input.documents.totalBytes,
      inventoryChecksum: buildDocumentInventoryChecksum(input.documents.inventory),
      inventory: input.documents.inventory,
      prefix: input.documents.prefix,
      consistentWithDatabase: input.documents.consistent,
    },
    recoveryDependencies: [...RECOVERY_DEPENDENCIES],
    verificationStatus: input.verificationStatus,
  };
  return signManifest(unsigned);
}

type ArtifactVerification = {
  manifest: BackupManifest;
  archiveTableCount: number | null;
  archiveObjectCount: number | null;
  documentCount: number;
  consistency: {
    databaseDocuments: number;
    missingFromBackup: string[];
    orphanedInBackup: number;
    consistent: boolean;
  } | null;
  checkedAt: string;
};

async function verifyArtifacts(job: BackupJob, directory: string): Promise<ArtifactVerification> {
  const loaded = await loadManifest(job);
  if (!loaded.signatureValid) {
    throw new Error(`Signature manifest tidak valid: ${loaded.reason ?? 'unknown'}`);
  }
  const manifest = loaded.manifest;
  if (manifest.jobId !== job.id || manifest.backupId !== job.reference) {
    throw new Error('Manifest tidak cocok dengan job backup.');
  }

  let archiveTableCount: number | null = null;
  let archiveObjectCount: number | null = null;
  const encryptionKeyring = getEncryptionKeyring();

  if (manifest.archive) {
    const encryptedPath = join(directory, 'verify-archive.enc');
    const plainPath = join(directory, 'verify-archive.dump');
    await downloadBackupObjectToFile({ key: manifest.archive.objectKey, filePath: encryptedPath });
    const encryptedInfo = await sha256File(encryptedPath);
    if (encryptedInfo.sha256 !== manifest.archive.encryptedSha256) {
      throw new Error('Checksum arsip terenkripsi tidak cocok dengan manifest.');
    }
    if (encryptedInfo.bytes !== manifest.archive.encryptedBytes) {
      throw new Error('Ukuran arsip terenkripsi tidak cocok dengan manifest.');
    }
    const envelope = await inspectEncryptedFile(encryptedPath);
    if (!encryptionKeyring.keys.has(envelope.keyId)) {
      throw new Error(`Kunci enkripsi "${envelope.keyId}" tidak tersedia.`);
    }
    await decryptFile(encryptedPath, plainPath);
    const plainInfo = await sha256File(plainPath);
    if (plainInfo.sha256 !== manifest.archive.plaintextSha256) {
      throw new Error('Checksum arsip backup tidak cocok.');
    }
    if (plainInfo.bytes !== manifest.archive.plaintextBytes) {
      throw new Error('Ukuran arsip backup tidak cocok.');
    }
    const listed = await listArchive({ archivePath: plainPath });
    archiveTableCount = listed.tableCount;
    archiveObjectCount = listed.objectCount;
    await rm(encryptedPath, { force: true });
    await rm(plainPath, { force: true });
  }

  let documentCount = 0;
  let consistency: ArtifactVerification['consistency'] = null;
  if (manifest.documents.included) {
    const verdict = await verifyDocumentObjects({ inventory: manifest.documents.inventory });
    if (verdict.failed.length > 0) {
      throw new Error(`${verdict.failed.length} objek dokumen gagal diverifikasi.`);
    }
    documentCount = manifest.documents.inventory.length;
    const referenceCheck = await checkDocumentReferences(manifest.documents.inventory);
    consistency = referenceCheck;
    if (!referenceCheck.consistent) {
      throw new Error(`${referenceCheck.missingFromBackup.length} dokumen aktif tidak ditemukan pada backup.`);
    }
  }

  return {
    manifest,
    archiveTableCount,
    archiveObjectCount,
    documentCount,
    consistency,
    checkedAt: new Date().toISOString(),
  };
}

async function executeBackupJob(job: BackupJob, workerId: string): Promise<WorkerResult> {
  requireBackupR2Config();
  getEncryptionKeyring();
  const directUrl = getDirectDatabaseUrl();
  if (includesDatabase(job) && !directUrl) {
    throw new Error('DIRECT_DATABASE_URL/DIRECT_URL belum dikonfigurasi untuk pg_dump.');
  }
  if (includesDocuments(job) && !readDocumentR2Config()) {
    throw new Error('Penyimpanan dokumen belum dikonfigurasi untuk backup dokumen.');
  }

  const startedAt = job.startedAt ?? new Date();
  const recoveryPointAt = new Date();
  const keys = buildBackupObjectKeys(job, recoveryPointAt);
  await updateJob(job.id, {
    recoveryPointAt,
    manifestObjectKey: keys.manifestObjectKey,
    archiveObjectKey: keys.archiveObjectKey,
    formatVersion: BACKUP_FORMAT_VERSION,
    compression: includesDatabase(job) ? 'pg_dump custom (zlib level 9)' : null,
    encryptionAlgorithm: 'AES-256-GCM',
    sourceEnvironment: getSourceEnvironment(),
    applicationVersion: getApplicationVersion(),
    gitCommitSha: getGitCommitSha(),
    migrationVersion: getMigrationVersion(),
    postgresVersion: await serverVersion(),
    errorCode: null,
    errorMessage: null,
  });

  const directory = await mkdtemp(join(tmpdir(), 'hafta-backup-'));
  let archiveInfo: {
    objectKey: string;
    plaintextBytes: number;
    encryptedBytes: number;
    plaintextSha256: string;
    encryptedSha256: string;
    encryptionKeyId: string;
    compression: string;
  } | null = null;
  let documentInventory: DocumentInventoryEntry[] = [];
  let documentCount = 0;
  let documentBytes = 0;
  let documentEncryptedBytes = 0;
  let consistency: boolean | null = null;
  const uploadedDocumentKeys: string[] = [];

  const shouldCancel = () => isCancelRequested(job.id);
  const assertNotCancelled = async () => {
    await heartbeatJob(job.id, workerId);
    if (await shouldCancel()) throw new JobCancelledError();
  };

  try {
    await assertNotCancelled();
    if (includesDatabase(job) && directUrl) {
      await transitionJob(job.id, 'DUMPING', {
        stage: 'Membuat snapshot logis PostgreSQL',
        message: 'pg_dump custom format dimulai.',
      });
      const dumpPath = join(directory, 'database.dump');
      const dump = await dumpDatabase({ databaseUrl: directUrl, outputPath: dumpPath });
      await assertNotCancelled();
      const plain = await sha256File(dumpPath);
      const plainStat = await stat(dumpPath);
      await transitionJob(job.id, 'ENCRYPTING', {
        stage: 'Mengenkripsi arsip database',
      });
      const encryptedPath = join(directory, 'database.dump.enc');
      const encrypted = await encryptFile(dumpPath, encryptedPath);
      const encryptedInfo = await sha256File(encryptedPath);
      await assertNotCancelled();
      await transitionJob(job.id, 'UPLOADING', {
        stage: 'Mengunggah arsip database terenkripsi',
      });
      await uploadFileToBackup({
        key: keys.archiveObjectKey as string,
        filePath: encryptedPath,
        contentType: 'application/octet-stream',
        metadata: {
          'backup-id': job.reference,
          artifact: 'database',
          'format-version': BACKUP_FORMAT_VERSION,
          'key-id': encrypted.keyId,
        },
      });
      archiveInfo = {
        objectKey: keys.archiveObjectKey as string,
        plaintextBytes: plainStat.size,
        encryptedBytes: encryptedInfo.bytes,
        plaintextSha256: plain.sha256,
        encryptedSha256: encryptedInfo.sha256,
        encryptionKeyId: encrypted.keyId,
        compression: 'pg_dump custom (zlib level 9)',
      };
      await rm(dumpPath, { force: true });
      await rm(encryptedPath, { force: true });
      await mergeJobMetadata(job, { pgDumpClient: dump.version });
      await heartbeatJob(job.id, workerId);
    }

    if (includesDocuments(job) && keys.documentPrefix) {
      const current = await getBackupJob(job.id);
      if (current?.status === 'PROCESSING') {
        await transitionJob(job.id, 'UPLOADING', {
          stage: 'Mencadangkan objek dokumen',
        });
      }
      const result = await backupDocumentObjects({
        job,
        documentPrefix: keys.documentPrefix,
        shouldCancel,
        onObjectUploaded: async (entry) => {
          uploadedDocumentKeys.push(entry.backupKey);
          if (uploadedDocumentKeys.length % 10 === 0) {
            await mergeJobMetadata(job, { uploadedDocumentKeys: [...uploadedDocumentKeys] });
            await heartbeatJob(job.id, workerId);
          }
        },
        onProgress: async (processed) => {
          if (processed % 5 === 0) {
            await updateJob(job.id, {
              stage: `Mencadangkan dokumen (${processed} objek)`,
            });
          }
        },
      });
      documentInventory = result.inventory;
      documentCount = result.objectCount;
      documentBytes = result.totalBytes;
      documentEncryptedBytes = result.encryptedBytes;
      const referenceCheck = await checkDocumentReferences(result.inventory);
      consistency = referenceCheck.consistent;
      if (!referenceCheck.consistent) {
        throw new Error(`${referenceCheck.missingFromBackup.length} dokumen aktif tidak ikut tercadangkan.`);
      }
      await mergeJobMetadata(job, {
        uploadedDocumentKeys: [...uploadedDocumentKeys],
        documentConsistency: referenceCheck,
      });
    }

    await transitionJob(job.id, 'VERIFYING', {
      stage: 'Memverifikasi manifest dan integritas arsip',
    });

    const completion = new Date();
    const manifest = await buildManifestForJob({
      job,
      archive: archiveInfo,
      documents: {
        inventory: documentInventory,
        objectCount: documentCount,
        totalBytes: documentBytes,
        consistent: consistency,
        prefix: keys.documentPrefix,
      },
      startedAt,
      completedAt: completion,
      recoveryPointAt,
      databaseObjectCount: null,
      databaseTableCount: null,
      postgresVersion: await serverVersion(),
      verificationStatus: 'PENDING',
    });
    const storedManifest = await storeEncryptedManifest(job, manifest);

    const verification = await verifyArtifacts(
      { ...job, archiveObjectKey: archiveInfo?.objectKey ?? null, manifestObjectKey: storedManifest.key },
      directory,
    );

    const totalEncryptedBytes = (archiveInfo?.encryptedBytes ?? 0) + documentEncryptedBytes;
    const verifiedManifest = {
      ...verification.manifest,
      database: {
        ...verification.manifest.database,
        tableCount: verification.archiveTableCount,
        objectCount: verification.archiveObjectCount,
      },
      verificationStatus: 'VERIFIED' as const,
    };
    const { signature: _oldSignature, ...manifestWithoutSignature } = verifiedManifest;
    const secondStore = await storeEncryptedManifest(job, signManifest(manifestWithoutSignature));
    const recheck = await loadManifest({ ...job, manifestObjectKey: secondStore.key });
    if (!recheck.signatureValid || recheck.manifest.verificationStatus !== 'VERIFIED') {
      throw new Error('Manifest final gagal diverifikasi setelah diunggah.');
    }

    await assertNotCancelled();
    await updateJob(job.id, {
      archiveObjectKey: archiveInfo?.objectKey ?? null,
      manifestObjectKey: secondStore.key,
      manifestChecksumSha256: secondStore.checksumSha256,
      checksumSha256: archiveInfo?.plaintextSha256 ?? buildDocumentInventoryChecksum(documentInventory),
      fileSizeBytes: totalEncryptedBytes,
      durationMs: completion.getTime() - startedAt.getTime(),
      recoveryPointAt,
      databaseTableCount: verification.archiveTableCount,
      databaseObjectCount: verification.archiveObjectCount,
      documentObjectCount: documentCount,
      documentTotalBytes: documentBytes,
      postgresVersion: verification.manifest.postgresVersion,
      consistencyStatus: includesDocuments(job)
        ? verification.consistency?.consistent
          ? ('VERIFIED' as const)
          : ('FAILED' as const)
        : ('UNKNOWN' as const),
      consistencyCheckedAt: includesDocuments(job) ? new Date() : null,
    });

    await recordVerification({
      jobId: job.id,
      status: 'VERIFIED',
      method: includesDatabase(job)
        ? 'SIGNATURE+CHECKSUM+DECRYPT+PG_RESTORE_LIST+DOC_CHECKSUM'
        : 'SIGNATURE+DOC_CHECKSUM',
      checksumExpected: archiveInfo?.plaintextSha256 ?? null,
      checksumActual: archiveInfo?.plaintextSha256 ?? null,
      details: {
        manifestKeyId: verification.manifest.signature?.keyId ?? null,
        archiveObjectCount: verification.archiveObjectCount,
        archiveTableCount: verification.archiveTableCount,
        documentCount: verification.documentCount,
        consistency: verification.consistency,
        keyIdsAvailable: getEncryptionKeyring().currentKeyId,
      },
    });

    const completed = await transitionJob(job.id, 'COMPLETED', {
      expectedFrom: 'VERIFYING',
      stage: 'Selesai',
      message: 'Backup terenkripsi terunggah dan lolos verifikasi integritas.',
    });
    if (!completed.changed) {
      if (completed.job.status === 'CANCEL_REQUESTED') throw new JobCancelledError();
      throw new Error('Status job berubah sebelum backup selesai.');
    }
    await updateJob(job.id, {
      completedAt: completion,
      leaseOwner: null,
      leaseExpiresAt: null,
    });

    await notifyBackupOperators({
      title: 'Backup berhasil',
      message: `Backup ${job.reference} (${job.type}) selesai dan terverifikasi.`,
    });
    await writeBackupAudit({
      action: 'backup.completed',
      actorUserId: job.requestedBy,
      targetId: job.id,
      meta: { reference: job.reference, type: job.type, sizeBytes: totalEncryptedBytes },
    });

    return {
      jobId: job.id,
      reference: job.reference,
      status: 'COMPLETED',
      message: 'Backup selesai dan terverifikasi.',
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function executeVerifyJob(job: BackupJob): Promise<WorkerResult> {
  const sourceJobId =
    job.metadata && typeof job.metadata === 'object' ? (job.metadata as Record<string, unknown>).sourceJobId : null;
  if (typeof sourceJobId !== 'string') throw new Error('Job verifikasi tidak memiliki sourceJobId.');
  const source = await getBackupJob(sourceJobId);
  if (!source) throw new Error('Backup sumber tidak ditemukan.');
  if (source.deletedAt) throw new Error('Backup sumber sudah dihapus.');
  if (source.status !== 'COMPLETED') throw new Error('Hanya backup COMPLETED yang dapat diverifikasi.');
  if (!source.manifestObjectKey) throw new Error('Backup sumber tidak memiliki manifest.');

  await transitionJob(job.id, 'VERIFYING', { stage: 'Memverifikasi ulang backup' });
  const directory = await mkdtemp(join(tmpdir(), 'hafta-backup-verify-'));
  try {
    let verification: ArtifactVerification;
    try {
      verification = await verifyArtifacts(source, directory);
    } catch (error) {
      await recordVerification({
        jobId: source.id,
        status: 'FAILED',
        method: 'MANUAL_REVERIFY',
        details: { error: sanitizeBackupError(error) },
        checkedBy: job.requestedBy,
      });
      await writeBackupAudit({
        action: 'backup.verification.failed',
        actorUserId: job.requestedBy,
        targetId: source.id,
        meta: { reference: source.reference, error: sanitizeBackupError(error) },
      });
      throw error;
    }
    await recordVerification({
      jobId: source.id,
      status: 'VERIFIED',
      method: 'MANUAL_REVERIFY',
      checksumExpected: verification.manifest.archive?.plaintextSha256 ?? null,
      checksumActual: verification.manifest.archive?.plaintextSha256 ?? null,
      details: {
        verifiedAt: verification.checkedAt,
        archiveObjectCount: verification.archiveObjectCount,
        documentCount: verification.documentCount,
        consistency: verification.consistency,
      },
      checkedBy: job.requestedBy,
    });
    await transitionJob(job.id, 'COMPLETED', { stage: 'Selesai', message: 'Verifikasi ulang berhasil.' });
    await updateJob(job.id, { completedAt: new Date(), leaseOwner: null, leaseExpiresAt: null });
    await writeBackupAudit({
      action: 'backup.verified',
      actorUserId: job.requestedBy,
      targetId: source.id,
      meta: { reference: source.reference, method: 'MANUAL_REVERIFY' },
    });
    return {
      jobId: job.id,
      reference: job.reference,
      status: 'COMPLETED',
      message: 'Verifikasi ulang berhasil.',
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function executeTestRestoreJob(job: BackupJob): Promise<WorkerResult> {
  const metadata = (job.metadata ?? {}) as Record<string, unknown>;
  const sourceJobId = metadata.sourceJobId;
  const restoreId = metadata.restoreId;
  if (typeof sourceJobId !== 'string' || typeof restoreId !== 'string') {
    throw new Error('Job test restore tidak lengkap.');
  }
  const source = await getBackupJob(sourceJobId);
  if (!source || source.status !== 'COMPLETED' || source.verificationStatus !== 'VERIFIED') {
    throw new Error('Backup sumber harus COMPLETED dan VERIFIED.');
  }
  if (!source.archiveObjectKey) {
    throw new Error('Test restore membutuhkan backup database (bukan documents-only).');
  }
  if (process.env.BACKUP_TEST_RESTORE_ENABLED !== 'true') {
    throw new Error('Test restore dinonaktifkan (BACKUP_TEST_RESTORE_ENABLED != true).');
  }
  const targetUrl = process.env.BACKUP_TEST_DATABASE_URL?.trim();
  if (!targetUrl) throw new Error('BACKUP_TEST_DATABASE_URL belum dikonfigurasi.');

  const directory = await mkdtemp(join(tmpdir(), 'hafta-test-restore-'));
  try {
    const encryptedPath = join(directory, 'restore.enc');
    const dumpPath = join(directory, 'restore.dump');
    await downloadBackupObjectToFile({ key: source.archiveObjectKey, filePath: encryptedPath });
    await decryptFile(encryptedPath, dumpPath);
    const info = await sha256File(dumpPath);
    if (source.checksumSha256 && info.sha256 !== source.checksumSha256) {
      throw new Error('Checksum arsip restore tidak cocok.');
    }
    await listArchive({ archivePath: dumpPath });

    await getDb()
      .update(backupRestores)
      .set({ status: 'RUNNING', startedAt: new Date(), updatedAt: new Date() })
      .where(eq(backupRestores.id, restoreId));

    await restoreArchiveToDatabase({
      archivePath: dumpPath,
      target: { databaseUrl: targetUrl, kind: 'ISOLATED_TEST' },
    });
    const check = await inspectRestoredDatabase(targetUrl);
    if (!check.allCriticalTablesPresent) {
      throw new Error('Tabel kritis tidak lengkap pada database hasil restore.');
    }

    await getDb()
      .update(backupRestores)
      .set({
        status: 'COMPLETED',
        completedAt: new Date(),
        resultSummary: { check, targetType: 'ISOLATED_TEST' },
        updatedAt: new Date(),
      })
      .where(eq(backupRestores.id, restoreId));

    await updateJob(job.id, {
      databaseTableCount: check.tableCount,
      metadata: { ...metadata, testRestore: check },
    });
    await transitionJob(job.id, 'COMPLETED', {
      stage: 'Selesai',
      message: 'Test restore pada database terisolasi berhasil.',
    });
    await updateJob(job.id, { completedAt: new Date(), leaseOwner: null, leaseExpiresAt: null });
    await notifyBackupOperators({
      title: 'Test restore berhasil',
      message: `Test restore ${job.reference} berhasil pada database terisolasi.`,
    });
    await writeBackupAudit({
      action: 'restore.completed',
      actorUserId: job.requestedBy,
      targetId: restoreId,
      meta: { reference: job.reference, kind: 'TEST', tableCount: check.tableCount },
    });
    return { jobId: job.id, reference: job.reference, status: 'COMPLETED', message: 'Test restore berhasil.' };
  } catch (error) {
    await getDb()
      .update(backupRestores)
      .set({
        status: 'FAILED',
        completedAt: new Date(),
        errorMessage: sanitizeBackupError(error),
        updatedAt: new Date(),
      })
      .where(eq(backupRestores.id, restoreId));
    await writeBackupAudit({
      action: 'restore.failed',
      actorUserId: job.requestedBy,
      targetId: restoreId,
      meta: { reference: job.reference, kind: 'TEST' },
    });
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function executeRetentionJob(job: BackupJob): Promise<WorkerResult> {
  const result = await applyRetentionPolicy({ dryRun: false, actorUserId: job.requestedBy });
  await transitionJob(job.id, 'COMPLETED', {
    stage: 'Selesai',
    message: `Retensi selesai: ${result.deleted} dihapus, ${result.failed} gagal.`,
  });
  await updateJob(job.id, {
    completedAt: new Date(),
    leaseOwner: null,
    leaseExpiresAt: null,
    metadata: { ...(job.metadata as Record<string, unknown> | null), retentionResult: result },
  });
  await writeBackupAudit({
    action: 'backup.retention.applied',
    actorUserId: job.requestedBy,
    targetId: job.id,
    meta: { deleted: result.deleted, failed: result.failed, skipped: result.skipped },
  });
  return {
    jobId: job.id,
    reference: job.reference,
    status: 'COMPLETED',
    message: `Retensi selesai: ${result.deleted} dihapus.`,
  };
}

async function executeClaimedJob(job: BackupJob, workerId: string): Promise<WorkerResult | null> {
  try {
    if (job.status === 'CANCEL_REQUESTED') throw new JobCancelledError();
    switch (job.operation) {
      case 'BACKUP':
        return await executeBackupJob(job, workerId);
      case 'VERIFY':
        return await executeVerifyJob(job);
      case 'TEST_RESTORE':
        return await executeTestRestoreJob(job);
      case 'RETENTION':
        return await executeRetentionJob(job);
      default:
        throw new Error(`Operasi backup "${job.operation}" belum didukung.`);
    }
  } catch (error) {
    const latest = await getBackupJob(job.id);
    if (latest?.status === 'CANCEL_REQUESTED' && latest.leaseOwner === workerId) {
      await cleanupJobArtifacts(job.id);
      if (await markJobCancelled(job.id, workerId)) {
        await writeBackupAudit({
          action: 'backup.cancelled',
          actorUserId: job.requestedBy,
          targetId: job.id,
          meta: { reference: job.reference },
        });
        return { jobId: job.id, reference: job.reference, status: 'CANCELLED', message: 'Job dibatalkan.' };
      }
    }

    const code = classifyBackupError(error);
    if (job.operation === 'BACKUP' && latest?.leaseOwner === workerId && latest.status === 'VERIFYING' && latest.verificationStatus !== 'VERIFIED') {
      await recordVerification({
        jobId: job.id,
        status: 'FAILED',
        method: 'AUTO_VERIFY',
        details: { error: sanitizeBackupError(error), code },
        checkedBy: job.requestedBy,
      });
      await writeBackupAudit({
        action: 'backup.verification.failed',
        actorUserId: job.requestedBy,
        targetId: job.id,
        meta: { reference: job.reference, code },
      });
    }
    const nonRetryable: string[] = [
      'CONFIG_MISSING',
      'PG_DUMP_UNAVAILABLE',
      'PG_RESTORE_UNAVAILABLE',
      'MANIFEST_INVALID',
      'INTEGRITY_MISMATCH',
      'DECRYPTION_FAILED',
    ];
    const failed = await markJobFailed(job.id, error, {
      code,
      retryable: !nonRetryable.includes(code),
      expectedLeaseOwner: workerId,
    });
    if (!failed) return null;
    if (failed.status === 'FAILED') {
      await cleanupJobArtifacts(job.id);
      await notifyBackupOperators({
        title: 'Backup gagal',
        message: `Backup ${job.reference} gagal (${code}). Periksa detail pada Backup & Recovery.`,
      });
      await writeBackupAudit({
        action: 'backup.failed',
        actorUserId: job.requestedBy,
        targetId: job.id,
        meta: { reference: job.reference, code },
      });
    }
    return {
      jobId: job.id,
      reference: job.reference,
      status: failed.status === 'QUEUED' ? 'QUEUED' : 'FAILED',
      message: sanitizeBackupError(error),
    };
  }
}

export async function processNextBackupJob(workerId: string): Promise<WorkerResult | null> {
  const job = await claimNextJob(workerId);
  if (!job) return null;
  await mergeJobMetadata(job, { workerId, workerStartedAt: new Date().toISOString() });
  await writeBackupAudit({
    action: 'backup.started',
    actorUserId: job.requestedBy,
    targetId: job.id,
    meta: { reference: job.reference, operation: job.operation, attempt: job.attempt },
  });

  // Keep the lease alive during long dump/encrypt/verify operations. Without
  // this, a scheduler running on another instance could mistake a healthy job
  // for a stale one after five minutes.
  const heartbeatTimer = setInterval(() => {
    void heartbeatJob(job.id, workerId).catch(() => undefined);
    void recordWorkerHeartbeat(workerId);
  }, 60_000);
  heartbeatTimer.unref?.();

  try {
    return await executeClaimedJob(job, workerId);
  } finally {
    clearInterval(heartbeatTimer);
  }
}
