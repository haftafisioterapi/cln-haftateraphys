import { readR2ConfigFromEnv, type R2Config } from '@/lib/storage/r2';
import packageJson from '@/package.json';
import { parsePostgresConnection } from './postgres';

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
  backupStorageConfigured: boolean;
  documentStorageConfigured: boolean;
  encryptionConfigured: boolean;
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

/**
 * Direct (unpooled) PostgreSQL connection for pg_dump/pg_restore.
 * A pooled Neon endpoint is not suitable for long-running logical backups.
 */
export function getDirectDatabaseUrl(): string | null {
  const value = readEnv('DIRECT_DATABASE_URL') ?? readEnv('DIRECT_URL') ?? readEnv('DATABASE_URL_UNPOOLED');
  if (!value) return null;
  try {
    const { host, sslmode } = parsePostgresConnection(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
    if (
      host.split('.')[0].endsWith('-pooler') ||
      (!local && sslmode !== null && !['require', 'verify-ca', 'verify-full'].includes(sslmode))
    ) return null;
    return value;
  } catch {
    return null;
  }
}

export function getSourceEnvironment(): string {
  return readEnv('APP_ENV') ?? readEnv('VERCEL_ENV') ?? process.env.NODE_ENV ?? 'unknown';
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
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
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
    throw new Error('Kunci enkripsi backup belum dikonfigurasi (BACKUP_ENCRYPTION_KEY).');
  }
  if (!keys.has(currentKeyId)) {
    throw new Error(`BACKUP_ENCRYPTION_KEY_ID "${currentKeyId}" tidak ada pada keyring.`);
  }

  cachedKeyring = { currentKeyId, keys };
  return cachedKeyring;
}

export function isEncryptionConfigured(): boolean {
  try {
    getEncryptionKeyring();
    return true;
  } catch {
    return false;
  }
}

/** Reset cache in tests or after rotating keys during a process. */
export function resetBackupConfigCache() {
  cachedKeyring = null;
}

export function getBackupConfigStatus(): BackupConfigStatus {
  let keyIds: string[] = [];
  let currentKeyId: string | null = null;
  try {
    const keyring = getEncryptionKeyring();
    keyIds = [...keyring.keys.keys()];
    currentKeyId = keyring.currentKeyId;
  } catch {
    keyIds = [];
    currentKeyId = null;
  }

  return {
    databaseConfigured: Boolean(readEnv('DATABASE_URL')),
    directDatabaseConfigured: Boolean(getDirectDatabaseUrl()),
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
    encryptionConfigured: keyIds.length > 0,
    workerConfigured: isBackupWorkerConfigured(),
    encryptionKeyIds: keyIds,
    currentEncryptionKeyId: currentKeyId,
    rpoHours: BACKUP_RPO_HOURS,
    rtoHours: BACKUP_RTO_HOURS,
  };
}
