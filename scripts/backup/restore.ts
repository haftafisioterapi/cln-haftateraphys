/**
 * Emergency offline restore helper — does not require the Hafta dashboard.
 *
 *   pnpm backup:restore -- --reference BKP-... --decrypt-to ./restore.dump
 *   pnpm backup:restore -- --reference BKP-... --target <isolated-url> --execute
 *
 * Requires: BACKUP_R2_* credentials and BACKUP_ENCRYPTION_KEY(S) available on
 * the operator machine. Never paste keys or signed URLs into logs/tickets.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireBackupR2Config } from '@/lib/backup/config';
import { decryptBuffer, decryptFile, sha256File } from '@/lib/backup/crypto';
import { verifyManifestSignature, type BackupManifest } from '@/lib/backup/manifest';
import { listArchive, restoreArchiveToDatabase } from '@/lib/backup/postgres';
import { downloadBackupObjectToFile } from '@/lib/backup/storage';
import { getObjectFrom, iterateObjects } from '@/lib/storage/r2';

function arg(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

async function findManifest(reference: string): Promise<{ manifest: BackupManifest }> {
  const config = requireBackupR2Config();
  for await (const object of iterateObjects(config, 'manifests/')) {
    if (!object.key.endsWith('.json.enc')) continue;
    const response = await getObjectFrom(config, object.key);
    const payload = Buffer.from(await response.arrayBuffer());
    const manifest = JSON.parse(decryptBuffer(payload).toString('utf8')) as BackupManifest;
    if (manifest.backupId !== reference) continue;
    const verification = verifyManifestSignature(manifest);
    if (!verification.valid) {
      throw new Error(`Signature manifest tidak valid: ${verification.reason ?? 'unknown'}`);
    }
    return { manifest };
  }
  throw new Error(`Manifest untuk ${reference} tidak ditemukan.`);
}

async function main() {
  const reference = arg('--reference');
  const decryptTo = arg('--decrypt-to');
  const target = arg('--target');
  const execute = process.argv.includes('--execute');
  if (!reference) throw new Error('Gunakan --reference BKP-...');

  const { manifest } = await findManifest(reference);
  if (!manifest.archive) throw new Error('Backup ini tidak memiliki arsip database.');
  console.log(
    `Manifest OK: ${manifest.backupId} (${manifest.backupType}), ` +
      `recovery point ${manifest.recoveryPointAt}, ${manifest.archive.encryptedBytes} bytes.`,
  );

  const directory = await mkdtemp(join(tmpdir(), 'hafta-offline-restore-'));
  try {
    const encryptedPath = join(directory, 'archive.enc');
    await downloadBackupObjectToFile({
      key: manifest.archive.objectKey,
      filePath: encryptedPath,
    });
    const encrypted = await sha256File(encryptedPath);
    if (encrypted.sha256 !== manifest.archive.encryptedSha256) {
      throw new Error('Checksum arsip terenkripsi tidak cocok dengan manifest.');
    }

    const output = decryptTo ?? join(directory, 'archive.dump');
    await decryptFile(encryptedPath, output);
    const plain = await sha256File(output);
    if (plain.sha256 !== manifest.archive.plaintextSha256) {
      throw new Error('Checksum arsip database tidak cocok dengan manifest.');
    }
    const listed = await listArchive({ archivePath: output });
    console.log(`Arsip valid: ${listed.objectCount} objek, ${listed.tableCount} tabel.`);

    if (!execute) {
      console.log(
        decryptTo
          ? `Arsip terdekripsi: ${decryptTo}`
          : 'Dry-run selesai. Tambahkan --decrypt-to <file> atau --target <url> --execute.',
      );
      return;
    }

    if (!target) throw new Error('--execute membutuhkan --target <database-url>.');
    if (target === process.env.DATABASE_URL || target === process.env.DIRECT_URL) {
      throw new Error('Target restore identik dengan database aplikasi. Gunakan database baru/terisolasi.');
    }
    await restoreArchiveToDatabase({
      archivePath: output,
      target: { databaseUrl: target, kind: 'ISOLATED_TEST' },
    });
    console.log('Restore selesai. Jalankan verifikasi tabel/constraint sebelum cutover.');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Restore gagal.');
  process.exitCode = 1;
});
