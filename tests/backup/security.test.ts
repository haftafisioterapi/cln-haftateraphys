import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertIsolatedRestoreTarget,
  buildPostgresConnectionEnvironment,
  describeDatabaseTarget,
  parsePostgresConnection,
  safePgDumpErrorSummary,
  selectCompatiblePostgresToolchain,
} from '@/lib/backup/postgres';
import { classifyBackupError, sanitizeBackupError } from '@/lib/backup/errors';
import { hasPermission } from '@/lib/permissions/policy';
import { PERMISSIONS } from '@/lib/permissions/constants';
import { canAccessDashboardPath } from '@/lib/permissions/dashboard-routes';
import { getDashboardNavigationFlat } from '@/lib/permissions/dashboard-navigation';
import { createPresignedGetUrl } from '@/lib/storage/r2';
import { getBackupConfigStatus, getDirectDatabaseDiagnostic, getDirectDatabaseUrl, getEncryptionKeyring, getProductionRecoveryPolicy, resetBackupConfigCache } from '@/lib/backup/config';

const PROD_URL =
  'postgresql://neondb_owner:super-secret-password@ep-prod-123.eu-central-1.aws.neon.tech/hafta?sslmode=require';

describe('postgres connection handling', () => {
  afterEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.DIRECT_DATABASE_URL;
    delete process.env.DIRECT_URL;
    delete process.env.DATABASE_URL_UNPOOLED;
    delete process.env.BACKUP_TEST_RESTORE_ENABLED;
    delete process.env.BACKUP_TEST_DATABASE_TARGET;
  });

  it('parses a connection URL without exposing the password', () => {
    const parsed = parsePostgresConnection(PROD_URL);
    expect(parsed.host).toBe('ep-prod-123.eu-central-1.aws.neon.tech');
    expect(parsed.database).toBe('hafta');
    expect(parsed.sanitizedUrl).not.toContain('super-secret-password');
    expect(parsed.pgpassLine).toContain('super-secret-password');
    expect(describeDatabaseTarget(PROD_URL)).not.toContain('super-secret-password');
  });

  it('escapes pgpass separators', () => {
    const parsed = parsePostgresConnection('postgresql://user:p%3Aass%5Cword@localhost:5432/db');
    expect(parsed.pgpassLine).toContain('p\\:ass\\\\word');
  });

  it('preserves TLS and channel binding while using only the protected password file', () => {
    const parsed = parsePostgresConnection(
      'postgresql://user:p%40ss%3Aword@localhost:5432/db?sslmode=verify-full&channel_binding=require',
    );
    const env = buildPostgresConnectionEnvironment(parsed, '/private/pgpass');
    const safeUrl = new URL(parsed.sanitizedUrl);

    expect(parsed.password).toBe('p@ss:word');
    expect(parsed.pgpassLine).toContain('p@ss\\:word');
    expect(safeUrl.searchParams.get('sslmode')).toBe('verify-full');
    expect(safeUrl.searchParams.get('channel_binding')).toBe('require');
    expect(env).toMatchObject({
      PGPASSFILE: '/private/pgpass',
      PGSSLMODE: 'verify-full',
      PGCHANNELBINDING: 'require',
    });
    expect(env).not.toHaveProperty('PGPASSWORD');
  });

  it('refuses a test restore target that equals the application database', () => {
    process.env.DATABASE_URL = PROD_URL;
    process.env.BACKUP_TEST_RESTORE_ENABLED = 'true';
    expect(() => assertIsolatedRestoreTarget(PROD_URL)).toThrow(/identik/);

    const isolated = 'postgresql://user:pass@ep-test-456.eu-central-1.aws.neon.tech/hafta_test?sslmode=require';
    expect(() => assertIsolatedRestoreTarget(isolated)).toThrow(/BACKUP_TEST_DATABASE_TARGET/);
    process.env.BACKUP_TEST_DATABASE_TARGET = 'ep-test-456.eu-central-1.aws.neon.tech:5432/hafta_test';
    expect(assertIsolatedRestoreTarget(isolated)).toBe(process.env.BACKUP_TEST_DATABASE_TARGET);
  });

  it('treats pooled and direct Neon hosts as the same restore target', () => {
    process.env.DATABASE_URL = PROD_URL.replace('ep-prod-123.', 'ep-prod-123-pooler.');
    process.env.BACKUP_TEST_RESTORE_ENABLED = 'true';
    expect(() => assertIsolatedRestoreTarget(PROD_URL)).toThrow(/identik/);
  });

  it('rejects different database names on the same Neon endpoint', () => {
    process.env.DATABASE_URL = PROD_URL;
    process.env.BACKUP_TEST_RESTORE_ENABLED = 'true';
    process.env.BACKUP_TEST_DATABASE_TARGET = 'ep-prod-123.eu-central-1.aws.neon.tech:5432/other';
    expect(() => assertIsolatedRestoreTarget(PROD_URL.replace('/hafta?', '/other?'))).toThrow(/identik/);
  });

  it.each([
    PROD_URL.replace('ep-prod-123.', 'ep-prod-123-pooler.'),
    PROD_URL.replace('sslmode=require', 'sslmode=disable'),
    `${PROD_URL}&host=another.example.test`,
    `${PROD_URL}&sslmode=disable`,
    `${PROD_URL}&dbname=another`,
    'not-a-connection',
  ])('refuses invalid direct database configuration %#', (value) => {
    process.env.DIRECT_URL = value;
    expect(getDirectDatabaseUrl()).toBeNull();
  });

  it('reports a pooled candidate without describing it as missing', () => {
    process.env.DIRECT_URL = PROD_URL.replace('ep-prod-123.', 'ep-prod-123-pooler.');
    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'POOLED_ENDPOINT', selectedVariable: 'DIRECT_URL' });
    expect(getBackupConfigStatus()).toMatchObject({
      directDatabaseConfigured: false,
      directDatabaseDiagnostic: 'POOLED_ENDPOINT',
    });
  });

  it.each([
    ['malformed URL', 'not-a-connection', 'INVALID_URL'],
    ['unsupported TLS mode', PROD_URL.replace('sslmode=require', 'sslmode=disable'), 'INVALID_TLS_CONFIG'],
  ] as const)('classifies a direct candidate with %s', (_description, value, status) => {
    process.env.DIRECT_URL = value;
    expect(getDirectDatabaseDiagnostic()).toEqual({ status, selectedVariable: 'DIRECT_URL' });
  });

  it('skips an invalid direct candidate and selects the next valid unpooled candidate', () => {
    process.env.DIRECT_DATABASE_URL = PROD_URL.replace('ep-prod-123.', 'ep-prod-123-pooler.');
    process.env.DIRECT_URL = PROD_URL;
    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'CONFIG_VALID', selectedVariable: 'DIRECT_URL' });
    expect(getDirectDatabaseUrl()).toBe(PROD_URL);
  });

  it('does not use DATABASE_URL as a direct backup connection fallback', () => {
    process.env.DATABASE_URL = PROD_URL;
    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'MISSING', selectedVariable: null });
    expect(getDirectDatabaseUrl()).toBeNull();
  });

  it('uses a direct URL without falling back to the application pool', () => {
    process.env.DATABASE_URL = PROD_URL;
    expect(getDirectDatabaseUrl()).toBeNull();
    process.env.DIRECT_URL = PROD_URL;
    expect(getDirectDatabaseUrl()).toBe(PROD_URL);
  });

  it('refuses test restore when the feature flag is off', () => {
    process.env.DATABASE_URL = PROD_URL;
    expect(() =>
      assertIsolatedRestoreTarget(
        'postgresql://user:pass@ep-test-456.eu-central-1.aws.neon.tech/hafta_test?sslmode=require',
      ),
    ).toThrow(/dinonaktifkan/);
  });
});

describe('PostgreSQL client toolchain selection', () => {
  const candidates = {
    psql: '/usr/lib/postgresql/18/bin/psql',
    pg_dump: '/usr/lib/postgresql/18/bin/pg_dump',
    pg_restore: '/usr/lib/postgresql/18/bin/pg_restore',
  };
  const versions = {
    psql: 'psql (PostgreSQL) 18.7',
    pg_dump: 'pg_dump (PostgreSQL) 18.7',
    pg_restore: 'pg_restore (PostgreSQL) 18.7',
  };

  it('selects the complete matching system toolchain as one unit', () => {
    expect(selectCompatiblePostgresToolchain(candidates, versions, '18')).toEqual(candidates);
  });

  it('rejects incomplete or mixed-major system toolchains to prevent binary mixing', () => {
    expect(selectCompatiblePostgresToolchain({ ...candidates, pg_restore: null }, versions, '18')).toBeNull();
    expect(selectCompatiblePostgresToolchain(candidates, { ...versions, pg_dump: 'pg_dump (PostgreSQL) 17.6' }, '18')).toBeNull();
    expect(selectCompatiblePostgresToolchain(candidates, { ...versions, pg_restore: 'pg_restore (PostgreSQL) 18.6' }, '18')).toBeNull();
    expect(selectCompatiblePostgresToolchain({ ...candidates, pg_restore: '/usr/bin/pg_restore' }, versions, '18')).toBeNull();
  });
});

describe('safe pg_dump diagnostics', () => {
  it('classifies permission failures without retaining relation identifiers', () => {
    const summary = safePgDumpErrorSummary('pg_dump: error: query failed: ERROR: permission denied for table patient_records');
    expect(summary).toContain('SELECT');
    expect(summary).not.toContain('patient_records');
  });

  it('does not expose direct connection details from authentication failures', () => {
    const summary = safePgDumpErrorSummary('FATAL: password authentication failed for user "neondb_owner" at postgres://user:secret@host/db');
    expect(summary).toContain('Autentikasi database ditolak');
    expect(summary).not.toContain('secret');
    expect(summary).not.toContain('neondb_owner');
  });

  it.each([
    ['psql: error: connection to server failed: Network is unreachable for postgres://user:secret@host/db', 'route jaringan'],
    ['psql: error: server closed the connection unexpectedly for user "neondb_owner"', 'transport PostgreSQL'],
    ['psql: error: fe_sendauth: no password supplied for postgres://user:secret@host/db', 'credential file'],
    ['psql: error: invalid URI query parameter "private-value"', 'connection string'],
    ['psql: error: certificate verify failed for host "private-host"', 'Handshake TLS'],
  ])('returns sanitized category for additional connection failures %#', (stderr, expected) => {
    const summary = safePgDumpErrorSummary(stderr);
    expect(summary).toContain(expected);
    expect(summary).not.toContain('secret');
    expect(summary).not.toContain('neondb_owner');
    expect(summary).not.toContain('private-value');
    expect(summary).not.toContain('private-host');
  });
});

describe('encryption configuration', () => {
  afterEach(() => {
    resetBackupConfigCache();
    delete process.env.BACKUP_ENCRYPTION_KEY;
  });

  it('rejects malformed base64 even when Node decodes it to 32 bytes', () => {
    process.env.BACKUP_ENCRYPTION_KEY = `!${Buffer.alloc(32).toString('base64')}`;
    expect(() => getEncryptionKeyring()).toThrow(/base64/);
  });
});

describe('error sanitization', () => {
  it('redacts database passwords, signed URL signatures, tokens, and hashes', () => {
    const message = sanitizeBackupError(
      new Error(`failed ${PROD_URL} https://x.test/a?X-Amz-Signature=abcdef&token=xyz ${'f'.repeat(64)}`),
    );
    expect(message).not.toContain('super-secret-password');
    expect(message).not.toContain('X-Amz-Signature=abcdef');
    expect(message).not.toContain('token=xyz');
    expect(message).not.toContain('f'.repeat(64));
    expect(message).toContain('[redacted]');
  });

  it('suppresses query statements and bound values from database errors', () => {
    const result = sanitizeBackupError(new Error('Failed query: insert into backup_jobs values ($1)\nparams: fixture-note'));
    expect(result).toBe('Operasi database backup gagal.');
  });
});

it.each([
  ['pg_dump tidak tersedia pada worker.', 'PG_DUMP_UNAVAILABLE'],
  ['pg_dump gagal (exit 1)', 'PG_DUMP_FAILED'],
  ['pg_restore tidak tersedia pada worker.', 'PG_RESTORE_UNAVAILABLE'],
  ['pg_restore gagal (exit 1)', 'PG_RESTORE_VALIDATION_FAILED'],
  ['DIRECT_URL belum dikonfigurasi untuk pg_dump.', 'CONFIG_MISSING'],
])('classifies worker failures accurately: %s', (message, code) => {
  expect(classifyBackupError(new Error(message))).toBe(code);
});

describe('backup authorization baseline', () => {
  it('grants backup governance permissions only to SUPER_ADMIN', () => {
    const keys = [
      PERMISSIONS.BACKUP_VIEW,
      PERMISSIONS.BACKUP_CREATE,
      PERMISSIONS.BACKUP_DOWNLOAD,
      PERMISSIONS.BACKUP_DELETE,
      PERMISSIONS.BACKUP_SCHEDULE_MANAGE,
      PERMISSIONS.BACKUP_RESTORE_TEST,
      PERMISSIONS.BACKUP_RESTORE_PRODUCTION,
      PERMISSIONS.BACKUP_AUDIT_VIEW,
    ];
    for (const key of keys) {
      expect(hasPermission('SUPER_ADMIN', key)).toBe(true);
      expect(hasPermission('ADMIN', key)).toBe(false);
      expect(hasPermission('THERAPIST', key)).toBe(false);
      expect(hasPermission('STAFF', key)).toBe(false);
      expect(hasPermission('USER', key)).toBe(false);
    }
  });

  it('shows the navigation item only for SUPER_ADMIN', () => {
    const superadminItems = getDashboardNavigationFlat('SUPER_ADMIN');
    expect(superadminItems.some((item) => item.href === '/dashboard/backup-recovery')).toBe(true);

    for (const role of ['ADMIN', 'THERAPIST', 'STAFF', 'USER'] as const) {
      const items = getDashboardNavigationFlat(role);
      expect(items.some((item) => item.href === '/dashboard/backup-recovery')).toBe(false);
    }
  });

  it('protects the dashboard route to SUPER_ADMIN only', () => {
    expect(canAccessDashboardPath('SUPER_ADMIN', '/dashboard/backup-recovery')).toBe(true);
    expect(canAccessDashboardPath('ADMIN', '/dashboard/backup-recovery')).toBe(false);
    expect(canAccessDashboardPath('USER', '/dashboard/backup-recovery')).toBe(false);
  });
});

describe('short-lived presigned download', () => {
  it('signs a GET URL with an expiry and never embeds the secret key', async () => {
    const url = await createPresignedGetUrl(
      {
        accountId: 'account',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'super-secret-access-key',
        bucket: 'haftafisio-backups',
        endpoint: 'https://account.r2.cloudflarestorage.com',
      },
      'database/2026/12/12/backup-test.dump.enc',
      60,
    );
    expect(url.expiresSeconds).toBe(60);
    expect(url.url).toContain('X-Amz-Signature=');
    expect(url.url).toContain('X-Amz-Expires=60');
    expect(url.url).not.toContain('super-secret-access-key');
  });

  it('clamps expiry into the allowed range', async () => {
    const url = await createPresignedGetUrl(
      {
        accountId: 'account',
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'secret',
        bucket: 'bucket',
        endpoint: 'https://account.r2.cloudflarestorage.com',
      },
      'manifest.json.enc',
      99999,
    );
    expect(url.expiresSeconds).toBe(900);
  });
});

it('fails closed for an emergency approval policy without request-bound step-up authentication', () => {
  vi.stubEnv('BACKUP_RECOVERY_APPROVAL_POLICY', 'EMERGENCY_SINGLE_ADMIN');
  try {
    expect(getProductionRecoveryPolicy()).toBe('UNAVAILABLE');
    vi.stubEnv('BACKUP_RECOVERY_APPROVAL_POLICY', 'DUAL_APPROVAL');
    expect(getProductionRecoveryPolicy()).toBe('DUAL_APPROVAL');
  } finally {
    vi.unstubAllEnvs();
  }
});
