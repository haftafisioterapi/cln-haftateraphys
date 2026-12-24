/**
 * Reconstruct the backup catalog directly from the backup bucket.
 *
 * This is deliberately independent of the application database: it lists
 * encrypted manifests, decrypts them with the configured keyring, verifies the
 * HMAC signature, and prints a catalog. No secrets or clinical data are output.
 *
 *   pnpm backup:catalog
 *   pnpm backup:catalog -- --json > catalog.json
 */
import { decryptBuffer } from '@/lib/backup/crypto';
import { requireBackupR2Config } from '@/lib/backup/config';
import { verifyManifestSignature, type BackupManifest } from '@/lib/backup/manifest';
import { getObjectFrom, iterateObjects } from '@/lib/storage/r2';

export async function runCatalogCommand() {
  const config = requireBackupR2Config();
  const asJson = process.argv.includes('--json');
  const entries: Record<string, unknown>[] = [];
  let invalid = 0;

  for await (const object of iterateObjects(config, 'manifests/')) {
    if (!object.key.endsWith('.json.enc')) continue;
    try {
      const response = await getObjectFrom(config, object.key);
      const payload = Buffer.from(await response.arrayBuffer());
      const manifest = JSON.parse(decryptBuffer(payload).toString('utf8')) as BackupManifest;
      const signature = verifyManifestSignature(manifest);
      if (!signature.valid) invalid += 1;
      entries.push({
        reference: manifest.backupId,
        jobId: manifest.jobId,
        type: manifest.backupType,
        createdAt: manifest.completedAt,
        recoveryPointAt: manifest.recoveryPointAt,
        formatVersion: manifest.backupFormatVersion,
        archive: manifest.archive
          ? {
              key: manifest.archive.objectKey,
              bytes: manifest.archive.encryptedBytes,
              sha256: manifest.archive.plaintextSha256,
            }
          : null,
        documents: manifest.documents.included
          ? {
              count: manifest.documents.objectCount,
              bytes: manifest.documents.totalBytes,
              checksum: manifest.documents.inventoryChecksum,
            }
          : null,
        verificationStatus: manifest.verificationStatus,
        signatureValid: signature.valid,
        manifestKey: object.key,
      });
    } catch {
      invalid += 1;
      entries.push({ manifestKey: object.key, error: 'manifest-unreadable-or-invalid' });
    }
  }

  entries.sort((a, b) => String(a.reference ?? '').localeCompare(String(b.reference ?? '')));

  if (asJson) {
    console.log(JSON.stringify({ generatedAt: new Date().toISOString(), invalid, entries }, null, 2));
    return;
  }

  console.log(`Backup catalog: ${entries.length} manifests, ${invalid} invalid.`);
  for (const entry of entries) {
    if (entry.error) {
      console.log(`INVALID ${entry.manifestKey} (${entry.error})`);
      continue;
    }
    console.log(
      `${entry.signatureValid ? 'OK ' : 'BAD'} ${entry.reference} ${entry.type} ${entry.createdAt} ` +
        `archive=${entry.archive ? `${(entry.archive as { bytes?: number }).bytes ?? '?'}B` : '-'} ` +
        `docs=${entry.documents ? ((entry.documents as { count?: number }).count ?? '?') : '-'}`,
    );
  }
  if (invalid > 0) process.exitCode = 2;
}

export function reportCatalogCommandError(error: unknown) {
  console.error(error instanceof Error ? error.message : 'Catalog reconstruction failed.');
  process.exitCode = 1;
}
