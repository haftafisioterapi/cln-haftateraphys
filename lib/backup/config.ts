import { createHash, timingSafeEqual } from 'node:crypto';
import { listObjectsFrom, R2ListError, readR2ConfigFromEnv, type R2Config } from '@/lib/storage/r2';
import packageJson from '@/package.json';
import { TEST_RESTORE_TARGET_LABEL } from './readiness';
import { assertIsolatedRestoreTarget, parsePostgresConnection } from './postgres';

/**
 * Canonical backup configuration.
 *
 * All values are server-only. Nothing in this module may be imported by a
 * client component: it reads secrets and database URLs.
 */

export const BACKUP_FORMAT_VERSION = '1.0';
export const BACKUP_TIMEZONE = 'Asia/Jakarta';
export const BACKUP_RPO_HOURS = 6;
export const BACKUP_RTO_HOURS = 2;
export const BACKUP_TEST_RESTORE_MAX_AGE_DAYS = 31;
export const BACKUP_DEFAULT_RETENTION_DAYS = 30;

export type BackupConfigStatus = {
  databaseConfigured: boolean;
  directDatabaseConfigured: boolean;
  directDatabaseDiagnostic: DirectDatabaseDiagnosticStatus;
  backupStorageConfigured: boolean;
  documentStorageConfigured: boolean;
  encryptionConfigured: boolean;
  encryptionStatus: BackupEncryptionStatus['code'];
  workerConfigured: boolean;
  encryptionKeyIds: string[];
  currentEncryptionKeyId: string | null;
  rpoHours: number;
  rtoHours: number;
};

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : null;
}

/** Dedicated backup bucket credentials. Never reuse document credentials. */
export function readBackupR2Config(): R2Config | null {
  const backup = readR2ConfigFromEnv('BACKUP_R2_');
  if (!backup) return null;
  const sameBucket = backup.bucket === readEnv('R2_BUCKET_NAME') &&
    (backup.accountId === readEnv('R2_ACCOUNT_ID') || backup.endpoint === readEnv('R2_ENDPOINT'));
  if (sameBucket || backup.accessKeyId === readEnv('R2_ACCESS_KEY_ID')) {
    throw new Error('Bucket dan kredensial backup harus terpisah dari penyimpanan dokumen.');
  }
  return backup;
}

export function requireBackupR2Config(): R2Config {
  const config = readBackupR2Config();
  if (!config) {
    throw new Error(
      'Penyimpanan backup belum dikonfigurasi (BACKUP_R2_ACCOUNT_ID, BACKUP_R2_ACCESS_KEY_ID, BACKUP_R2_SECRET_ACCESS_KEY, BACKUP_R2_BUCKET_NAME).',
    );
  }
  return config;
}

export function readDocumentR2Config(): R2Config | null {
  return readR2ConfigFromEnv('R2_');
}

export type TestRestoreType = 'DATABASE' | 'DOCUMENTS' | 'FULL_SYSTEM';
export type TestRestoreTargetCode =
  | 'READY' | 'DISABLED' | 'DATABASE_TARGET_MISSING' | 'DATABASE_TARGET_INVALID'
  | 'RESTORE_TARGET_MISSING' | 'RESTORE_TARGET_MISMATCH' | 'RESTORE_BUCKET_INVALID'
  | 'RESTORE_BUCKET_EQUALS_SOURCE' | 'RESTORE_BUCKET_EQUALS_BACKUP'
  | 'RESTORE_CREDENTIAL_INVALID' | 'RESTORE_CREDENTIAL_REUSED' | 'RESTORE_ENDPOINT_INVALID'
  | 'RESTORE_SOURCE_CONFIG_INVALID' | 'RESTORE_BACKUP_CONFIG_INVALID'
  | 'RESTORE_STORAGE_UNREACHABLE' | 'RESTORE_PERMISSION_INSUFFICIENT'
  | 'RESTORE_PERMISSION_SCOPE_TOO_BROAD' | 'RESTORE_PERMISSION_SCOPE_UNVERIFIED';
export type TestRestoreAvailability = Record<TestRestoreType, TestRestoreTargetCode>;

export class TestRestoreTargetError extends Error {
  constructor(readonly code: Exclude<TestRestoreTargetCode, 'READY'>) {
    super(TEST_RESTORE_TARGET_LABEL[code]);
  }
}

/** Resolve an account-owned, path-style R2 endpoint to one bucket identity. */
function canonicalRestoreBucket(config: R2Config) {
  const account = config.accountId.toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(account) || !/^https:\/\/[a-z0-9.]+(?::443)?\/*$/i.test(config.endpoint)) {
    throw new TestRestoreTargetError('RESTORE_ENDPOINT_INVALID');
  }
  const host = new URL(config.endpoint).hostname.replace(/\.$/, '');
  const match = /^([a-f0-9]{32})(?:\.(eu|fedramp|us))?\.r2\.cloudflarestorage\.com$/.exec(host);
  if (!match || match[1] !== account) throw new TestRestoreTargetError('RESTORE_ENDPOINT_INVALID');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucket)) {
    throw new TestRestoreTargetError('RESTORE_BUCKET_INVALID');
  }
  if ([config.accessKeyId, config.secretAccessKey].some((credential) => /[^!-~]/.test(credential))) {
    throw new TestRestoreTargetError('RESTORE_CREDENTIAL_INVALID');
  }
  const identity = [account, match[2], config.bucket].filter(Boolean).join('/');
  return { config: { ...config, accountId: account, endpoint: `https://${host}` }, identity };
}

function readRestoreBucket(prefix: string, failure: 'RESTORE_SOURCE_CONFIG_INVALID' | 'RESTORE_BACKUP_CONFIG_INVALID' | null) {
  try {
    const config = readR2ConfigFromEnv(prefix);
    if (!config) throw new TestRestoreTargetError('RESTORE_TARGET_MISSING');
    return canonicalRestoreBucket(config);
  } catch (error) {
    if (failure) throw new TestRestoreTargetError(failure);
    if (error instanceof TestRestoreTargetError) throw error;
    throw new TestRestoreTargetError('RESTORE_ENDPOINT_INVALID');
  }
}

export function requireTestRestoreR2Config() {
  const target = readRestoreBucket('BACKUP_TEST_R2_', null);
  const allowlist = readEnv('BACKUP_TEST_R2_TARGET');
  if (!allowlist) throw new TestRestoreTargetError('RESTORE_TARGET_MISSING');
  const [account, ...path] = allowlist.split('/');
  if ([account.toLowerCase(), ...path].join('/') !== target.identity) {
    throw new TestRestoreTargetError('RESTORE_TARGET_MISMATCH');
  }
  const source = readRestoreBucket('R2_', 'RESTORE_SOURCE_CONFIG_INVALID');
  const backup = readRestoreBucket('BACKUP_R2_', 'RESTORE_BACKUP_CONFIG_INVALID');

  if (target.identity === source.identity) throw new TestRestoreTargetError('RESTORE_BUCKET_EQUALS_SOURCE');
  if (target.identity === backup.identity) throw new TestRestoreTargetError('RESTORE_BUCKET_EQUALS_BACKUP');
  if (source.identity === backup.identity || source.config.accessKeyId === backup.config.accessKeyId ||
      source.config.secretAccessKey === backup.config.secretAccessKey) {
    throw new TestRestoreTargetError('RESTORE_BACKUP_CONFIG_INVALID');
  }
  if ([source.config, backup.config].some((active) => active.accessKeyId === target.config.accessKeyId ||
      active.secretAccessKey === target.config.secretAccessKey)) {
    throw new TestRestoreTargetError('RESTORE_CREDENTIAL_REUSED');
  }
  return { ...target, operationalBuckets: [source.config, backup.config] };
}

/** Non-mutating check of positive and negative ListObjectsV2 permissions. */
export async function verifyTestRestoreR2Access(target: ReturnType<typeof requireTestRestoreR2Config>) {
  const options = {
    prefix: '_system-checks/restore-list-access/', maxKeys: 1,
    signal: AbortSignal.timeout(8_000), redirect: 'error' as const,
  };
  try {
    await listObjectsFrom(target.config, options);
  } catch (error) {
    if (error instanceof R2ListError && (error.status === 401 || error.status === 403)) {
      throw new TestRestoreTargetError('RESTORE_PERMISSION_INSUFFICIENT');
    }
    throw new TestRestoreTargetError('RESTORE_STORAGE_UNREACHABLE');
  }

  const { accessKeyId, secretAccessKey } = target.config;
  const operational = await Promise.allSettled(target.operationalBuckets.map((bucket) =>
    listObjectsFrom({ ...bucket, accessKeyId, secretAccessKey }, options)));
  if (operational.some((result) => result.status === 'fulfilled')) {
    throw new TestRestoreTargetError('RESTORE_PERMISSION_SCOPE_TOO_BROAD');
  }
  if (operational.some((result) => result.status === 'rejected' &&
      (!(result.reason instanceof R2ListError) || result.reason.status !== 403))) {
    throw new TestRestoreTargetError('RESTORE_PERMISSION_SCOPE_UNVERIFIED');
  }
}

export function resolveTestRestoreTargets(type: TestRestoreType) {
  if (readEnv('BACKUP_TEST_RESTORE_ENABLED') !== 'true') throw new TestRestoreTargetError('DISABLED');
  const databaseUrl = type === 'DOCUMENTS' ? null : readEnv('BACKUP_TEST_DATABASE_URL');
  let database: string | null = null;
  let documents: ReturnType<typeof requireTestRestoreR2Config> | null = null;
  if (type !== 'DOCUMENTS') {
    if (!databaseUrl || !readEnv('BACKUP_TEST_DATABASE_TARGET')) throw new TestRestoreTargetError('DATABASE_TARGET_MISSING');
    try {
      database = assertIsolatedRestoreTarget(databaseUrl);
    } catch {
      throw new TestRestoreTargetError('DATABASE_TARGET_INVALID');
    }
  }
  if (type !== 'DATABASE') documents = requireTestRestoreR2Config();
  return { databaseUrl, documents, identity: [database, documents?.identity].filter(Boolean).join(' + ') };
}

export function getTestRestoreAvailability(): TestRestoreAvailability {
  const status = (type: TestRestoreType): TestRestoreTargetCode => {
    try {
      resolveTestRestoreTargets(type);
      return 'READY';
    } catch (error) {
      if (error instanceof TestRestoreTargetError) return error.code;
      throw error;
    }
  };
  return { DATABASE: status('DATABASE'), DOCUMENTS: status('DOCUMENTS'), FULL_SYSTEM: status('FULL_SYSTEM') };
}

/** Share the same read-only preflight between Recovery and the CLI. */
export async function checkTestRestoreTargets(): Promise<TestRestoreAvailability> {
  const availability = getTestRestoreAvailability();
  if (availability.DOCUMENTS === 'READY') {
    try {
      await verifyTestRestoreR2Access(requireTestRestoreR2Config());
    } catch (error) {
      if (!(error instanceof TestRestoreTargetError)) throw error;
      availability.DOCUMENTS = error.code;
      if (availability.FULL_SYSTEM === 'READY') availability.FULL_SYSTEM = error.code;
    }
  }
  return availability;
}

/**
 * Direct (unpooled) PostgreSQL connection for pg_dump/pg_restore.
 * A pooled Neon endpoint is not suitable for long-running logical backups.
 */
export function getDirectDatabaseUrl(): string | null {
  const result = resolveDirectDatabaseUrlCandidate();
  return result.status === 'CONFIG_VALID' ? result.value : null;
}

export type DirectDatabaseDiagnosticStatus =
  | 'MISSING'
  | 'INVALID_URL'
  | 'POOLED_ENDPOINT'
  | 'INVALID_TLS_CONFIG'
  | 'CONFIG_VALID'
  | 'UNKNOWN';

export type DirectDatabaseDiagnostic = {
  status: DirectDatabaseDiagnosticStatus;
  selectedVariable: 'DIRECT_DATABASE_URL' | 'DIRECT_URL' | 'DATABASE_URL_UNPOOLED' | null;
};

const DIRECT_DATABASE_URL_VARIABLES = [
  'DIRECT_DATABASE_URL',
  'DIRECT_URL',
  'DATABASE_URL_UNPOOLED',
] as const;

function resolveDirectDatabaseUrlCandidate(): DirectDatabaseDiagnostic & { value: string | null } {
  let firstInvalid: DirectDatabaseDiagnostic & { value: string | null } | null = null;
  for (const name of DIRECT_DATABASE_URL_VARIABLES) {
    const value = readEnv(name);
    if (!value) continue;
    const status = validateDirectDatabaseUrl(value);
    if (status === 'CONFIG_VALID') return { status, selectedVariable: name, value };
    firstInvalid ??= { status, selectedVariable: name, value: null };
  }
  return firstInvalid ?? { status: 'MISSING', selectedVariable: null, value: null };
}

function validateDirectDatabaseUrl(value: string): DirectDatabaseDiagnosticStatus {
  try {
    const { host, sslmode } = parsePostgresConnection(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
    if (host.split('.')[0].endsWith('-pooler')) return 'POOLED_ENDPOINT';
    if (!local && sslmode !== null && !['require', 'verify-ca', 'verify-full'].includes(sslmode)) {
      return 'INVALID_TLS_CONFIG';
    }
    return 'CONFIG_VALID';
  } catch {
    return 'INVALID_URL';
  }
}

/** Exposes only a configuration category and variable name, never connection data. */
export function getDirectDatabaseDiagnostic(): DirectDatabaseDiagnostic {
  const { status, selectedVariable } = resolveDirectDatabaseUrlCandidate();
  return { status, selectedVariable };
}

export function getProductionRecoveryPolicy(): 'DUAL_APPROVAL' | 'UNAVAILABLE' {
  const configured = readEnv('BACKUP_RECOVERY_APPROVAL_POLICY') ?? 'DUAL_APPROVAL';
  return configured === 'DUAL_APPROVAL' ? 'DUAL_APPROVAL' : 'UNAVAILABLE';
}

export function getSourceEnvironment(): string {
  const environment = readEnv('APP_ENV') ?? readEnv('VERCEL_ENV');
  if (environment === 'preview') return 'staging';
  if (environment === 'development' || environment === 'staging' || environment === 'production') return environment;
  return !environment && process.env.NODE_ENV === 'development' ? 'development' : 'unknown';
}

export function getGitCommitSha(): string | null {
  return readEnv('VERCEL_GIT_COMMIT_SHA') ?? readEnv('GIT_COMMIT_SHA');
}

export function getApplicationVersion(): string {
  return readEnv('APP_VERSION') ?? packageJson.version ?? '0.0.0';
}

export function getMigrationVersion(): string | null {
  return readEnv('BACKUP_MIGRATION_VERSION');
}

export function getBackupWorkerUrl(): string | null {
  const value = readEnv('BACKUP_WORKER_URL');
  if (!value) return null;
  try {
    if (process.env.VERCEL === '1' && value === '/api/backup/worker') {
      const deploymentHost = readEnv('VERCEL_URL');
      return deploymentHost ? `https://${deploymentHost}/api/backup/worker` : null;
    }
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (process.env.VERCEL === '1') {
      const deploymentHost = readEnv('VERCEL_URL');
      if (!deploymentHost || parsed.origin !== `https://${deploymentHost}`) return null;
      if (parsed.pathname !== '/api/backup/worker' || parsed.search || parsed.hash || parsed.username || parsed.password) return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function matchesBackupBearer(header: string | null, secret: string) {
  if (!header?.startsWith('Bearer ')) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header.slice(7)), digest(secret));
}

export function getBackupWorkerSecret(): string | null {
  return readEnv('BACKUP_WORKER_AUTH_SECRET');
}

export function isBackupWorkerConfigured(): boolean {
  return Boolean(getBackupWorkerUrl() && getBackupWorkerSecret());
}

function decodeKey(value: string): Buffer {
  let buffer: Buffer;
  try {
    buffer = Buffer.from(value, 'base64');
  } catch {
    throw new Error('BACKUP_ENCRYPTION_KEY bukan base64 yang valid.');
  }
  if (buffer.length !== 32) {
    throw new Error('BACKUP_ENCRYPTION_KEY harus berupa 32 byte (base64 dari 256-bit key).');
  }
  if (value !== buffer.toString('base64') && value !== buffer.toString('base64').replace(/=+$/, '') &&
      value !== buffer.toString('base64url')) {
    throw new Error('BACKUP_ENCRYPTION_KEY bukan base64 yang valid.');
  }
  return buffer;
}

export type EncryptionKeyring = {
  currentKeyId: string;
  keys: Map<string, Buffer>;
};

let cachedKeyring: EncryptionKeyring | null = null;

class MissingBackupKeyringError extends Error {}

export type BackupEncryptionStatus =
  | { code: 'AVAILABLE'; keyIds: string[]; currentKeyId: string }
  | { code: 'KEYRING_MISSING' | 'KEYRING_INVALID'; keyIds: []; currentKeyId: null };

/**
 * Supports rotation:
 *   BACKUP_ENCRYPTION_KEY_ID=k2
 *   BACKUP_ENCRYPTION_KEY=<base64 32 bytes>
 *   BACKUP_ENCRYPTION_KEYS={"k1":"<base64>","k2":"<base64>"}
 *
 * Old keys must remain available until every archive encrypted with them has
 * expired. Never store keys in the backup bucket or in the database.
 */
export function getEncryptionKeyring(): EncryptionKeyring {
  if (cachedKeyring) return cachedKeyring;

  const currentKeyId = readEnv('BACKUP_ENCRYPTION_KEY_ID') ?? 'current';
  const keysJson = readEnv('BACKUP_ENCRYPTION_KEYS');
  const keys = new Map<string, Buffer>();

  if (keysJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(keysJson);
    } catch {
      throw new Error('BACKUP_ENCRYPTION_KEYS bukan JSON yang valid.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('BACKUP_ENCRYPTION_KEYS harus berupa objek {keyId: base64}.');
    }
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`Key backup "${id}" tidak valid.`);
      }
      keys.set(id, decodeKey(value));
    }
  }

  const currentKey = readEnv('BACKUP_ENCRYPTION_KEY');
  if (currentKey) {
    keys.set(currentKeyId, decodeKey(currentKey));
  }

  if (keys.size === 0) {
    if (keysJson) throw new Error('BACKUP_ENCRYPTION_KEYS tidak berisi kunci.');
    throw new MissingBackupKeyringError('Kunci enkripsi backup belum dikonfigurasi.');
  }
  if (!keys.has(currentKeyId)) {
    throw new Error(`BACKUP_ENCRYPTION_KEY_ID "${currentKeyId}" tidak ada pada keyring.`);
  }

  cachedKeyring = { currentKeyId, keys };
  return cachedKeyring;
}

export function getBackupEncryptionStatus(): BackupEncryptionStatus {
  try {
    const keyring = getEncryptionKeyring();
    return { code: 'AVAILABLE', keyIds: [...keyring.keys.keys()], currentKeyId: keyring.currentKeyId };
  } catch (error) {
    return {
      code: error instanceof MissingBackupKeyringError ? 'KEYRING_MISSING' : 'KEYRING_INVALID',
      keyIds: [],
      currentKeyId: null,
    };
  }
}

export function isEncryptionConfigured(): boolean {
  return getBackupEncryptionStatus().code === 'AVAILABLE';
}

/** Reset cache in tests or after rotating keys during a process. */
export function resetBackupConfigCache() {
  cachedKeyring = null;
}

export function getBackupConfigStatus(): BackupConfigStatus {
  const encryption = getBackupEncryptionStatus();
  const directDatabaseDiagnostic = getDirectDatabaseDiagnostic();

  return {
    databaseConfigured: Boolean(readEnv('DATABASE_URL')),
    directDatabaseConfigured: directDatabaseDiagnostic.status === 'CONFIG_VALID',
    directDatabaseDiagnostic: directDatabaseDiagnostic.status,
    backupStorageConfigured: (() => {
      try {
        return readBackupR2Config() !== null;
      } catch {
        return false;
      }
    })(),
    documentStorageConfigured: (() => {
      try {
        return readDocumentR2Config() !== null;
      } catch {
        return false;
      }
    })(),
    encryptionConfigured: encryption.code === 'AVAILABLE',
    encryptionStatus: encryption.code,
    workerConfigured: isBackupWorkerConfigured(),
    encryptionKeyIds: encryption.keyIds,
    currentEncryptionKeyId: encryption.currentKeyId,
    rpoHours: BACKUP_RPO_HOURS,
    rtoHours: BACKUP_RTO_HOURS,
  };
}
