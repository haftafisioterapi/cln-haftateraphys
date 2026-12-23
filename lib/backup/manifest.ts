import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { BACKUP_FORMAT_VERSION, getEncryptionKeyring, type EncryptionKeyring } from './config';
import type { SnapshotTableCheck } from './postgres';
import { manifestSigningKey } from './crypto';

export type BackupType = 'DATABASE' | 'DOCUMENTS' | 'FULL_SYSTEM';

export type DocumentInventoryEntry = {
  sourceKey: string;
  backupKey: string;
  sizeBytes: number;
  sha256: string;
  contentType: string | null;
  sourceEtag: string | null;
  encryptedBytes?: number;
  encryptedSha256?: string;
  keyId?: string;
};

export type BackupManifest = {
  manifestVersion: string;
  backupId: string;
  jobId: string;
  backupType: BackupType;
  operation: string;
  sourceEnvironment: string;
  backupFormatVersion: string;
  applicationVersion: string;
  gitCommitSha: string | null;
  /** Build identity is the deployed package version; commit never implies a clean source tree. */
  buildIdentity?: string | null;
  sourceTreeState?: 'CLEAN' | 'DIRTY' | 'UNKNOWN';
  migrationVersion: string | null;
  postgresVersion: string | null;
  snapshotReference: string | null;
  recoveryPointAt: string | null;
  startedAt: string;
  completedAt: string;
  archive?: {
    objectKey: string;
    plaintextBytes: number;
    encryptedBytes: number;
    plaintextSha256: string;
    encryptedSha256: string;
    compression: string;
    encryption: { algorithm: string; keyId: string };
  };
  database: {
    included: boolean;
    scope: string[];
    tableCount: number | null;
    objectCount: number | null;
    limitations: string[];
    snapshot?: { algorithm: 'public-table-sha256-sums-v1'; tables: SnapshotTableCheck[] };
    schemaFingerprint?: string | null;
  };
  documents: {
    included: boolean;
    objectCount: number;
    totalBytes: number;
    inventoryChecksum: string;
    inventory: DocumentInventoryEntry[];
    prefix: string | null;
    consistentWithDatabase: boolean | null;
    /** The boolean above covers reference-key coverage only, not a cross-store atomic snapshot. */
    consistencyScope?: 'NOT_CHECKED' | 'DOCUMENT_REFERENCE_COVERAGE_ONLY';
    crossStoreAtomic?: false;
    source?: { provider: 'R2'; bucket: string };
    captureStartedAt?: string;
    captureCompletedAt?: string;
  };
  recoveryDependencies: string[];
  verificationStatus: 'PENDING' | 'VERIFIED' | 'FAILED' | 'UNKNOWN';
  signature: { algorithm: 'HMAC-SHA256'; keyId: string; value: string } | null;
};

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(entries.map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function signManifest(
  manifest: Omit<BackupManifest, 'signature'>,
  keyring: EncryptionKeyring = getEncryptionKeyring(),
): BackupManifest {
  const keyId = keyring.currentKeyId;
  const key = manifestSigningKey(keyring, keyId);
  const value = createHmac('sha256', key).update(canonicalJson(manifest)).digest('hex');
  return {
    ...manifest,
    signature: { algorithm: 'HMAC-SHA256', keyId, value },
  };
}

export type ManifestVerification = {
  valid: boolean;
  reason: string | null;
  keyId: string | null;
};

export function verifyManifestSignature(
  manifest: BackupManifest,
  keyring: EncryptionKeyring = getEncryptionKeyring(),
): ManifestVerification {
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, reason: 'Manifest tidak valid.', keyId: null };
  }
  if (!manifest.signature || manifest.signature.algorithm !== 'HMAC-SHA256') {
    return { valid: false, reason: 'Manifest tidak memiliki signature.', keyId: null };
  }
  if (manifest.manifestVersion !== BACKUP_FORMAT_VERSION) {
    return {
      valid: false,
      reason: `Versi manifest tidak didukung (${manifest.manifestVersion}).`,
      keyId: manifest.signature.keyId,
    };
  }
  const key = keyring.keys.get(manifest.signature.keyId);
  if (!key) {
    return {
      valid: false,
      reason: `Kunci signature "${manifest.signature.keyId}" tidak tersedia.`,
      keyId: manifest.signature.keyId,
    };
  }

  const unsigned = { ...manifest, signature: undefined };
  const expected = createHmac('sha256', manifestSigningKey(keyring, manifest.signature.keyId))
    .update(canonicalJson(unsigned))
    .digest('hex');
  const actual = manifest.signature.value;
  if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/.test(actual)) {
    return { valid: false, reason: 'Format signature manifest tidak valid.', keyId: manifest.signature.keyId };
  }
  const expectedBuffer = Buffer.from(expected, 'hex');
  const actualBuffer = Buffer.from(actual, 'hex');
  if (expectedBuffer.length !== actualBuffer.length || !timingSafeEqual(expectedBuffer, actualBuffer)) {
    return { valid: false, reason: 'Signature manifest tidak cocok.', keyId: manifest.signature.keyId };
  }

  return { valid: true, reason: null, keyId: manifest.signature.keyId };
}

export const DATABASE_BACKUP_SCOPE = [
  'schemas',
  'tables',
  'table-data',
  'sequences',
  'functions',
  'triggers',
  'views',
  'materialized-views',
  'constraints',
  'index-definitions',
  'policies',
  'extensions',
  'ownership-metadata',
] as const;

export const DATABASE_BACKUP_LIMITATIONS = [
  'Database roles dan password tidak disertakan dalam logical dump.',
  'Cluster-level settings, replication slots, dan konfigurasi managed Neon tidak disertakan.',
  'Extension harus tersedia pada target restore dengan versi yang kompatibel.',
  'Ownership/grants dipulihkan melalui runbook terpisah (bukan otomatis).',
] as const;

export const RECOVERY_DEPENDENCIES = [
  'BACKUP_ENCRYPTION_KEY (key id yang tercatat pada manifest)',
  'PostgreSQL client tools pg_restore versi kompatibel',
  'Neon project/branch tujuan dengan PostgreSQL versi kompatibel',
  'Kredensial R2 backup bucket dengan izin baca',
  'Offline recovery policy terpisah yang memuat identitas resource terlindungi dan allowlist target',
  'Bucket dokumen tujuan untuk restore dokumen',
] as const;

export function buildDocumentInventoryChecksum(entries: DocumentInventoryEntry[]): string {
  return createHash('sha256').update(canonicalJson(entries)).digest('hex');
}
