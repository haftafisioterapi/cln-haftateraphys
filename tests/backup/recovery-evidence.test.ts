import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBackupConfigStatus, getBackupEncryptionStatus, getEncryptionKeyring, getTestRestoreAvailability,
  resetBackupConfigCache } from '@/lib/backup/config';
import { encryptBuffer } from '@/lib/backup/crypto';
import type { BackupJob } from '@/lib/backup/jobs';
import { signManifest, type BackupManifest } from '@/lib/backup/manifest';
import { computeRecoveryReadiness } from '@/lib/backup/readiness';
import { inspectRecoverySource } from '@/lib/backup/restore';
import { opaqueDocumentObjectKey } from '@/lib/backup/storage';
import { getObjectFrom, headObjectFrom } from '@/lib/storage/r2';

vi.mock('@/lib/storage/r2', async (original) => ({
  ...(await original<typeof import('@/lib/storage/r2')>()),
  getObjectFrom: vi.fn(),
  headObjectFrom: vi.fn(),
}));

const key = (value: number) => Buffer.alloc(32, value).toString('base64');
const ring = (currentKeyId = 'k1', byte = 17) => ({ currentKeyId, keys: new Map([[currentKeyId, Buffer.alloc(32, byte)]]) });
const point = new Date('2026-12-13T17:00:42Z');
const reference = 'BKP-TEST-LEGACY';
const account = 'a'.repeat(32);
const main = 'postgresql://fixture@ep-app.eu-central-1.aws.neon.tech/app?sslmode=require';

function fixture(type: BackupJob['type'] = 'DATABASE') {
  const job = {
    id: '50cc56bb-b0f1-49fb-8f65-c6958a59f641', reference, type,
    operation: 'BACKUP', status: 'COMPLETED', verificationStatus: 'VERIFIED',
    manifestObjectKey: 'manifests/fixture.enc', archiveObjectKey: type === 'DOCUMENTS' ? null : 'database/fixture.enc',
    recoveryPointAt: point, encryptionKeyId: null,
  } as BackupJob;
  const prefix = 'documents/2026/12/13/' + reference + '/objects';
  const manifest = {
    manifestVersion: '1.0', backupFormatVersion: '1.0', backupId: job.reference, jobId: job.id,
    operation: job.operation, backupType: job.type, verificationStatus: 'VERIFIED', recoveryPointAt: point.toISOString(),
    archive: job.archiveObjectKey ? { objectKey: job.archiveObjectKey, encryption: { keyId: 'k1', algorithm: 'AES-256-GCM' } } : undefined,
    database: { included: type !== 'DOCUMENTS' },
    documents: { included: type !== 'DATABASE', objectCount: type === 'DOCUMENTS' ? 1 : 0, prefix,
      inventory: type === 'DOCUMENTS' ? [{ sourceKey: 'fixture', backupKey: opaqueDocumentObjectKey(prefix, 'fixture') }] : [] },
  } as Omit<BackupManifest, 'signature'>;
  return { job, manifest };
}

function putManifest(manifest: Omit<BackupManifest, 'signature'>, signing = ring(), encryption = signing) {
  const signed = signManifest(manifest, signing);
  vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encryptBuffer(Buffer.from(JSON.stringify(signed)), encryption))));
}

beforeEach(() => {
  resetBackupConfigCache();
  vi.resetAllMocks();
  vi.stubEnv('BACKUP_ENCRYPTION_KEYS', '');
  vi.stubEnv('BACKUP_ENCRYPTION_KEY_ID', 'k1');
  vi.stubEnv('BACKUP_ENCRYPTION_KEY', key(17));
  vi.stubEnv('BACKUP_TEST_RESTORE_ENABLED', '');
  for (const name of ['BACKUP_TEST_DATABASE_URL', 'BACKUP_TEST_DATABASE_TARGET', 'DIRECT_DATABASE_URL',
    'DIRECT_URL', 'DATABASE_URL_UNPOOLED', 'BACKUP_TEST_R2_TARGET']) vi.stubEnv(name, '');
  vi.stubEnv('DATABASE_URL', main);
  for (const prefix of ['R2_', 'BACKUP_R2_', 'BACKUP_TEST_R2_']) {
    for (const [name, value] of Object.entries({
      ACCOUNT_ID: account, ACCESS_KEY_ID: prefix, SECRET_ACCESS_KEY: prefix,
      BUCKET_NAME: prefix === 'R2_' ? 'docs-fixture' : prefix === 'BACKUP_R2_' ? 'backup-fixture' : '',
      ENDPOINT: '',
    })) vi.stubEnv(prefix + name, value);
  }
});

afterEach(() => {
  resetBackupConfigCache();
  vi.unstubAllEnvs();
});

describe('runtime and drill configuration', () => {
  it('uses the worker keyring for the CLI status and leaves keys available when drills are disabled', () => {
    expect(getEncryptionKeyring().currentKeyId).toBe('k1');
    expect(getBackupConfigStatus()).toMatchObject({ encryptionStatus: 'AVAILABLE', encryptionKeyIds: ['k1'] });
    expect(getTestRestoreAvailability()).toEqual({ DATABASE: 'DISABLED', DOCUMENTS: 'DISABLED', FULL_SYSTEM: 'DISABLED' });
  });

  it.each([['', 'KEYRING_MISSING'], ['invalid', 'KEYRING_INVALID']])('reports keyring status %s → %s', (material, code) => {
    vi.stubEnv('BACKUP_ENCRYPTION_KEY', material);
    expect(getBackupEncryptionStatus()).toEqual({ code, keyIds: [], currentKeyId: null });
  });

  it('requires separate database and document targets and both for a full drill', () => {
    vi.stubEnv('BACKUP_TEST_RESTORE_ENABLED', 'true');
    expect(getTestRestoreAvailability()).toEqual({
      DATABASE: 'DATABASE_TARGET_MISSING', DOCUMENTS: 'RESTORE_TARGET_MISSING', FULL_SYSTEM: 'DATABASE_TARGET_MISSING',
    });
    vi.stubEnv('BACKUP_TEST_DATABASE_URL', 'postgresql://fixture@ep-test.eu-central-1.aws.neon.tech/test?sslmode=require');
    vi.stubEnv('BACKUP_TEST_DATABASE_TARGET', 'ep-test.eu-central-1.aws.neon.tech:5432/test');
    expect(getTestRestoreAvailability()).toEqual({ DATABASE: 'READY', DOCUMENTS: 'RESTORE_TARGET_MISSING', FULL_SYSTEM: 'RESTORE_TARGET_MISSING' });
    vi.stubEnv('BACKUP_TEST_R2_BUCKET_NAME', 'isolated-fixture');
    vi.stubEnv('BACKUP_TEST_R2_TARGET', account + '/isolated-fixture');
    expect(getTestRestoreAvailability()).toEqual({ DATABASE: 'READY', DOCUMENTS: 'READY', FULL_SYSTEM: 'READY' });
  });
});

describe('signed recovery source evidence', () => {
  it('resolves a missing row key and date from the signed legacy database manifest', async () => {
    const { job, manifest } = fixture();
    putManifest(manifest);
    await expect(inspectRecoverySource({ ...job, recoveryPointAt: null })).resolves.toEqual({
      code: 'AVAILABLE', keyIds: ['k1'], recoveryPointAt: point, hasSnapshotFingerprint: false,
    });
  });

  it('distinguishes a historical manifest key from the available current key', async () => {
    const { job, manifest } = fixture();
    putManifest(manifest, ring('previous', 18));
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'HISTORICAL_KEY_UNAVAILABLE' });
    expect(getBackupEncryptionStatus()).toMatchObject({ code: 'AVAILABLE', currentKeyId: 'k1' });
  });

  it('checks historical payload keys separately from the manifest key', async () => {
    const { job, manifest } = fixture();
    manifest.archive!.encryption.keyId = 'previous';
    putManifest(manifest);
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'HISTORICAL_KEY_UNAVAILABLE' });
    vi.stubEnv('BACKUP_ENCRYPTION_KEYS', JSON.stringify({ previous: key(18) }));
    resetBackupConfigCache();
    putManifest(manifest);
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'AVAILABLE', keyIds: ['k1', 'previous'] });
  });

  it('reads legacy document key metadata, with an envelope fallback when metadata is absent', async () => {
    const { job, manifest } = fixture('DOCUMENTS');
    putManifest(manifest);
    vi.mocked(headObjectFrom).mockResolvedValueOnce({ headers: new Headers({ 'x-amz-meta-key-id': 'k1' }) } as Awaited<ReturnType<typeof headObjectFrom>>);
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'AVAILABLE', keyIds: ['k1'] });

    putManifest(manifest);
    vi.mocked(headObjectFrom).mockResolvedValueOnce({ headers: new Headers() } as Awaited<ReturnType<typeof headObjectFrom>>);
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encryptBuffer(Buffer.from('synthetic payload'), ring()))));
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'AVAILABLE', keyIds: ['k1'] });
    expect(vi.mocked(getObjectFrom).mock.calls.at(-1)?.[3]).toBeGreaterThan(0);
  });

  it('reports a truly missing artifact key separately from a missing keyring or failed storage', async () => {
    const { job, manifest } = fixture();
    manifest.archive!.encryption.keyId = '';
    putManifest(manifest);
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'ARTIFACT_KEY_MISSING' });
    await expect(inspectRecoverySource(job, { storageAvailable: false })).resolves.toMatchObject({ code: 'BACKUP_STORAGE_UNAVAILABLE' });
    vi.stubEnv('BACKUP_ENCRYPTION_KEY', '');
    resetBackupConfigCache();
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'KEYRING_MISSING' });
  });

  it('rejects recovery jobs, unverified jobs and a mismatched signed manifest', async () => {
    const { job, manifest } = fixture();
    await expect(inspectRecoverySource({ ...job, operation: 'TEST_RESTORE' })).resolves.toMatchObject({ code: 'BACKUP_NOT_VERIFIED' });
    await expect(inspectRecoverySource({ ...job, verificationStatus: 'FAILED' })).resolves.toMatchObject({ code: 'BACKUP_NOT_VERIFIED' });
    await expect(inspectRecoverySource({ ...job, archiveObjectKey: null })).resolves.toMatchObject({ code: 'ARTIFACT_MISSING' });
    putManifest({ ...manifest, backupId: 'another-fixture' });
    await expect(inspectRecoverySource(job)).resolves.toMatchObject({ code: 'MANIFEST_INVALID' });
  });

  it('keeps the database snapshot warning after resolving encryption and completing a legacy drill', () => {
    const result = computeRecoveryReadiness({
      now: new Date(point.getTime() + 1_800_000), latestCompletedAt: point, latestVerifiedAt: point,
      latestTestRestoreAt: point, latestTestRestoreStatus: 'COMPLETED', testRestoreTargetReady: true,
      rpoHours: 6, testRestoreMaxAgeDays: 31,
      storageAvailable: true, encryptionAvailable: true, workerHealthy: true, schedulerHealthy: true,
      snapshotEquivalenceVerified: false,
    });
    expect(result).toMatchObject({ status: 'WARNING', ageHours: 0.5, reasons: ['Kesetaraan snapshot database belum dibuktikan.'] });
  });
});
