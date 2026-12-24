import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { getRecoveryFreezeState, isRecoveryWriteBlocked, isRecoveryWriteFrozen } from '@/lib/maintenance';
import { getRecoveryQuarantineState } from './recovery-quarantine';
import { listObjectsFrom } from '@/lib/storage/r2';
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
  resolveTestRestoreTargets,
  verifyTestRestoreR2Access,
  BACKUP_FORMAT_VERSION,
} from './config';
import { decryptFile, encryptFile, inspectEncryptedFile, sha256File } from './crypto';
import { backupDocumentObjects, checkDocumentReferences, restoreDocumentObjects, verifyDocumentObjects } from './documents';
import { recordWorkerHeartbeat } from './dispatch';
import { classifyBackupError, sanitizeBackupError } from './errors';
import {
  claimNextJob,
  returnUnstartedClaim,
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
import { dumpDatabase, inspectSnapshotTables, listArchive, restoreArchiveToDatabase, withExportedSnapshot } from './postgres';
import { inspectRestoredDocumentReferences, loadRecoverySourceManifest, prepareRecoveryArchive, resolveRestoredDocumentMimeType, verifyRecoveredSnapshot } from './restore';
import { applyRetentionPolicy } from './retention';
import { enterBackupCleanupBudget } from './execution-budget';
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

async function updateJob(jobId: string, patch: Omit<Partial<typeof backupJobs.$inferInsert>, 'metadata'> & { metadata?: unknown }, workerId?: string) {
  const result = await getDb()
    .update(backupJobs)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(backupJobs.id, jobId), ...(workerId ? [eq(backupJobs.leaseOwner, workerId), sql`${backupJobs.leaseExpiresAt} > now()`] : [])))
    .returning({ id: backupJobs.id });
  if (workerId && result.length !== 1) throw new Error('BACKUP_WORKER_LEASE_LOST');
}

async function mergeJobMetadata(job: BackupJob, patch: Record<string, unknown>, workerId?: string) {
  await updateJob(job.id, { metadata: sql`coalesce(${backupJobs.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` }, workerId);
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
    source?: BackupManifest['documents']['source'];
    captureStartedAt?: string;
    captureCompletedAt?: string;
  };
  startedAt: Date;
  completedAt: Date;
  recoveryPointAt: Date;
  databaseSnapshot?: BackupManifest['database']['snapshot'];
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
    gitCommitSha: /^[a-f0-9]{40,64}$/i.test(getGitCommitSha() ?? '') ? getGitCommitSha() : null,
    buildIdentity: getApplicationVersion() || null,
    sourceTreeState: 'UNKNOWN',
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
      snapshot: input.databaseSnapshot,
      schemaFingerprint: input.databaseSnapshot
        ? createHash('sha256').update(JSON.stringify(input.databaseSnapshot.tables.map((table) => table.definition).sort())).digest('hex')
        : null,
    },
    documents: {
      included: includesDocuments(input.job),
      objectCount: input.documents.objectCount,
      totalBytes: input.documents.totalBytes,
      inventoryChecksum: buildDocumentInventoryChecksum(input.documents.inventory),
      inventory: input.documents.inventory,
      prefix: input.documents.prefix,
      consistentWithDatabase: input.documents.consistent,
      consistencyScope: input.documents.consistent === null ? 'NOT_CHECKED' : 'DOCUMENT_REFERENCE_COVERAGE_ONLY',
      crossStoreAtomic: false,
      source: input.documents.source,
      captureStartedAt: input.documents.captureStartedAt,
      captureCompletedAt: input.documents.captureCompletedAt,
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
  const freezeStateAtStart = await getRecoveryFreezeState();
  if (freezeStateAtStart.status === 'UNAVAILABLE') throw new Error('RECOVERY_FREEZE_STATE_UNAVAILABLE');
  const startGeneration = freezeStateAtStart.generation;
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
  let recoveryPointAt = new Date();
  let databaseSnapshot: BackupManifest['database']['snapshot'];
  const documentSource = includesDocuments(job) ? readDocumentR2Config() : null;
  let captureStartedAt: string | undefined;
  let captureCompletedAt: string | undefined;
  const keys = buildBackupObjectKeys(job, recoveryPointAt);
  await assertWorkerOperationAllowedDuringFreeze(job, startGeneration);
  await updateJob(job.id, {
    recoveryPointAt,
    manifestObjectKey: keys.manifestObjectKey,
    archiveObjectKey: keys.archiveObjectKey,
    formatVersion: BACKUP_FORMAT_VERSION,
    compression: includesDatabase(job) ? 'pg_dump custom (zlib level 9)' : null,
    encryptionAlgorithm: 'AES-256-GCM',
    sourceEnvironment: getSourceEnvironment(),
    applicationVersion: getApplicationVersion(),
    gitCommitSha: /^[a-f0-9]{40,64}$/i.test(getGitCommitSha() ?? '') ? getGitCommitSha() : null,
    migrationVersion: getMigrationVersion(),
    postgresVersion: includesDatabase(job) ? await serverVersion() : null,
    errorCode: null,
    errorMessage: null,
  }, workerId);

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
    await assertWorkerOperationAllowedDuringFreeze(job, startGeneration);
    if (!(await heartbeatJob(job.id, workerId))) {
      throw new Error('BACKUP_WORKER_LEASE_LOST');
    }
    if (await shouldCancel()) throw new JobCancelledError();
  };

  try {
    await assertNotCancelled();
    if (includesDatabase(job) && directUrl) {
      await transitionJob(job.id, 'DUMPING', {
        stage: 'Membuat snapshot logis PostgreSQL',
        message: 'pg_dump custom format dimulai.',
        workerId,
      });
      const dumpPath = join(directory, 'database.dump');
      if (!directUrl) throw new Error('URL langsung database belum dikonfigurasi.');
      const dump = await withExportedSnapshot(directUrl, async (snapshot, exportedAt) => {
        recoveryPointAt = exportedAt;
        const [dumpResult, snapshotResult] = await Promise.allSettled([
          dumpDatabase({ databaseUrl: directUrl, outputPath: dumpPath, snapshot }),
          inspectSnapshotTables(directUrl, snapshot),
        ]);
        if (dumpResult.status === 'rejected') throw dumpResult.reason;
        if (snapshotResult.status === 'rejected') throw snapshotResult.reason;
        databaseSnapshot = { algorithm: 'public-table-sha256-sums-v1', tables: snapshotResult.value };
        return dumpResult.value;
      });
      await assertNotCancelled();
      const plain = await sha256File(dumpPath);
      const plainStat = await stat(dumpPath);
      await transitionJob(job.id, 'ENCRYPTING', {
        stage: 'Mengenkripsi arsip database',
        workerId,
      });
      const encryptedPath = join(directory, 'database.dump.enc');
      const encrypted = await encryptFile(dumpPath, encryptedPath);
      const encryptedInfo = await sha256File(encryptedPath);
      await assertNotCancelled();
      await transitionJob(job.id, 'UPLOADING', {
        stage: 'Mengunggah arsip database terenkripsi',
        workerId,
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
      await mergeJobMetadata(job, { pgDumpClient: dump.version }, workerId);
      await heartbeatJob(job.id, workerId);
    }

    if (includesDocuments(job) && keys.documentPrefix) {
      const current = await getBackupJob(job.id);
      if (current?.status === 'PROCESSING') {
        await transitionJob(job.id, 'UPLOADING', {
          stage: 'Mencadangkan objek dokumen',
          workerId,
        });
      }
      captureStartedAt = new Date().toISOString();
      const result = await backupDocumentObjects({
        job,
        documentPrefix: keys.documentPrefix,
        shouldCancel,
        onObjectUploaded: async (entry) => {
          await assertNotCancelled();
          uploadedDocumentKeys.push(entry.backupKey);
          if (uploadedDocumentKeys.length % 10 === 0) {
            await mergeJobMetadata(job, { uploadedDocumentKeys: [...uploadedDocumentKeys] }, workerId);
          }
        },
        onProgress: async (processed) => {
          if (processed % 5 === 0) {
            await assertNotCancelled();
            await updateJob(job.id, {
              stage: `Mencadangkan dokumen (${processed} objek)`,
            }, workerId);
          }
        },
      });
      captureCompletedAt = new Date().toISOString();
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
        documentConsistency: {
          databaseDocuments: referenceCheck.databaseDocuments, consistent: referenceCheck.consistent,
          missingCount: referenceCheck.missingFromBackup.length, orphanedInBackup: referenceCheck.orphanedInBackup,
        },
      }, workerId);
    }

    await transitionJob(job.id, 'VERIFYING', {
      stage: 'Memverifikasi manifest dan integritas arsip',
      workerId,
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
        source: documentSource ? { provider: 'R2', bucket: documentSource.bucket } : undefined,
        captureStartedAt,
        captureCompletedAt,
      },
      startedAt,
      completedAt: completion,
      recoveryPointAt,
      databaseSnapshot,
      databaseObjectCount: null,
      databaseTableCount: null,
      postgresVersion: includesDatabase(job) ? await serverVersion() : null,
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
      encryptionKeyId: archiveInfo?.encryptionKeyId ?? recheck.manifest.signature?.keyId ?? null,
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
    }, workerId);

    await recordVerification({
      jobId: job.id,
      status: 'VERIFIED',
      method: [
        'MANIFEST_SIGNATURE', 'ARTIFACT_CHECKSUM', 'DECRYPTION',
        ...(includesDatabase(job) ? ['PG_RESTORE_LIST'] : []),
        ...(includesDocuments(job) ? ['DOCUMENT_CHECKSUM', 'DOCUMENT_REFERENCE_COVERAGE'] : []),
      ].join('+'),
      checksumExpected: archiveInfo?.plaintextSha256 ?? null,
      checksumActual: archiveInfo?.plaintextSha256 ?? null,
      details: {
        manifestKeyId: verification.manifest.signature?.keyId ?? null,
        archiveObjectCount: verification.archiveObjectCount,
        archiveTableCount: verification.archiveTableCount,
        documentCount: verification.documentCount,
        consistency: verification.consistency,
        checks: {
          artifactIntegrity: 'VERIFIED',
          databaseDumpStructure: includesDatabase(job) ? 'VERIFIED_BY_PG_RESTORE_LIST' : 'NOT_APPLICABLE',
          databaseRestoreIntegrity: 'NOT_CHECKED',
          documentIntegrity: includesDocuments(job) ? 'VERIFIED_BY_ENCRYPTED_OBJECT_CHECKSUMS' : 'NOT_APPLICABLE',
          documentMimeFidelity: 'NOT_CHECKED',
          applicationAccessibility: 'NOT_CHECKED',
          recoveryReadiness: 'NOT_CHECKED',
          crossStoreAtomicSnapshot: 'NOT_GUARANTEED',
        },
        keyIdsAvailable: getEncryptionKeyring().currentKeyId,
      },
      leaseFence: { jobId: job.id, workerId },
    });

    const completed = await transitionJob(job.id, 'COMPLETED', {
      expectedFrom: 'VERIFYING',
      workerId,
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
    }, workerId);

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

async function assertWorkerOperationAllowedDuringFreeze(job: BackupJob, fenceGeneration: number): Promise<void> {
  const quarantineState = await getRecoveryQuarantineState();
  if (quarantineState.status !== 'DISABLED') throw new Error('RECOVERY_QUARANTINE_ACTIVE');
  const freezeState = await getRecoveryFreezeState();
  const metadata = (job.metadata ?? {}) as Record<string, unknown>;
  const emergencyBound = job.trigger === 'RECOVERY_SAFETY' || metadata.emergencyAuthorized === true;
  if (freezeState.status === 'UNAVAILABLE') throw new Error('RECOVERY_FREEZE_STATE_UNAVAILABLE');
  if (freezeState.generation !== fenceGeneration) throw new Error('RECOVERY_FREEZE_GENERATION_STALE');
  if (freezeState.status === 'DISABLED' && !isRecoveryWriteFrozen()) {
    if (emergencyBound) throw new Error('RECOVERY_FREEZE_AUTHORIZATION_EXPIRED');
    return;
  }
  if (freezeState.status !== 'ACTIVE') throw new Error('RECOVERY_FREEZE_STATE_UNAVAILABLE');
  if (Number(metadata.freezeGeneration) !== freezeState.generation) throw new Error('RECOVERY_FREEZE_GENERATION_STALE');
  const db = getDb();
  if (job.operation === 'BACKUP' && job.trigger === 'RECOVERY_SAFETY' && typeof metadata.emergencyRestoreId === 'string') {
    const result = await db.execute(sql`
      select exists (select 1 from backup_restores r
        where r.id = ${metadata.emergencyRestoreId}::uuid and r.kind = 'PRODUCTION'
          and r.status = 'REQUESTED' and r.requested_by = ${job.requestedBy}::uuid
          and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
            and fs.value::jsonb->>'active' = 'true'
            and fs.value::jsonb->>'generation' = ${String(freezeState.generation)}
            and fs.value::jsonb->>'requestId' = r.id::text)
          and r.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(freezeState.generation)}
          and r.result_summary #>> '{emergencyGrant,incident}' = ${metadata.incident}
          and exists (select 1 from backup_jobs source where source.id = r.backup_job_id
            and source.type = ${job.type} and source.status = 'COMPLETED'
            and source.verification_status = 'VERIFIED' and source.deleted_at is null)) as allowed
    `);
    if (result.rows[0]?.allowed === true) return;
  }
  if (job.operation === 'TEST_RESTORE' && metadata.emergencyAuthorized === true && typeof metadata.restoreId === 'string') {
    const result = await db.execute(sql`
      select exists (select 1 from backup_restores r
        where r.id = ${metadata.restoreId}::uuid and r.kind = 'TEST'
          and r.status in ('REQUESTED', 'RUNNING') and r.requested_by = ${job.requestedBy}::uuid
          and r.result_summary->>'emergencyAuthorized' = 'true'
          and r.result_summary->>'emergencyTarget' = r.target_identifier
          and r.result_summary->>'emergencyFreezeGeneration' = ${String(freezeState.generation)}
          and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
            and fs.value::jsonb->>'active' = 'true'
            and fs.value::jsonb->>'generation' = ${String(freezeState.generation)}
            and fs.value::jsonb->>'requestId' = r.result_summary->>'emergencyRequestId')
          and exists (select 1 from backup_restores incident
            where incident.id = (r.result_summary->>'emergencyRequestId')::uuid
              and incident.kind = 'PRODUCTION' and incident.status = 'REQUESTED'
              and incident.requested_by = r.requested_by
              and incident.backup_job_id = r.backup_job_id
              and incident.result_summary #>> '{emergencyGrant,drillId}' = r.id::text
              and incident.result_summary #>> '{emergencyGrant,manifest}' = r.result_summary->>'emergencyManifest'
              and incident.result_summary #>> '{emergencyGrant,target}' = r.target_identifier
              and incident.result_summary #>> '{emergencyGrant,incident}' = r.result_summary->>'emergencyIncident'
              and incident.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(freezeState.generation)})
          and exists (select 1 from backup_jobs safety where safety.id::text = r.result_summary->>'emergencySafetyBackupId'
            and safety.operation = 'BACKUP' and safety.trigger = 'RECOVERY_SAFETY'
            and safety.type = (select source.type from backup_jobs source where source.id = r.backup_job_id)
            and safety.metadata->>'emergencyRestoreId' = (r.result_summary->>'emergencyRequestId')
            and safety.metadata->>'incident' = r.result_summary->>'emergencyIncident'
            and safety.metadata->>'freezeGeneration' = ${String(freezeState.generation)}
            and safety.status = 'COMPLETED' and safety.verification_status = 'VERIFIED' and safety.deleted_at is null)) as allowed
    `);
    if (result.rows[0]?.allowed === true) return;
  }
  throw new Error('RECOVERY_WRITE_FREEZE_ACTIVE');
}

async function executeVerifyJob(job: BackupJob, workerId: string): Promise<WorkerResult> {
  const freezeState = await getRecoveryFreezeState();
  if (freezeState.status === 'UNAVAILABLE') throw new Error('RECOVERY_FREEZE_STATE_UNAVAILABLE');
  await assertWorkerOperationAllowedDuringFreeze(job, freezeState.generation);
  const sourceJobId =
    job.metadata && typeof job.metadata === 'object' ? (job.metadata as Record<string, unknown>).sourceJobId : null;
  if (typeof sourceJobId !== 'string') throw new Error('Job verifikasi tidak memiliki sourceJobId.');
  const source = await getBackupJob(sourceJobId);
  if (!source) throw new Error('Backup sumber tidak ditemukan.');
  if (source.deletedAt) throw new Error('Backup sumber sudah dihapus.');
  if (source.status !== 'COMPLETED') throw new Error('Hanya backup COMPLETED yang dapat diverifikasi.');
  if (!source.manifestObjectKey) throw new Error('Backup sumber tidak memiliki manifest.');

  await transitionJob(job.id, 'VERIFYING', { stage: 'Memverifikasi ulang backup', workerId });
  const directory = await mkdtemp(join(tmpdir(), 'hafta-backup-verify-'));
  try {
    let verification: ArtifactVerification;
    try {
      verification = await verifyArtifacts(source, directory);
    } catch (error) {
      await assertWorkerOperationAllowedDuringFreeze(job, freezeState.generation);
      await recordVerification({
        jobId: source.id,
        status: 'FAILED',
        method: 'MANUAL_REVERIFY',
        details: { error: sanitizeBackupError(error) },
        checkedBy: job.requestedBy,
        leaseFence: { jobId: job.id, workerId },
      });
      await writeBackupAudit({
        action: 'backup.verification.failed',
        actorUserId: job.requestedBy,
        targetId: source.id,
        meta: { reference: source.reference, error: sanitizeBackupError(error) },
      });
      throw error;
    }
    await assertWorkerOperationAllowedDuringFreeze(job, freezeState.generation);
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
      leaseFence: { jobId: job.id, workerId },
    });
    await transitionJob(job.id, 'COMPLETED', { stage: 'Selesai', message: 'Verifikasi ulang berhasil.', workerId });
    await updateJob(job.id, { completedAt: new Date(), leaseOwner: null, leaseExpiresAt: null }, workerId);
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

async function executeTestRestoreJob(job: BackupJob, workerId: string): Promise<WorkerResult> {
  const metadata = (job.metadata ?? {}) as Record<string, unknown>;
  const currentFreezeState = await getRecoveryFreezeState();
  if (currentFreezeState.status === 'UNAVAILABLE') throw new Error('RECOVERY_FREEZE_STATE_UNAVAILABLE');
  const startGeneration = currentFreezeState.generation;
  const freezeActive = await isRecoveryWriteBlocked();
  const sourceJobId = metadata.sourceJobId;
  const restoreId = metadata.restoreId;
  if (typeof sourceJobId !== 'string' || typeof restoreId !== 'string') {
    throw new Error('Job uji pemulihan tidak lengkap.');
  }

  const db = getDb();
  const [, claim] = await db.batch([
    // Only one worker may decide whether an isolated drill can start at a time.
    db.execute(sql`select pg_advisory_xact_lock(119049324, 2)`),
    db.execute<{ reference: string; target_identifier: string | null }>(sql`
      update backup_restores r set status = 'RUNNING', started_at = now(), updated_at = now()
      where r.id = ${restoreId}::uuid and r.kind = 'TEST' and r.status = 'REQUESTED'
        and r.backup_job_id = ${sourceJobId}::uuid and r.requested_by = ${job.requestedBy}::uuid
        and not exists (select 1 from backup_restores other where other.kind = 'TEST' and other.status = 'RUNNING')
        and not exists (select 1 from backup_restores emergency where emergency.kind = 'PRODUCTION'
          and emergency.status = 'APPROVED' and emergency.result_summary->>'authorizationMode' = 'SINGLE_ADMIN_EMERGENCY'
          and string_to_array(emergency.result_summary->>'canonicalTarget', ' + ') && string_to_array(r.target_identifier, ' + '))
        and exists (select 1 from backup_jobs where id = ${job.id}::uuid and operation = 'TEST_RESTORE'
          and status = 'PROCESSING' and lease_owner = ${workerId} and lease_expires_at > now())
        and (not ${freezeActive}::boolean or (
          ${metadata.emergencyAuthorized === true}::boolean
          and ${Number(metadata.freezeGeneration) || -1}::int = ${currentFreezeState.status === 'ACTIVE' ? currentFreezeState.generation : -2}::int
          and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
            and fs.value::jsonb->>'active' = 'true'
            and fs.value::jsonb->>'generation' = ${String(currentFreezeState.status === 'ACTIVE' ? currentFreezeState.generation : -2)}
            and fs.value::jsonb->>'requestId' = r.result_summary->>'emergencyRequestId')
          and r.result_summary->>'emergencyAuthorized' = 'true'
          and r.result_summary->>'emergencyTarget' = r.target_identifier
          and r.result_summary->>'emergencyFreezeGeneration' = ${String(currentFreezeState.status === 'ACTIVE' ? currentFreezeState.generation : -2)}
          and r.result_summary->>'emergencyManifest' is not null
          and exists (select 1 from backup_restores incident
            where incident.id = (r.result_summary->>'emergencyRequestId')::uuid
              and incident.kind = 'PRODUCTION' and incident.status = 'REQUESTED'
              and incident.requested_by = r.requested_by
              and incident.backup_job_id = r.backup_job_id
              and incident.result_summary #>> '{emergencyGrant,drillId}' = r.id::text
              and incident.result_summary #>> '{emergencyGrant,manifest}' = r.result_summary->>'emergencyManifest'
              and incident.result_summary #>> '{emergencyGrant,target}' = r.target_identifier
              and incident.result_summary #>> '{emergencyGrant,incident}' = r.result_summary->>'emergencyIncident'
              and incident.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(currentFreezeState.status === 'ACTIVE' ? currentFreezeState.generation : -2)})
          and exists (select 1 from backup_jobs source where source.id = r.backup_job_id
            and source.manifest_checksum_sha256 = r.result_summary->>'emergencyManifest'
            and source.status = 'COMPLETED' and source.verification_status = 'VERIFIED'
            and source.deleted_at is null)
          and exists (select 1 from backup_jobs safety where safety.id::text = r.result_summary->>'emergencySafetyBackupId'
            and safety.operation = 'BACKUP' and safety.trigger = 'RECOVERY_SAFETY'
            and safety.type = (select source.type from backup_jobs source where source.id = r.backup_job_id)
            and safety.metadata->>'emergencyRestoreId' = (r.result_summary->>'emergencyRequestId')
            and safety.metadata->>'incident' = r.result_summary->>'emergencyIncident'
            and safety.metadata->>'freezeGeneration' = ${String(currentFreezeState.status === 'ACTIVE' ? currentFreezeState.generation : -2)}
            and safety.status = 'COMPLETED' and safety.verification_status = 'VERIFIED' and safety.deleted_at is null)
        ))
      returning reference, target_identifier
    `),
  ]);
  const [restore] = claim.rows;
  if (!restore) {
    await db.execute(sql`
      update backup_restores set status = 'FAILED', completed_at = now(), updated_at = now(),
        error_message = 'Uji pemulihan tidak memperoleh izin eksekusi atau target sedang digunakan.'
      where id = ${restoreId}::uuid and kind = 'TEST' and status = 'REQUESTED' and backup_job_id = ${sourceJobId}::uuid
        and requested_by = ${job.requestedBy}::uuid
        and exists (select 1 from backup_jobs where id = ${job.id}::uuid and lease_owner = ${workerId})
    `);
    throw new Error('Uji pemulihan tidak memperoleh izin eksekusi atau target sedang digunakan.');
  }

  let directory: string | undefined;
  const components: Record<string, unknown> = {};
  let candidateManifestChecksum: string | null = null;
  const assertLease = async () => {
          await assertWorkerOperationAllowedDuringFreeze(job, startGeneration);
    const current = await getBackupJob(job.id);
    if (current?.leaseOwner !== workerId || current.status !== 'PROCESSING' ||
        !current.leaseExpiresAt || current.leaseExpiresAt.getTime() <= Date.now()) {
      throw new Error('Lease uji pemulihan tidak berlaku.');
    }
  };
  const finish = async (status: 'COMPLETED' | 'FAILED', error: string | null) => {
    const result = await db.execute(sql`
      with finished as (
        update backup_restores set status = ${status}::backup_restore_status, completed_at = now(), updated_at = now(),
          error_message = ${error}, result_summary = coalesce(result_summary, '{}'::jsonb) ||
            jsonb_build_object('components', ${JSON.stringify(components)}::jsonb,
              'candidateManifestChecksum', ${status === 'COMPLETED' ? candidateManifestChecksum : null}::text,
              'partial', ${status === 'FAILED' && Object.keys(components).length > 0}::boolean)
        where id = ${restoreId}::uuid and kind = 'TEST' and status = 'RUNNING'
          and exists (select 1 from backup_jobs where id = ${job.id}::uuid and lease_owner = ${workerId})
        returning id
      ), audited as (
        insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
        select ${job.requestedBy}::uuid, ${status === 'COMPLETED' ? 'restore.completed' : 'restore.failed'},
          'backup_restore', id::text, jsonb_build_object('reference', ${restore.reference}::text, 'kind', 'TEST')
        from finished
      )
      select id from finished
    `);
    return result.rows.length > 0;
  };
  try {
    const source = await getBackupJob(sourceJobId);
    if (!source || source.operation !== 'BACKUP' || source.deletedAt || source.type !== job.type ||
        source.status !== 'COMPLETED' || source.verificationStatus !== 'VERIFIED') {
      throw new Error('Backup sumber harus selesai, terverifikasi, dan tersedia.');
    }
    const targets = resolveTestRestoreTargets(source.type);
    if (targets.identity !== restore.target_identifier) throw new Error('Target uji berubah sejak permintaan dibuat.');
    const requireEmpty = process.env.BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED === 'true' &&
      targets.identity === process.env.BACKUP_EMERGENCY_TARGET?.trim();
    if (requireEmpty && !(await isRecoveryWriteBlocked())) {
      throw new Error('Drill kandidat darurat hanya tersedia selama write freeze.');
    }
    if (requireEmpty && !source.manifestChecksumSha256) {
      throw new Error('Checksum manifest backup kandidat wajib tersedia.');
    }
    if (targets.documents) {
      await verifyTestRestoreR2Access(targets.documents);
      if (requireEmpty) {
        const objects = await listObjectsFrom(targets.documents.config, { maxKeys: 1 });
        if (objects.objects.length || objects.nextContinuationToken) throw new Error('Bucket kandidat pemulihan wajib kosong.');
      }
    }
    const manifest = await loadRecoverySourceManifest(source);

    directory = await mkdtemp(join(tmpdir(), 'hafta-test-restore-'));
    if (targets.databaseUrl) {
      const archive = manifest.archive;
      if (!archive || archive.objectKey !== source.archiveObjectKey) {
        throw new Error('Referensi arsip database tidak valid.');
      }
      const { path, inventory } = await prepareRecoveryArchive(archive, directory);
      await assertLease();
      await restoreArchiveToDatabase({
        archivePath: path,
        target: { databaseUrl: targets.databaseUrl, kind: 'ISOLATED_TEST' },
        // Test restores must never clean or overwrite a prior run's target.
        requireEmpty: true,
        strictEmpty: true,
      });
      components.database = { applied: true };
      components.database = { ...await verifyRecoveredSnapshot(targets.databaseUrl, manifest, inventory), applied: true };
    }
    if (targets.documents) {
      await assertLease();
      components.documents = await restoreDocumentObjects({
        manifest, target: targets.documents, restoreId, directory,
        resolveContentType: targets.databaseUrl
          ? (storageKey) => resolveRestoredDocumentMimeType(targets.databaseUrl!, storageKey)
          : undefined,
        beforeWrite: async () => {
          await assertLease();
          if (resolveTestRestoreTargets(source.type).identity !== targets.identity) {
            throw new Error('Identitas target berubah.');
          }
        },
        onVerified: (objectCount, totalBytes) => { components.documents = { objectCount, totalBytes, complete: false }; },
      });
    }
    if (targets.documents && targets.databaseUrl) {
      const keys = new Set(manifest.documents.inventory.map((entry) => entry.sourceKey));
      const references = await inspectRestoredDocumentReferences(targets.databaseUrl, keys);
      components.references = references;
      if (references.missingCount > 0) throw new Error('Referensi dokumen pada database hasil pemulihan tidak lengkap.');
    }

    await assertLease();
    if (requireEmpty) candidateManifestChecksum = source.manifestChecksumSha256;
    if (!(await finish('COMPLETED', null))) throw new Error('Hasil uji pemulihan tidak dapat dicatat.');
    await transitionJob(job.id, 'COMPLETED', { stage: 'Selesai', message: 'Uji pemulihan terisolasi berhasil.', workerId });
    await updateJob(job.id, { leaseOwner: null, leaseExpiresAt: null }, workerId);
    await notifyBackupOperators({
      title: `Uji pemulihan berhasil · ${restore.reference}`,
      message: `Uji pemulihan ${restore.reference} berhasil di target terisolasi.`,
      actionUrl: '/dashboard/backup-recovery?tab=recovery',
    });
    return { jobId: job.id, reference: restore.reference, status: 'COMPLETED', message: 'Uji pemulihan berhasil.' };
  } catch (error) {
    await finish('FAILED', sanitizeBackupError(error));
    throw error;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

async function executeRetentionJob(job: BackupJob, workerId: string): Promise<WorkerResult> {
  const freezeState = await getRecoveryFreezeState();
  if (freezeState.status === 'UNAVAILABLE') throw new Error('RECOVERY_FREEZE_STATE_UNAVAILABLE');
  const result = await applyRetentionPolicy({ dryRun: false, actorUserId: job.requestedBy,
    assertBeforeDelete: () => assertWorkerOperationAllowedDuringFreeze(job, freezeState.generation) });
  await assertWorkerOperationAllowedDuringFreeze(job, freezeState.generation);
  await transitionJob(job.id, 'COMPLETED', {
    stage: 'Selesai',
    message: `Retensi selesai: ${result.deleted} dihapus, ${result.failed} gagal.`,
    workerId,
  });
  await updateJob(job.id, {
    completedAt: new Date(),
    leaseOwner: null,
    leaseExpiresAt: null,
    metadata: { ...(job.metadata as Record<string, unknown> | null), retentionResult: result },
  }, workerId);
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
        return await executeVerifyJob(job, workerId);
      case 'TEST_RESTORE':
        return await executeTestRestoreJob(job, workerId);
      case 'RETENTION':
        return await executeRetentionJob(job, workerId);
      default:
        throw new Error(`Operasi backup "${job.operation}" belum didukung.`);
    }
  } catch (error) {
    enterBackupCleanupBudget();
    const latest = await getBackupJob(job.id);
    if (latest?.status === 'CANCEL_REQUESTED' && latest.leaseOwner === workerId &&
        latest.leaseExpiresAt && latest.leaseExpiresAt.getTime() > Date.now()) {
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
        leaseFence: { jobId: job.id, workerId },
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
      if (job.operation === 'BACKUP') await cleanupJobArtifacts(job.id);
      await notifyBackupOperators({
        title: job.operation === 'TEST_RESTORE' ? `Uji pemulihan gagal · ${job.reference}` : `Backup gagal · ${job.reference}`,
        message: `Pekerjaan ${job.reference} gagal (${code}). Periksa detail pada Backup & Recovery.`,
        actionUrl: job.operation === 'TEST_RESTORE' ? '/dashboard/backup-recovery?tab=recovery' : '/dashboard/backup-recovery?tab=history',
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

export async function processNextBackupJob(workerId: string, options: {
  claimSignal?: AbortSignal;
  allowedOperations?: readonly BackupJob['operation'][];
} = {}): Promise<WorkerResult | null> {
  if (options.claimSignal?.aborted) return null;
  const job = await claimNextJob(workerId, 300, options.allowedOperations);
  if (!job) return null;
  if (options.claimSignal?.aborted && job.status !== 'CANCEL_REQUESTED') {
    await returnUnstartedClaim(job.id, workerId);
    return null;
  }
  // A quarantine may activate between the initial claim check and this dispatch.
  // Leave the lease to expire; the explicit reconciliation step will terminalize it.
  if ((await getRecoveryQuarantineState()).status !== 'DISABLED') return null;
  if (!(await heartbeatJob(job.id, workerId))) return null;
  await mergeJobMetadata(job, { workerId, workerStartedAt: new Date().toISOString() }, workerId);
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
    void getRecoveryQuarantineState().then((state) => {
      if (state.status === 'DISABLED') return recordWorkerHeartbeat(workerId);
      return undefined;
    }).catch(() => undefined);
  }, 60_000);
  heartbeatTimer.unref?.();

  try {
    return await executeClaimedJob(job, workerId);
  } finally {
    clearInterval(heartbeatTimer);
  }
}
