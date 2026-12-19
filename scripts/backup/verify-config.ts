/**
 * Read-only backup infrastructure readiness check.
 * Never prints credentials, connection strings, or object contents.
 */
import { loadBackupEnvironment } from './load-env';
import { listObjectsFrom } from '@/lib/storage/r2';
import {
  getBackupConfigStatus,
  getDirectDatabaseUrl,
  readBackupR2Config,
  readDocumentR2Config,
  checkTestRestoreTargets,
  getProductionRecoveryPolicy,
} from '@/lib/backup/config';
import { RECOVERY_SOURCE_LABEL, TEST_RESTORE_TARGET_LABEL } from '@/lib/backup/readiness';
import { getPostgresClientVersion } from '@/lib/backup/postgres';

type Check = { id: string; status: 'PASS' | 'FAIL' | 'BLOCKED' | 'INFO'; detail: string; testTarget?: boolean };

async function main() {
  loadBackupEnvironment();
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
      : status.encryptionStatus === 'AVAILABLE' ? 'Keyring tersedia.' : RECOVERY_SOURCE_LABEL[status.encryptionStatus],
  });
  checks.push({
    id: 'WORKER_DISPATCH',
    status: status.workerConfigured ? 'PASS' : 'INFO',
    detail: status.workerConfigured
      ? 'BACKUP_WORKER_URL dan auth secret terkonfigurasi.'
      : 'Dispatch HTTP belum dikonfigurasi. Worker CLI dapat memproses antrean tanpa dispatch HTTP.',
  });

  for (const tool of ['pg_dump', 'pg_restore', 'psql'] as const) {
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

  if (documentR2) {
    try {
      const page = await listObjectsFrom(documentR2, { maxKeys: 100, signal: AbortSignal.timeout(8_000) });
      const count = page.objects.filter(({ key }) => !key.startsWith('_system-checks/') && !key.startsWith('backups/')).length;
      checks.push({
        id: 'SOURCE_DOCUMENT_ACCESS', status: 'PASS',
        detail: `ListObjectsV2 pada sumber dokumen berhasil; ${count} objek yang memenuhi filter di halaman pertama${page.isTruncated ? ' (daftar berlanjut)' : ''}.`,
      });
    } catch {
      checks.push({ id: 'SOURCE_DOCUMENT_ACCESS', status: 'FAIL', detail: 'Bucket sumber dokumen tidak dapat diakses.' });
    }
  }
  const testTargets = await checkTestRestoreTargets();
  if (testTargets.DATABASE === 'DISABLED') {
    checks.push({ id: 'TEST_RESTORE', status: 'INFO', detail: TEST_RESTORE_TARGET_LABEL.DISABLED });
  } else {
    const targetNames = {
      DATABASE: 'TEST_DATABASE_TARGET', DOCUMENTS: 'TEST_DOCUMENT_TARGET', FULL_SYSTEM: 'TEST_FULL_SYSTEM_TARGETS',
    } as const;
    for (const type of ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const) {
      const code = testTargets[type];
      checks.push({
        id: targetNames[type], status: code === 'READY' ? 'PASS' : 'BLOCKED', testTarget: true,
        detail: code !== 'READY' ? `${code} · ${TEST_RESTORE_TARGET_LABEL[code]}`
          : type === 'DATABASE' ? 'Allowlist database cocok. Akses tulis belum diuji.'
          : 'Listing bucket uji berhasil. Listing kedua bucket operasional ditolak. Akses tulis belum diuji.',
      });
    }
  }
  if (getProductionRecoveryPolicy() === 'UNAVAILABLE') {
    checks.push({ id: 'RECOVERY_POLICY', status: 'BLOCKED', detail: 'Kebijakan pemulihan produksi tidak didukung.' });
  }

  for (const check of checks) {
    console.log(`${check.status.padEnd(7)} ${check.id.padEnd(22)} ${check.detail}`);
  }
  const required = checks.filter((check) => !check.testTarget && check.status !== 'INFO');
  const failed = required.filter((check) => check.status !== 'PASS').length;
  console.log(`\n${required.length - failed}/${required.length} pemeriksaan wajib PASS.`);
  if (failed > 0 || checks.some((check) => check.testTarget && check.status === 'BLOCKED')) process.exitCode = 2;
}

main().catch(() => {
  console.error('Pemeriksaan konfigurasi backup gagal.');
  process.exitCode = 1;
});
