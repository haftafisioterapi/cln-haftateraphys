import { mkdtemp, chmod, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptBuffer, encryptBuffer } from '@/lib/backup/crypto';
import {
  assertOfflineDatabaseInventoryEmpty, assertOfflineBucketEmpty,
  assertOfflineDatabaseTarget, requireOfflineExecutionAuthorization,
  resolveOfflineR2Target, verifyOfflineR2Scope, assertDocumentRestoreMode, type OfflineRecoveryPolicy,
} from '@/lib/backup/offline-policy';
import { loadOfflineEnvironment, replaceWithOfflineEnvironment } from '@/scripts/backup/offline-bootstrap';
import { R2ListError, listObjectsFrom } from '@/lib/storage/r2';
import { signManifest, verifyManifestSignature, type BackupManifest } from '@/lib/backup/manifest';
import { resetBackupConfigCache } from '@/lib/backup/config';

vi.mock('@/lib/storage/r2', async (original) => ({
  ...(await original<typeof import('@/lib/storage/r2')>()),
  listObjectsFrom: vi.fn(),
}));

const KEY = Buffer.alloc(32, 11).toString('base64');
const OTHER_KEY = Buffer.alloc(32, 12).toString('base64');
const account = 'a'.repeat(32);
const dbTarget = 'ep-drill-123.eu-central-1.aws.neon.tech:5432/hafta-emergency-drill';
const dbUrl = 'postgresql://drill:secret@ep-drill-123.eu-central-1.aws.neon.tech/hafta-emergency-drill?sslmode=require&channel_binding=require';
const offlineDbTarget = 'ep-morning-sea-bio3qn3o.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-offline-recovery';
const offlineDbUrl = 'postgresql://drill:secret@ep-morning-sea-bio3qn3o.c-5.ap-southeast-1.aws.neon.tech/hafta-offline-recovery?sslmode=require&channel_binding=require';
const sourceDb = 'ep-source-123.eu-central-1.aws.neon.tech:5432/hafta-emergency-source';
const candidateDb = 'ep-candidate-123.eu-central-1.aws.neon.tech:5432/hafta-emergency-target';
const r2Target = `${account}/haftafisio-emergency-drill`;
const r2Source = `${account}/haftafisio-emergency-source`;
const r2Backup = `${account}/haftafisio-emergency-backups`;
const r2Candidate = `${account}/haftafisio-emergency-candidate`;

const policy: OfflineRecoveryPolicy = {
  version: 1,
  database: { target: dbTarget, source: sourceDb, protected: [sourceDb, candidateDb] },
  r2: { target: r2Target, source: r2Source, backup: r2Backup, protected: [r2Source, r2Backup, r2Candidate] },
};

const offlineValues = new Map<string, string>([
  ['BACKUP_R2_ACCOUNT_ID', account], ['BACKUP_R2_ACCESS_KEY_ID', 'reader-id'],
  ['BACKUP_R2_SECRET_ACCESS_KEY', 'reader-secret'], ['BACKUP_R2_BUCKET_NAME', 'haftafisio-emergency-backups'],
  ['BACKUP_ENCRYPTION_KEY_ID', 'sandbox-k1'], ['BACKUP_ENCRYPTION_KEYS', JSON.stringify({ 'sandbox-k1': KEY })],
  ['OFFLINE_RECOVERY_DATABASE_URL', dbUrl], ['OFFLINE_RECOVERY_R2_ACCOUNT_ID', account],
  ['OFFLINE_RECOVERY_R2_ACCESS_KEY_ID', 'target-id'], ['OFFLINE_RECOVERY_R2_SECRET_ACCESS_KEY', 'target-secret'],
  ['OFFLINE_RECOVERY_R2_BUCKET_NAME', 'haftafisio-emergency-drill'],
]);

let originalEnvironment: NodeJS.ProcessEnv;
let directory: string;

beforeEach(async () => {
  originalEnvironment = { ...process.env };
  directory = await realpath(await mkdtemp(join(tmpdir(), 'hafta-offline-recovery-test-')));
  resetBackupConfigCache();
});

afterEach(async () => {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, originalEnvironment);
  resetBackupConfigCache();
  vi.mocked(listObjectsFrom).mockReset();
  await rm(directory, { recursive: true, force: true });
});

function encodedEnvironment(values = offlineValues) {
  return [...values].map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n';
}

describe('offline environment bootstrap', () => {
  it('accepts a separately allowlisted offline target without hardcoding the previous Drill database', async () => {
    const envPath = join(directory, 'offline.env');
    const policyPath = join(directory, 'policy.json');
    const targetPolicy = {
      ...policy,
      database: { ...policy.database, target: offlineDbTarget },
      r2: { ...policy.r2, target: `${account}/haftafisio-offline-recovery` },
    };
    const targetValues = new Map(offlineValues);
    targetValues.set('OFFLINE_RECOVERY_DATABASE_URL', offlineDbUrl);
    targetValues.set('OFFLINE_RECOVERY_R2_BUCKET_NAME', 'haftafisio-offline-recovery');
    await writeFile(envPath, encodedEnvironment(targetValues), { mode: 0o600 });
    await writeFile(policyPath, JSON.stringify(targetPolicy), { mode: 0o600 });
    await chmod(envPath, 0o600);
    await chmod(policyPath, 0o600);

    await expect(loadOfflineEnvironment(envPath, policyPath)).resolves.toEqual(targetPolicy);
  });

  it('rejects weak TLS, non-direct Neon endpoints, and duplicate channel binding parameters', async () => {
    const envPath = join(directory, 'offline.env');
    const policyPath = join(directory, 'policy.json');
    await writeFile(policyPath, JSON.stringify(policy), { mode: 0o600 });
    await chmod(policyPath, 0o600);
    for (const url of [
      dbUrl.replace('sslmode=require', 'sslmode=disable'),
      dbUrl.replace('ep-drill-123.eu-central-1.aws.neon.tech', 'ep-drill-123-pooler.eu-central-1.aws.neon.tech'),
      `${dbUrl}&channel_binding=disable`,
    ]) {
      const values = new Map(offlineValues);
      values.set('OFFLINE_RECOVERY_DATABASE_URL', url);
      await writeFile(envPath, encodedEnvironment(values), { mode: 0o600 });
      await chmod(envPath, 0o600);
      await expect(loadOfflineEnvironment(envPath, policyPath)).rejects.toThrow(/target requirements/);
    }
  });

  it('does not inherit app credentials or require the application cwd env', async () => {
    const envPath = join(directory, 'offline.env');
    const policyPath = join(directory, 'policy.json');
    await writeFile(envPath, encodedEnvironment(), { mode: 0o600 });
    await writeFile(policyPath, JSON.stringify(policy), { mode: 0o600 });
    await chmod(envPath, 0o600);
    await chmod(policyPath, 0o600);

    process.env.DATABASE_URL = 'postgresql://app:app-secret@ep-source-123.eu-central-1.aws.neon.tech/app?sslmode=require';
    process.env.BETTER_AUTH_SECRET = 'auth-secret';
    process.env.BREVO_API_KEY = 'mail-secret';
    const loadedPolicy = await loadOfflineEnvironment(envPath, policyPath);

    expect(loadedPolicy).toEqual(policy);
    expect(process.env.HAFTA_OFFLINE_MODE).toBe('true');
    expect(process.env.DATABASE_URL).toBeUndefined();
    expect(process.env.BETTER_AUTH_SECRET).toBeUndefined();
    expect(process.env.BREVO_API_KEY).toBeUndefined();
    expect(process.env.OFFLINE_RECOVERY_DATABASE_URL).toBe(dbUrl);
  });

  it('fails closed for missing key, malformed key, unexpected inherited file entries, and weak file mode', async () => {
    const envPath = join(directory, 'offline.env');
    const policyPath = join(directory, 'policy.json');
    await writeFile(policyPath, JSON.stringify(policy), { mode: 0o600 });
    await chmod(policyPath, 0o600);

    const missingKey = new Map(offlineValues);
    missingKey.delete('BACKUP_ENCRYPTION_KEYS');
    await writeFile(envPath, encodedEnvironment(missingKey), { mode: 0o600 });
    await expect(loadOfflineEnvironment(envPath, policyPath)).rejects.toThrow(/missing BACKUP_ENCRYPTION_KEYS/);

    const wrongFormat = new Map(offlineValues);
    wrongFormat.set('BACKUP_ENCRYPTION_KEYS', JSON.stringify({ 'sandbox-k1': Buffer.alloc(16, 4).toString('base64') }));
    await writeFile(envPath, encodedEnvironment(wrongFormat), { mode: 0o600 });
    await expect(loadOfflineEnvironment(envPath, policyPath)).rejects.toThrow(/invalid key/);

    const extraCredential = new Map(offlineValues);
    extraCredential.set('DATABASE_URL', 'source-secret');
    await writeFile(envPath, encodedEnvironment(extraCredential), { mode: 0o600 });
    await expect(loadOfflineEnvironment(envPath, policyPath)).rejects.toThrow(/Unexpected offline environment key/);

    await writeFile(envPath, encodedEnvironment(), { mode: 0o600 });
    const missingAllowlist = { ...policy, database: { ...policy.database, target: '' } };
    await writeFile(policyPath, JSON.stringify(missingAllowlist), { mode: 0o600 });
    await expect(loadOfflineEnvironment(envPath, policyPath)).rejects.toThrow(/policy identities are incomplete/);

    await chmod(envPath, 0o644);
    await expect(loadOfflineEnvironment(envPath, policyPath)).rejects.toThrow(/owner-only/);
  });

  it('drops inherited credentials when replacing process environment', () => {
    const environment: NodeJS.ProcessEnv = { PATH: '/usr/bin', NODE_ENV: 'test', DATABASE_URL: 'source', NODE_OPTIONS: '--require=x' };
    replaceWithOfflineEnvironment(environment, new Map([['BACKUP_R2_BUCKET_NAME', 'backup']]));
    expect(environment).toEqual({ PATH: '/usr/bin', BACKUP_R2_BUCKET_NAME: 'backup', HAFTA_OFFLINE_MODE: 'true' });
  });
});

describe('offline recovery safety guards', () => {
  it('keeps isolated prefix as the default and requires explicit policy opt-in for application-ready restore', () => {
    expect(assertDocumentRestoreMode({ applicationReady: false, offline: false })).toBe('ISOLATED_PREFIX');
    expect(() => assertDocumentRestoreMode({ applicationReady: true, offline: false })).toThrow(/explicit offline policy/);
    expect(() => assertDocumentRestoreMode({ applicationReady: true, offline: true })).toThrow(/explicit offline policy/);
    expect(assertDocumentRestoreMode({ applicationReady: true, offline: true,
      policyMode: 'APPLICATION_READY', backupType: 'FULL_SYSTEM' })).toBe('APPLICATION_READY');
    expect(() => assertDocumentRestoreMode({ applicationReady: true, offline: true,
      policyMode: 'APPLICATION_READY', backupType: 'DOCUMENTS' })).toThrow(/Full System/);
  });

  it('accepts only the canonical allowlisted Neon target and rejects source/candidate identities', () => {
    expect(assertOfflineDatabaseTarget(dbUrl, policy)).toBe(dbTarget);
    expect(() => assertOfflineDatabaseTarget(dbUrl.replace('ep-drill-123', 'ep-source-123')
      .replace('hafta-emergency-drill', 'hafta-emergency-source'), policy)).toThrow(/not allowlisted or is protected/);
    expect(() => assertOfflineDatabaseTarget(dbUrl.replace('ep-drill-123', 'ep-candidate-123')
      .replace('hafta-emergency-drill', 'hafta-emergency-target'), policy)).toThrow(/not allowlisted or is protected/);
    expect(() => assertOfflineDatabaseTarget(dbUrl.replace('channel_binding=require', 'channel_binding=disable'), policy)).toThrow(/direct Neon TLS/);
    expect(() => assertOfflineDatabaseTarget(dbUrl.replace('channel_binding=require', 'channel_binding=require&channel_binding=disable'), policy)).toThrow(/direct Neon TLS/);
  });

  it.each([r2Source, r2Backup, r2Candidate, `${account}/other-bucket`])(
    'rejects source, backup, protected candidate, and mismatched R2 target %s', (identity) => {
      process.env.OFFLINE_RECOVERY_R2_ACCOUNT_ID = account;
      process.env.OFFLINE_RECOVERY_R2_ACCESS_KEY_ID = 'target-id';
      process.env.OFFLINE_RECOVERY_R2_SECRET_ACCESS_KEY = 'target-secret';
      process.env.OFFLINE_RECOVERY_R2_BUCKET_NAME = identity.split('/').at(-1)!;
      process.env.BACKUP_R2_ACCOUNT_ID = account;
      process.env.BACKUP_R2_ACCESS_KEY_ID = 'reader-id';
      process.env.BACKUP_R2_SECRET_ACCESS_KEY = 'reader-secret';
      process.env.BACKUP_R2_BUCKET_NAME = 'haftafisio-emergency-backups';
      expect(() => resolveOfflineR2Target(policy)).toThrow(/not allowlisted or is protected/);
    },
  );

  it('requires target credentials to be denied by every protected bucket', async () => {
    process.env.OFFLINE_RECOVERY_R2_ACCOUNT_ID = account;
    process.env.OFFLINE_RECOVERY_R2_ACCESS_KEY_ID = 'target-id';
    process.env.OFFLINE_RECOVERY_R2_SECRET_ACCESS_KEY = 'target-secret';
    process.env.OFFLINE_RECOVERY_R2_BUCKET_NAME = 'haftafisio-emergency-drill';
    process.env.BACKUP_R2_ACCOUNT_ID = account;
    process.env.BACKUP_R2_ACCESS_KEY_ID = 'reader-id';
    process.env.BACKUP_R2_SECRET_ACCESS_KEY = 'reader-secret';
    process.env.BACKUP_R2_BUCKET_NAME = 'haftafisio-emergency-backups';
    const target = resolveOfflineR2Target(policy);
    vi.mocked(listObjectsFrom).mockImplementation(async ({ bucket }) => {
      if (bucket === target.config.bucket) return { objects: [], isTruncated: false, nextContinuationToken: null };
      throw new R2ListError(403);
    });
    await expect(verifyOfflineR2Scope(target, policy)).resolves.toMatchObject({ protectedChecks: 3 });
    vi.mocked(listObjectsFrom).mockImplementation(async () => ({ objects: [], isTruncated: false, nextContinuationToken: null }));
    await expect(verifyOfflineR2Scope(target, policy)).rejects.toThrow(/access a protected bucket/);
  });

  it('rejects nonempty targets and execution lacking explicit incident/backup/target authorization', () => {
    expect(() => assertOfflineBucketEmpty(1, false)).toThrow(/bucket target must be empty/);
    expect(() => assertOfflineDatabaseInventoryEmpty({ database: 'target', transactionReadOnly: true,
      userSchemas: 0, relations: 1, routines: 0, customTypes: 1, extensions: 0, largeObjects: 0 })).toThrow(/database target must be empty/);
    expect(() => assertOfflineDatabaseInventoryEmpty({ database: 'target', transactionReadOnly: true,
      userSchemas: 0, relations: 0, routines: 0, customTypes: 0, extensions: 0, largeObjects: 0 })).not.toThrow();
    const input = { execute: true, authorize: false, incident: null, backup: null, target: null,
      expectedBackup: 'BKP-20261214-XRG5TV', expectedTarget: dbTarget };
    expect(() => requireOfflineExecutionAuthorization(input)).toThrow(/explicit authorization/);
    expect(() => requireOfflineExecutionAuthorization({ ...input, authorize: true, incident: 'incident-123',
      backup: input.expectedBackup, target: 'self-declared-target' })).toThrow(/explicit authorization/);
    expect(() => requireOfflineExecutionAuthorization({ ...input, authorize: true, incident: 'incident-123',
      backup: input.expectedBackup, target: dbTarget })).not.toThrow();
  });
});

describe('offline artifact integrity negative tests', () => {
  it('rejects missing/wrong encryption keys and corrupted authenticated artifacts', () => {
    const keyring = { currentKeyId: 'sandbox-k1', keys: new Map([['sandbox-k1', Buffer.from(KEY, 'base64')]]) };
    const payload = encryptBuffer(Buffer.from('synthetic fixture'), keyring);
    const noKey = { currentKeyId: 'missing', keys: new Map<string, Buffer>() };
    expect(() => decryptBuffer(payload, noKey)).toThrow(/tidak tersedia/);
    const wrongKey = { currentKeyId: 'sandbox-k1', keys: new Map([['sandbox-k1', Buffer.from(OTHER_KEY, 'base64')]]) };
    expect(() => decryptBuffer(payload, wrongKey)).toThrow();
    const corrupted = Buffer.from(payload);
    corrupted[corrupted.length - 1] ^= 1;
    expect(() => decryptBuffer(corrupted, keyring)).toThrow();
  });

  it('rejects an invalid manifest signature', () => {
    const keyring = { currentKeyId: 'sandbox-k1', keys: new Map([['sandbox-k1', Buffer.from(KEY, 'base64')]]) };
    const manifest = signManifest({
      manifestVersion: '1.0', backupId: 'BKP-20261214-XRG5TV', jobId: 'synthetic-job',
      backupType: 'FULL_SYSTEM', operation: 'BACKUP', sourceEnvironment: 'sandbox', backupFormatVersion: '1.0',
      applicationVersion: 'test', gitCommitSha: null, migrationVersion: null, postgresVersion: null,
      snapshotReference: null, recoveryPointAt: new Date(0).toISOString(), startedAt: new Date(0).toISOString(),
      completedAt: new Date(0).toISOString(), database: { included: true, scope: [], tableCount: 0, objectCount: 0,
        limitations: [] }, documents: { included: true, objectCount: 0, totalBytes: 0, inventoryChecksum: '0'.repeat(64),
        inventory: [], prefix: 'full-system/2026/12/14/BKP-20261214-XRG5TV/objects', consistentWithDatabase: null },
      recoveryDependencies: [], verificationStatus: 'VERIFIED',
    } as Omit<BackupManifest, 'signature'>, keyring);
    expect(verifyManifestSignature(manifest, keyring).valid).toBe(true);
    expect(verifyManifestSignature({ ...manifest, jobId: 'tampered' }, keyring).valid).toBe(false);
  });
});
