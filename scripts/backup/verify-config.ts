/**
 * Read-only backup infrastructure readiness check.
 * Never prints credentials, connection strings, or object contents.
 */
import { loadBackupEnvironment } from './load-env';
import { neon } from '@neondatabase/serverless';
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
import { getPostgresClientVersion, verifyPgDumpReadiness, verifyPgDumpSchemaOnly } from '@/lib/backup/postgres';

type Check = { id: string; status: 'PASS' | 'FAIL' | 'BLOCKED' | 'INFO'; detail: string; testTarget?: boolean };

async function verifyOperationalDatabase(): Promise<{ database: string; role: string; host: string } | null> {
  const value = process.env.DATABASE_URL;
  if (!value || value !== value.trim() || /[\r\n"']/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname.endsWith('.neon.tech') ||
        !url.username || !url.password || url.searchParams.get('sslmode') !== 'require') return null;
    const sql = neon(value, { readOnly: true, fetchOptions: { signal: AbortSignal.timeout(8_000) } });
    const rows = await sql`select current_database() as database, current_user as role`;
    const database = rows[0]?.database;
    const role = rows[0]?.role;
    if (database !== 'hafta-fisioterapi-db' || role !== 'neondb_owner') return null;
    return { database, role, host: url.hostname.toLowerCase().replace(/-pooler(?=\.)/, '') };
  } catch {
    // Driver errors may contain endpoint or credential details.
    return null;
  }
}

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
  const operationalDatabase = await verifyOperationalDatabase();

  checks.push({
    id: 'DATABASE_URL',
    status: status.databaseConfigured && operationalDatabase ? 'PASS' : 'FAIL',
    detail: !status.databaseConfigured ? 'DATABASE_URL kosong.'
      : operationalDatabase ? 'Koneksi read-only dan identitas database operasional Hafta cocok.'
      : 'Koneksi read-only gagal atau identitas database/role bukan sumber operasional Hafta.',
  });
  checks.push({
    id: 'DIRECT_URL_FORMAT',
    status: directUrl ? 'PASS' : 'FAIL',
    detail: directUrl
      ? 'Format PostgreSQL valid; endpoint direct/unpooled dan mode TLS dapat dipakai.'
      : 'URL kosong/tidak valid, endpoint pooler, atau mode TLS tidak didukung.',
  });
  const directReadiness = directUrl ? await verifyPgDumpReadiness(directUrl) : null;
  checks.push({
    id: 'DIRECT_DATABASE_CONNECTION',
    status: directReadiness?.connection ? 'PASS' : directUrl ? 'FAIL' : 'BLOCKED',
    detail: directReadiness?.connection ? 'Koneksi langsung dengan TLS dan query read-only berhasil.'
      : directReadiness?.diagnostic ?? 'Tidak dijalankan karena URL direct tidak valid.',
  });
  const directHost = directUrl ? new URL(directUrl).hostname.toLowerCase().replace(/-pooler(?=\.)/, '') : null;
  const identityMatches = Boolean(directReadiness?.connection && operationalDatabase &&
    directReadiness.database === operationalDatabase.database && directReadiness.role === operationalDatabase.role &&
    directHost === operationalDatabase.host);
  checks.push({
    id: 'DATABASE_IDENTITY',
    status: identityMatches ? 'PASS' : directReadiness?.connection && operationalDatabase ? 'FAIL' : 'BLOCKED',
    detail: identityMatches ? 'Database, role, dan endpoint direct cocok dengan sumber aplikasi.'
      : directReadiness?.connection && operationalDatabase ? 'Identitas direct database tidak cocok dengan DATABASE_URL operasional Hafta.'
      : 'Identitas belum dibandingkan karena koneksi aplikasi atau direct belum lulus.',
  });
  const privilegesValid = Boolean(identityMatches && directReadiness?.missingSchemas === 0 &&
    directReadiness.missingTables === 0 && directReadiness.missingSequences === 0 && directReadiness.rlsTables === 0);
  checks.push({
    id: 'BACKUP_PRIVILEGE_PREFLIGHT',
    status: privilegesValid ? 'PASS' : identityMatches ? 'FAIL' : 'BLOCKED',
    detail: privilegesValid ? 'USAGE schema, SELECT table/sequence, dan pemeriksaan RLS lulus; ini belum membuktikan full data dump.'
      : directReadiness?.diagnostic ?? 'Pemeriksaan privilege belum dijalankan.',
  });
  const schemaReadiness = directUrl && identityMatches && privilegesValid
    ? await verifyPgDumpSchemaOnly(directUrl)
    : null;
  checks.push({
    id: 'PG_DUMP_SCHEMA_ONLY',
    status: schemaReadiness?.valid ? 'PASS' : schemaReadiness ? 'FAIL' : 'BLOCKED',
    detail: schemaReadiness?.valid ? 'pg_dump schema-only aktual lulus; kemampuan membaca seluruh data belum dibuktikan.'
      : schemaReadiness?.diagnostic ?? 'Schema-only preflight belum dijalankan.',
  });
  checks.push({
    id: 'PG_DUMP_FULL_DATA',
    status: 'INFO',
    detail: 'Belum terbukti oleh preflight. Hanya backup aktual COMPLETED/VERIFIED yang membuktikan full data dump.',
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
