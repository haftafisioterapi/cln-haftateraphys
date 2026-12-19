import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkTestRestoreTargets, getTestRestoreAvailability, requireTestRestoreR2Config,
  resolveTestRestoreTargets, verifyTestRestoreR2Access,
} from '@/lib/backup/config';
import { listObjectsFrom, R2ListError } from '@/lib/storage/r2';

vi.mock('@/lib/storage/r2', async (original) => ({
  ...(await original<typeof import('@/lib/storage/r2')>()), listObjectsFrom: vi.fn(),
}));

const account = 'a'.repeat(32);
const hostname = `${account}.r2.cloudflarestorage.com`;
const endpoint = `https://${hostname}`;
const buckets = { R2_: 'source-bucket', BACKUP_R2_: 'backup-bucket', BACKUP_TEST_R2_: 'restore-bucket' };
const emptyListing = { objects: [], isTruncated: false, nextContinuationToken: null };

function scopedListing() {
  vi.mocked(listObjectsFrom).mockImplementation(async ({ bucket }) => {
    if (bucket === buckets.BACKUP_TEST_R2_) return emptyListing;
    throw new R2ListError(403);
  });
}

beforeEach(() => {
  vi.mocked(listObjectsFrom).mockReset();
  for (const [prefix, bucket] of Object.entries(buckets)) {
    for (const [key, value] of Object.entries({
      ACCOUNT_ID: account, ACCESS_KEY_ID: prefix + 'fixture-id', SECRET_ACCESS_KEY: prefix + 'fixture-secret',
      BUCKET_NAME: bucket, ENDPOINT: endpoint,
    })) vi.stubEnv(prefix + key, value);
  }
  vi.stubEnv('BACKUP_TEST_R2_TARGET', `${account}/${buckets.BACKUP_TEST_R2_}`);
  vi.stubEnv('BACKUP_TEST_RESTORE_ENABLED', 'true');
  vi.stubEnv('DATABASE_URL', 'postgresql://fixture@ep-app.eu-central-1.aws.neon.tech/app?sslmode=require');
  vi.stubEnv('BACKUP_TEST_DATABASE_URL', 'postgresql://fixture@ep-test.eu-central-1.aws.neon.tech/test?sslmode=require');
  vi.stubEnv('BACKUP_TEST_DATABASE_TARGET', 'ep-test.eu-central-1.aws.neon.tech:5432/test');
  for (const variable of ['DIRECT_DATABASE_URL', 'DIRECT_URL', 'DATABASE_URL_UNPOOLED']) vi.stubEnv(variable, '');
});

afterEach(() => vi.unstubAllEnvs());

describe('canonical document restore targets', () => {
  it.each([endpoint, '', endpoint + '///', `HTTPS://${hostname.toUpperCase()}.:443/`])(
    'accepts separate buckets and credentials on an equivalent account endpoint %s', (targetEndpoint) => {
      vi.stubEnv('R2_ENDPOINT', '');
      vi.stubEnv('BACKUP_TEST_R2_ENDPOINT', targetEndpoint);
      vi.stubEnv('BACKUP_TEST_R2_ACCOUNT_ID', account.toUpperCase());
      vi.stubEnv('BACKUP_TEST_R2_TARGET', `${account.toUpperCase()}/${buckets.BACKUP_TEST_R2_}`);

      const document = resolveTestRestoreTargets('DOCUMENTS');
      const full = resolveTestRestoreTargets('FULL_SYSTEM');
      expect(document.documents?.config.endpoint).toBe(endpoint);
      expect(full.documents?.identity).toBe(document.identity);
      expect(getTestRestoreAvailability()).toEqual({ DATABASE: 'READY', DOCUMENTS: 'READY', FULL_SYSTEM: 'READY' });
    },
  );

  it.each([
    [buckets.R2_, 'RESTORE_BUCKET_EQUALS_SOURCE'],
    [buckets.BACKUP_R2_, 'RESTORE_BUCKET_EQUALS_BACKUP'],
  ])('rejects an operational bucket even through an endpoint alias', (bucket, code) => {
    vi.stubEnv('BACKUP_TEST_R2_BUCKET_NAME', bucket);
    vi.stubEnv('BACKUP_TEST_R2_TARGET', `${account}/${bucket}`);
    vi.stubEnv('BACKUP_TEST_R2_ENDPOINT', `https://${hostname.toUpperCase()}.:443///`);
    expect(getTestRestoreAvailability()).toMatchObject({ DOCUMENTS: code, FULL_SYSTEM: code });
  });

  it.each([
    ['BACKUP_TEST_R2_TARGET', `${account}/another-bucket`, 'RESTORE_TARGET_MISMATCH'],
    ['BACKUP_TEST_R2_ACCESS_KEY_ID', 'BACKUP_R2_fixture-id', 'RESTORE_CREDENTIAL_REUSED'],
    ['BACKUP_TEST_R2_SECRET_ACCESS_KEY', 'R2_fixture-secret', 'RESTORE_CREDENTIAL_REUSED'],
    ['BACKUP_TEST_R2_SECRET_ACCESS_KEY', 'invalid secret', 'RESTORE_CREDENTIAL_INVALID'],
    ['BACKUP_TEST_R2_ACCESS_KEY_ID', '', 'RESTORE_TARGET_MISSING'],
    ['BACKUP_TEST_R2_TARGET', '', 'RESTORE_TARGET_MISSING'],
    ['BACKUP_TEST_R2_ENDPOINT', 'https://untrusted.example', 'RESTORE_ENDPOINT_INVALID'],
    ['BACKUP_TEST_R2_ENDPOINT', endpoint + '/not-root/..', 'RESTORE_ENDPOINT_INVALID'],
    ['BACKUP_TEST_R2_ENDPOINT', endpoint + '?scope=ambiguous', 'RESTORE_ENDPOINT_INVALID'],
    ['BACKUP_TEST_R2_ENDPOINT', 'https://' + 'b'.repeat(32) + '.r2.cloudflarestorage.com', 'RESTORE_ENDPOINT_INVALID'],
    ['R2_ENDPOINT', '"', 'RESTORE_SOURCE_CONFIG_INVALID'],
    ['BACKUP_R2_ENDPOINT', '"', 'RESTORE_BACKUP_CONFIG_INVALID'],
  ])('returns an actionable failure for %s', (name, value, code) => {
    vi.stubEnv(name, value);
    expect(getTestRestoreAvailability()).toEqual({ DATABASE: 'READY', DOCUMENTS: code, FULL_SYSTEM: code });
  });

  it('binds a jurisdictional endpoint to its own allowlist identity', () => {
    vi.stubEnv('BACKUP_TEST_R2_ENDPOINT', `https://${account}.eu.r2.cloudflarestorage.com`);
    expect(getTestRestoreAvailability().DOCUMENTS).toBe('RESTORE_TARGET_MISMATCH');
    vi.stubEnv('BACKUP_TEST_R2_TARGET', `${account}/eu/${buckets.BACKUP_TEST_R2_}`);
    expect(requireTestRestoreR2Config().identity).toContain('/eu/');
  });
});

describe('shared verifier, dashboard and worker preflight', () => {
  it('lists the isolated bucket and checks operational denial using only restore credentials', async () => {
    scopedListing();
    await expect(checkTestRestoreTargets()).resolves.toEqual({ DATABASE: 'READY', DOCUMENTS: 'READY', FULL_SYSTEM: 'READY' });
    expect(vi.mocked(listObjectsFrom).mock.calls).toHaveLength(3);
    for (const [config, options] of vi.mocked(listObjectsFrom).mock.calls) {
      expect(config.accessKeyId).toBe('BACKUP_TEST_R2_fixture-id');
      expect(config.secretAccessKey).toBe('BACKUP_TEST_R2_fixture-secret');
      expect(options).toMatchObject({ prefix: '_system-checks/restore-list-access/', maxKeys: 1, redirect: 'error' });
    }
    await expect(verifyTestRestoreR2Access(resolveTestRestoreTargets('FULL_SYSTEM').documents!)).resolves.toBeUndefined();
  });

  it.each([
    [new R2ListError(403), 'RESTORE_PERMISSION_INSUFFICIENT'],
    [new R2ListError(404), 'RESTORE_STORAGE_UNREACHABLE'],
    [new Error('offline'), 'RESTORE_STORAGE_UNREACHABLE'],
  ])('blocks an inaccessible restore target', async (error, code) => {
    vi.mocked(listObjectsFrom).mockRejectedValueOnce(error);
    await expect(checkTestRestoreTargets()).resolves.toEqual({ DATABASE: 'READY', DOCUMENTS: code, FULL_SYSTEM: code });
    expect(vi.mocked(listObjectsFrom).mock.calls).toHaveLength(1);
  });

  it.each([
    [undefined, 'RESTORE_PERMISSION_SCOPE_TOO_BROAD'],
    [new R2ListError(503), 'RESTORE_PERMISSION_SCOPE_UNVERIFIED'],
  ])('blocks when an operational permission check does not return denial', async (failure, code) => {
    vi.mocked(listObjectsFrom).mockResolvedValueOnce(emptyListing).mockRejectedValueOnce(new R2ListError(403));
    if (failure) vi.mocked(listObjectsFrom).mockRejectedValueOnce(failure);
    else vi.mocked(listObjectsFrom).mockResolvedValueOnce(emptyListing);
    await expect(checkTestRestoreTargets()).resolves.toMatchObject({ DOCUMENTS: code, FULL_SYSTEM: code });
  });

  it('matches Next env precedence in CLI processes and reproduces the malformed empty endpoint', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hafta-r2-env-fixture-'));
    const loader = new URL('../../scripts/backup/load-env.ts', import.meta.url).href;
    const script = `
      import * as loaded from ${JSON.stringify(loader)};
      (loaded.loadBackupEnvironment ?? loaded.default.loadBackupEnvironment)(process.argv[1]);
      console.log(JSON.stringify([process.env.R2_ENDPOINT, process.env.R2_TEST_PRECEDENCE]));
    `;
    const env = { ...process.env };
    delete env.R2_ENDPOINT;
    delete env.R2_TEST_PRECEDENCE;
    const read = (mode: 'development' | 'production') => JSON.parse(execFileSync(process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script, directory],
      { encoding: 'utf8', env: { ...env, NODE_ENV: mode } }));

    try {
      await writeFile(join(directory, '.env'), 'R2_ENDPOINT="""\nR2_TEST_PRECEDENCE=base\n');
      await writeFile(join(directory, '.env.development.local'), 'R2_TEST_PRECEDENCE=dev-local\n');
      await writeFile(join(directory, '.env.production.local'), 'R2_TEST_PRECEDENCE=prod-local\n');
      expect(read('development')).toEqual(['"', 'dev-local']);
      await writeFile(join(directory, '.env'), 'R2_ENDPOINT=\nR2_TEST_PRECEDENCE=base\n');
      expect(read('development')).toEqual(['', 'dev-local']);
      expect(read('production')).toEqual(['', 'prod-local']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
