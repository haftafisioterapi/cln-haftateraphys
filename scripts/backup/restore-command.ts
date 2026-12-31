/** Offline verification and isolated recovery from the R2 catalog. */
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BACKUP_FORMAT_VERSION, BACKUP_RPO_HOURS, requireBackupR2Config, resolveTestRestoreTargets, verifyTestRestoreR2Access,
} from '@/lib/backup/config';
import { decryptBuffer } from '@/lib/backup/crypto';
import { restoreDocumentObjects, verifyApplicationReadyDocumentObjects, verifyDocumentObjects } from '@/lib/backup/documents';
import { verifyManifestSignature, type BackupManifest } from '@/lib/backup/manifest';
import { inspectOfflineDatabaseInventory, restoreArchiveToDatabase } from '@/lib/backup/postgres';
import { inspectRestoredDocumentReferences, listRestoredApplicationDocumentReferences, prepareRecoveryArchive,
  resolveRestoredDocumentMimeType, resolveRestoredDocumentOwner, verifyRecoveredSnapshot } from '@/lib/backup/restore';
import { downloadBackupObjectToBuffer } from '@/lib/backup/storage';
import { activateExternalRecoveryQuarantine, canonicalRecoveryDatabaseIdentity, persistVerifiedApplicationRecoveryMarker,
  updateExternalRecoveryQuarantinePhase } from '@/lib/backup/recovery-quarantine';
import { iterateObjects, listObjectsFrom } from '@/lib/storage/r2';
import { evaluateRecoveryPointRpo } from '@/lib/backup/readiness';
import type { RecoveryPurpose } from '@/lib/backup/recovery-rpo';
import {
  assertOfflineDatabaseTarget, requireOfflineExecutionAuthorization, resolveOfflineR2Target,
  assertOfflineBucketEmpty, assertOfflineDatabaseInventoryEmpty, verifyOfflineR2Scope, assertDocumentRestoreMode,
  type OfflineR2Target, type OfflineRecoveryPolicy,
} from '@/lib/backup/offline-policy';

const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
type RestoreTargets = { databaseUrl: string | null; documents: OfflineR2Target | null; identity: string };

function arg(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

async function findManifest(reference: string) {
  const config = requireBackupR2Config();
  let selected: { manifest: BackupManifest; attempt: number } | undefined;
  for await (const object of iterateObjects(config, 'manifests/')) {
    const match = new RegExp(`/manifest-${reference}(?:\\.attempt-([2-9]|[1-9][0-9]+))?\\.json\\.enc$`).exec(object.key);
    if (!match) continue;
    if (object.size > MAX_MANIFEST_BYTES) throw new Error('Ukuran manifest melebihi batas CLI.');
    const payload = await downloadBackupObjectToBuffer(object.key);
    if (payload.length > MAX_MANIFEST_BYTES) throw new Error('Ukuran manifest melebihi batas CLI.');
    const manifest = JSON.parse(decryptBuffer(payload).toString('utf8')) as BackupManifest;
    const attempt = Number(match[1] ?? 1);
    if (manifest.backupId !== reference || manifest.verificationStatus !== 'VERIFIED' || !verifyManifestSignature(manifest).valid) continue;
    if (!selected || attempt > selected.attempt) selected = { manifest, attempt };
    else if (attempt === selected.attempt) throw new Error('Referensi manifest ambigu.');
  }
  const manifest = selected?.manifest;
  if (!manifest || manifest.operation !== 'BACKUP' || manifest.backupFormatVersion !== BACKUP_FORMAT_VERSION ||
      !['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'].includes(manifest.backupType) ||
      manifest.database?.included !== (manifest.backupType !== 'DOCUMENTS') ||
      manifest.documents?.included !== (manifest.backupType !== 'DATABASE') ||
      Boolean(manifest.archive) !== manifest.database.included) {
    throw new Error('Manifest backup terverifikasi tidak tersedia.');
  }
  return manifest;
}

export async function runRestoreCommand(offlinePolicy: OfflineRecoveryPolicy | null = null) {
  const applicationReady = process.argv.includes('--application-ready');
  const emergencyDisasterRecovery = process.argv.includes('--emergency-disaster-recovery');
  if (emergencyDisasterRecovery && (!applicationReady || !offlinePolicy)) {
    throw new Error('Emergency stale-RPO handling is available only for an authorized offline application-ready recovery.');
  }
  if (applicationReady && (!offlinePolicy || !process.env.RECOVERY_QUARANTINE_FILE)) {
    throw new Error('Application-ready recovery requires the explicit offline policy and external maintenance quarantine.');
  }
  assertDocumentRestoreMode({ applicationReady, offline: Boolean(offlinePolicy), policyMode: offlinePolicy?.documentDestinationMode });
  if (process.argv.includes('--offline-preflight-targets')) {
    if (!offlinePolicy) throw new Error('Target preflight requires explicit offline mode.');
    const databaseUrl = process.env.OFFLINE_RECOVERY_DATABASE_URL;
    if (!databaseUrl) throw new Error('Offline database target is missing.');
    const databaseIdentity = assertOfflineDatabaseTarget(databaseUrl, offlinePolicy);
    const target = resolveOfflineR2Target(offlinePolicy);
    const [databaseInventory, scope] = await Promise.all([
      inspectOfflineDatabaseInventory(databaseUrl, (value) => assertOfflineDatabaseTarget(value, offlinePolicy)),
      verifyOfflineR2Scope(target, offlinePolicy),
    ]);
    assertOfflineDatabaseInventoryEmpty(databaseInventory);
    const bucket = await listObjectsFrom(target.config, { maxKeys: 1, redirect: 'error' });
      assertOfflineBucketEmpty(bucket.objects.length, bucket.isTruncated || Boolean(bucket.nextContinuationToken));
    console.log(`Offline recovery target preflight PASS: ${databaseIdentity} + ${target.identity}; database and bucket empty; protected R2 identities denied=${scope.protectedChecks}.`);
    return;
  }
  const reference = arg('--reference');
  const decryptTo = arg('--decrypt-to');
  const execute = process.argv.includes('--execute');
  if (!reference || !/^BKP-\d{8}-[A-Z0-9]{6}$/.test(reference)) throw new Error('Gunakan --reference BKP-...');
  if (process.argv.includes('--target') || (execute && decryptTo)) throw new Error('Gunakan konfigurasi target uji.');
  const manifest = await findManifest(reference);
  assertDocumentRestoreMode({ applicationReady, offline: Boolean(offlinePolicy),
    policyMode: offlinePolicy?.documentDestinationMode, backupType: manifest.backupType });
  const recoveryPurpose: RecoveryPurpose = emergencyDisasterRecovery
    ? 'EMERGENCY_DISASTER_RECOVERY' : 'PLANNED_CUTOVER';
  if (applicationReady) {
    const recoveryPointAt = manifest.recoveryPointAt && Number.isFinite(Date.parse(manifest.recoveryPointAt))
      ? new Date(manifest.recoveryPointAt) : null;
    const rpo = evaluateRecoveryPointRpo({ recoveryPointAt, now: new Date(), rpoHours: BACKUP_RPO_HOURS,
      acceptEmergencyException: emergencyDisasterRecovery });
    if (rpo.code === 'RECOVERY_POINT_MISSING' || rpo.code === 'RECOVERY_POINT_FUTURE' ||
        (rpo.code === 'RPO_EXCEEDED' && recoveryPurpose === 'PLANNED_CUTOVER')) {
      throw new Error(`Application-ready restore rejected recovery point policy: ${rpo.code}.`);
    }
  }
  let offlineTargetIdentity: string | null = null;
  let targets: RestoreTargets | null = null;
  if (execute && offlinePolicy) {
    const databaseUrl = manifest.backupType === 'DOCUMENTS' ? null : process.env.OFFLINE_RECOVERY_DATABASE_URL ?? null;
    const databaseIdentity = databaseUrl ? assertOfflineDatabaseTarget(databaseUrl, offlinePolicy) : null;
    const documents = manifest.backupType === 'DATABASE' ? null : resolveOfflineR2Target(offlinePolicy);
    offlineTargetIdentity = [databaseIdentity, documents?.identity].filter(Boolean).join(' + ');
    requireOfflineExecutionAuthorization({
      execute,
      authorize: process.argv.includes('--authorize-offline-execution'),
      incident: arg('--incident'),
      backup: arg('--confirm-backup'),
      target: arg('--confirm-target'),
      expectedBackup: reference,
      expectedTarget: offlineTargetIdentity,
    });
    if (databaseUrl) {
      const inventory = await inspectOfflineDatabaseInventory(databaseUrl,
        (value) => assertOfflineDatabaseTarget(value, offlinePolicy));
      assertOfflineDatabaseInventoryEmpty(inventory);
    }
    if (documents) {
      await verifyOfflineR2Scope(documents, offlinePolicy);
      const objects = await listObjectsFrom(documents.config, { maxKeys: 1, redirect: 'error' });
      assertOfflineBucketEmpty(objects.objects.length, objects.isTruncated || Boolean(objects.nextContinuationToken));
    }
    targets = {
      databaseUrl,
      documents,
      identity: offlineTargetIdentity,
    };
  } else if (execute) {
    targets = resolveTestRestoreTargets(manifest.backupType);
  }
  if (targets) {
    if (!offlinePolicy && (!/^[A-Za-z0-9-]{8,80}$/.test(arg('--incident') ?? '') ||
        arg('--confirm-backup') !== reference || arg('--confirm-target') !== targets.identity)) {
      throw new Error('Isikan ID insiden, konfirmasi backup, dan identitas target terisolasi.');
    }
    if (targets.documents && !offlinePolicy) {
      const onlineTargets = resolveTestRestoreTargets(manifest.backupType);
      if (!onlineTargets.documents || onlineTargets.documents.identity !== targets.documents.identity) {
        throw new Error('Target pemulihan berubah saat preflight.');
      }
      await verifyTestRestoreR2Access(onlineTargets.documents);
      const objects = await listObjectsFrom(targets.documents.config, { maxKeys: 1 });
      if (objects.objects.length || objects.nextContinuationToken) throw new Error('Bucket target wajib kosong.');
    }
    if (targets.databaseUrl && !manifest.database.snapshot) throw new Error('Bukti ekuivalensi snapshot tidak tersedia.');
  }
  const directory = await mkdtemp(join(tmpdir(), 'hafta-offline-restore-'));
  const restoreId = randomUUID();
  const operationReference = arg('--incident');
  let quarantineRecord: Awaited<ReturnType<typeof activateExternalRecoveryQuarantine>> | null = null;
  let documentMetadataFidelity: string | null = null;
  let applicationStorageResolution = 'NOT_ASSESSED';
  let snapshotEquivalenceVerified = false;
  let documentInventoryFingerprint: string | null = null;
  let restoredDocumentCount = 0;
  let restoredDocumentBytes = 0;
  try {
    const archive = manifest.archive ? await prepareRecoveryArchive(manifest.archive, directory) : null;
    if (decryptTo) {
      if (!archive) throw new Error('Arsip database tidak tersedia.');
      await copyFile(archive.path, decryptTo, constants.COPYFILE_EXCL);
    }
    if (manifest.documents.included) {
      const verified = await verifyDocumentObjects({ inventory: manifest.documents.inventory });
      if (verified.failed.length || verified.checked !== manifest.documents.objectCount) {
        throw new Error('Inventaris dokumen tidak terverifikasi.');
      }
    }
    if (!targets) {
      console.log(`Bukti backup ${reference} (${manifest.backupType}) terverifikasi. Recovery point ${manifest.recoveryPointAt}.`);
      return;
    }
    if (targets.databaseUrl && archive) {
      const validateTarget = offlinePolicy
        ? (databaseUrl: string) => assertOfflineDatabaseTarget(databaseUrl, offlinePolicy)
        : undefined;
      if (applicationReady && offlinePolicy && targets.documents && operationReference) {
        const databaseIdentity = assertOfflineDatabaseTarget(targets.databaseUrl, offlinePolicy);
        const r2Identity = resolveOfflineR2Target(offlinePolicy).identity;
        quarantineRecord = await activateExternalRecoveryQuarantine({
          path: process.env.RECOVERY_QUARANTINE_FILE!, operationReference, restoreId,
          backupReference: reference, databaseIdentity, r2Identity,
          recoveryPoint: {
            capturedAt: manifest.recoveryPointAt!, policyHours: BACKUP_RPO_HOURS, purpose: recoveryPurpose,
          },
        });
      }
      await restoreArchiveToDatabase({
        archivePath: archive.path,
        target: { databaseUrl: targets.databaseUrl, kind: offlinePolicy ? 'OFFLINE_ISOLATED' : 'ISOLATED_TEST' },
        requireEmpty: true,
        strictEmpty: Boolean(offlinePolicy),
        validateTarget,
      });
      const checked = await verifyRecoveredSnapshot(targets.databaseUrl, manifest, archive.inventory, validateTarget);
      if (!checked.snapshotEquivalenceVerified) throw new Error('Ekuivalensi snapshot belum terverifikasi.');
      snapshotEquivalenceVerified = true;
    }
    if (targets.documents) {
      const result = await restoreDocumentObjects({
        manifest, directory, target: targets.documents, restoreId,
        destinationMode: applicationReady ? 'APPLICATION_READY' : 'ISOLATED_PREFIX',
        authorizeApplicationReady: applicationReady ? async (inventory) => {
          if (!offlinePolicy || !targets?.databaseUrl || !targets.documents ||
              assertOfflineDatabaseTarget(targets.databaseUrl, offlinePolicy) !== offlinePolicy.database.target ||
              resolveOfflineR2Target(offlinePolicy).identity !== targets.documents.identity) return false;
          const bucket = await listObjectsFrom(targets.documents.config, { maxKeys: 1, redirect: 'error' });
          if (bucket.objects.length !== 0 || bucket.isTruncated || bucket.nextContinuationToken) return false;
          const references = await listRestoredApplicationDocumentReferences(targets.databaseUrl,
            (databaseUrl) => assertOfflineDatabaseTarget(databaseUrl, offlinePolicy));
          const byKey = new Map(references.map((reference) => [reference.storageKey, reference]));
          if (byKey.size !== inventory.length || references.length !== inventory.length) return false;
          return inventory.every((entry) => {
            const reference = byKey.get(entry.sourceKey);
            return Boolean(reference && reference.sizeBytes === entry.sizeBytes &&
              (!entry.contentType || entry.contentType === 'application/octet-stream' ||
                entry.contentType.toLowerCase() === reference.contentType.toLowerCase()));
          });
        } : undefined,
        resolveDocumentOwner: applicationReady && targets.databaseUrl
          ? (storageKey) => resolveRestoredDocumentOwner(
              targets!.databaseUrl!, storageKey,
              offlinePolicy ? (databaseUrl) => assertOfflineDatabaseTarget(databaseUrl, offlinePolicy) : undefined,
            )
          : undefined,
        resolveContentType: targets.databaseUrl
          ? (storageKey) => resolveRestoredDocumentMimeType(
              targets!.databaseUrl!, storageKey,
              offlinePolicy ? (databaseUrl) => assertOfflineDatabaseTarget(databaseUrl, offlinePolicy) : undefined,
            )
          : undefined,
        resolveActiveTarget: offlinePolicy ? () => resolveOfflineR2Target(offlinePolicy) : undefined,
        beforeWrite: async () => {
          const activeIdentity = offlinePolicy
            ? [targets.databaseUrl ? assertOfflineDatabaseTarget(targets.databaseUrl, offlinePolicy) : null,
              targets.documents ? resolveOfflineR2Target(offlinePolicy).identity : null].filter(Boolean).join(' + ')
            : resolveTestRestoreTargets(manifest.backupType).identity;
          if (activeIdentity !== targets.identity) {
            throw new Error('Identitas target berubah.');
          }
        },
      });
      if (!result.complete || !result.checksumVerified || !result.bytesVerified || !result.objectMetadataVerified) {
        throw new Error('Integritas bytes atau metadata dokumen belum terverifikasi.');
      }
      documentMetadataFidelity = result.metadataFidelity;
      restoredDocumentCount = result.objectCount;
      restoredDocumentBytes = result.totalBytes;
      documentInventoryFingerprint = createHash('sha256').update(JSON.stringify(
        manifest.documents.inventory.map((entry) => ({
          sourceKey: entry.sourceKey, sizeBytes: entry.sizeBytes, sha256: entry.sha256,
          contentType: entry.contentType ?? null,
        })).sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)),
      )).digest('hex');
      if (targets.databaseUrl) {
        const validateTarget = offlinePolicy
          ? (databaseUrl: string) => assertOfflineDatabaseTarget(databaseUrl, offlinePolicy)
          : undefined;
        if (applicationReady) {
          const references = await listRestoredApplicationDocumentReferences(targets.databaseUrl, validateTarget);
          const mapping = await verifyApplicationReadyDocumentObjects({
            target: targets.documents,
            inventory: manifest.documents.inventory,
            databaseReferences: references,
          });
          if (mapping.failed || mapping.missingReferences || mapping.orphanObjects ||
              mapping.checked !== manifest.documents.objectCount) {
            throw new Error('Pemetaan objek application-ready belum terverifikasi.');
          }
          applicationStorageResolution = 'VERIFIED';
        } else {
          const keys = new Set(manifest.documents.inventory.map((entry) => entry.sourceKey));
          const refs = await inspectRestoredDocumentReferences(targets.databaseUrl, keys, validateTarget);
          if (refs.missingCount) throw new Error('Referensi dokumen tidak lengkap.');
        }
      }
    }
    if (applicationReady && offlinePolicy && targets.databaseUrl && targets.documents && quarantineRecord && operationReference) {
      if (!snapshotEquivalenceVerified || !documentInventoryFingerprint ||
          restoredDocumentCount !== manifest.documents.objectCount ||
          restoredDocumentBytes !== manifest.documents.totalBytes) {
        throw new Error('Raw database/document verification evidence is incomplete.');
      }
      const databaseIdentity = canonicalRecoveryDatabaseIdentity(targets.databaseUrl);
      const r2Identity = resolveOfflineR2Target(offlinePolicy).identity;
      await persistVerifiedApplicationRecoveryMarker({
        databaseUrl: targets.databaseUrl, databaseIdentity, r2Identity, operationReference,
        restoreId, backupReference: reference,
        snapshotFingerprint: manifest.database.snapshot
          ? createHash('sha256').update(JSON.stringify(manifest.database.snapshot)).digest('hex')
          : '',
        documentInventoryFingerprint,
        documentCount: restoredDocumentCount,
        documentTotalBytes: restoredDocumentBytes,
        recoveryPoint: quarantineRecord.recoveryPoint!,
        validateTarget: (databaseUrl) => assertOfflineDatabaseTarget(databaseUrl, offlinePolicy),
      });
      await updateExternalRecoveryQuarantinePhase({
        path: process.env.RECOVERY_QUARANTINE_FILE!, operationReference, restoreId, phase: 'SNAPSHOT_VERIFIED',
      });
    }
    console.log(`Restore terisolasi terverifikasi. ID ${restoreId}, backup ${reference}, tipe ${manifest.backupType}, destination=${applicationReady ? 'APPLICATION_READY' : 'ISOLATED_PREFIX'}, applicationStorageResolution=${applicationStorageResolution}; documentMetadata=${documentMetadataFidelity ?? 'not-applicable'}.`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function reportRestoreCommandError() {
  console.error('Pemulihan offline tidak selesai. Periksa konfigurasi, integritas backup, dan bukti verifikasi. Pertahankan freeze.');
  process.exitCode = 1;
}
