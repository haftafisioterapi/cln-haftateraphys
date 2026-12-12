/**
 * Read-only backup infrastructure readiness check.
 * Never prints credentials, connection strings, or object contents.
 */
import { listObjectsFrom } from '@/lib/storage/r2';
import {
  getBackupConfigStatus,
  getDirectDatabaseUrl,
  readBackupR2Config,
  readDocumentR2Config,
} from '@/lib/backup/config';
import { getPostgresClientVersion } from '@/lib/backup/postgres';

type Check = { id: string; status: 'PASS' | 'FAIL' | 'BLOCKED' | 'INFO'; detail: string };

async function main() {
  const checks: Check[] = [];
  const status = getBackupConfigStatus();
  const directUrl = getDirectDatabaseUrl();
  const backupR2 = (() => {
    try {
      return readBackupR2Config();
    } catch {
      return null;
    }
  })();
  const documentR2 = (() => {
    try {
      return readDocumentR2Config();
    } catch {
      return null;
    }
  })();

  checks.push({
    id: 'DATABASE_URL',
    status: status.databaseConfigured ? 'PASS' : 'FAIL',
    detail: status.databaseConfigured ? 'Database aplikasi dikonfigurasi.' : 'DATABASE_URL kosong.',
  });
  checks.push({
    id: 'DIRECT_URL',
    status: status.directDatabaseConfigured ? 'PASS' : 'BLOCKED',
    detail: directUrl
      ? 'Format URL langsung valid. Koneksi dan izin pg_dump belum diuji.'
      : 'URL langsung kosong atau tidak valid. Gunakan DIRECT_URL dengan endpoint unpooled dan TLS.',
  });
  checks.push({
    id: 'BACKUP_R2',
    status: status.backupStorageConfigured ? 'PASS' : 'BLOCKED',
    detail: status.backupStorageConfigured
      ? `Bucket backup terkonfigurasi (${backupR2?.bucket ?? 'unknown'}).`
      : 'BACKUP_R2_* belum lengkap, tidak valid, atau memakai bucket/kredensial dokumen.',
  });
  checks.push({
    id: 'DOCUMENT_R2',
    status: status.documentStorageConfigured ? 'PASS' : 'BLOCKED',
    detail: status.documentStorageConfigured
      ? `Bucket dokumen terkonfigurasi (${documentR2?.bucket ?? 'unknown'}).`
      : 'R2_* dokumen belum lengkap.',
  });
  checks.push({
    id: 'ENCRYPTION',
    status: status.encryptionConfigured ? 'PASS' : 'BLOCKED',
    detail: status.encryptionConfigured
      ? `Keyring tersedia. Current key id: ${status.currentEncryptionKeyId}. Total key: ${status.encryptionKeyIds.length}.`
      : 'BACKUP_ENCRYPTION_KEY belum valid.',
  });
  checks.push({
    id: 'WORKER_DISPATCH',
    status: status.workerConfigured ? 'PASS' : 'INFO',
    detail: status.workerConfigured
      ? 'BACKUP_WORKER_URL dan auth secret terkonfigurasi.'
      : 'Dispatch HTTP belum dikonfigurasi. Worker CLI dapat memproses antrean tanpa dispatch HTTP.',
  });

  for (const tool of ['pg_dump', 'pg_restore'] as const) {
    const version = await getPostgresClientVersion(tool);
    checks.push({
      id: tool.toUpperCase(),
      status: version ? 'PASS' : 'BLOCKED',
      detail: version ?? `${tool} tidak ditemukan pada PATH.`,
    });
  }

  if (backupR2) {
    try {
      const page = await listObjectsFrom(backupR2, { maxKeys: 1, signal: AbortSignal.timeout(8_000) });
      checks.push({
        id: 'BACKUP_BUCKET_ACCESS',
        status: 'PASS',
        detail: `ListObjectsV2 berhasil; ${page.objects.length} objek pada halaman pertama.`,
      });
    } catch {
      checks.push({
        id: 'BACKUP_BUCKET_ACCESS',
        status: 'FAIL',
        detail: 'Bucket backup tidak dapat diakses dengan kredensial saat ini.',
      });
    }
  }

  for (const check of checks) {
    console.log(`${check.status.padEnd(7)} ${check.id.padEnd(22)} ${check.detail}`);
  }
  const required = checks.filter((check) => check.status !== 'INFO');
  const failed = required.filter((check) => check.status !== 'PASS').length;
  console.log(`\n${required.length - failed}/${required.length} pemeriksaan wajib PASS.`);
  if (failed > 0) process.exitCode = 2;
}

main().catch(() => {
  console.error('Pemeriksaan konfigurasi backup gagal.');
  process.exitCode = 1;
});
