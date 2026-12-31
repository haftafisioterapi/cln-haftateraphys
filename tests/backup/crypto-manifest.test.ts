import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  decryptBuffer,
  decryptFile,
  encryptBuffer,
  encryptFile,
  inspectEncryptedFile,
  sha256Buffer,
  sha256File,
} from '@/lib/backup/crypto';
import { resetBackupConfigCache } from '@/lib/backup/config';
import { downloadBackupObjectToBuffer, uploadBufferToBackup } from '@/lib/backup/storage';
import {
  buildDocumentInventoryChecksum,
  canonicalJson,
  signManifest,
  verifyManifestSignature,
  type BackupManifest,
} from '@/lib/backup/manifest';

const KEY_1 = Buffer.alloc(32, 1).toString('base64');
const KEY_2 = Buffer.alloc(32, 2).toString('base64');

let directory: string;
let counter = 0;

function tempPath(name: string) {
  counter += 1;
  return join(directory, `${counter}-${name}`);
}

beforeAll(async () => {
  process.env.BACKUP_ENCRYPTION_KEY = KEY_2;
  process.env.BACKUP_ENCRYPTION_KEY_ID = 'k2';
  process.env.BACKUP_ENCRYPTION_KEYS = JSON.stringify({ k1: KEY_1, k2: KEY_2 });
  resetBackupConfigCache();
  directory = await mkdtemp(join(tmpdir(), 'hafta-backup-crypto-test-'));
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
  delete process.env.BACKUP_ENCRYPTION_KEY;
  delete process.env.BACKUP_ENCRYPTION_KEY_ID;
  delete process.env.BACKUP_ENCRYPTION_KEYS;
  resetBackupConfigCache();
});

describe('backup envelope encryption', () => {
  it('round-trips a file with AES-256-GCM and records the current key id', async () => {
    const input = tempPath('input.txt');
    const encrypted = tempPath('input.enc');
    const output = tempPath('output.txt');
    const content = Buffer.from('synthetic backup payload '.repeat(200));
    await writeFile(input, content);

    const result = await encryptFile(input, encrypted);
    expect(result.keyId).toBe('k2');
    expect(result.algorithm).toBe('AES-256-GCM');
    expect(await sha256File(input)).toEqual({
      sha256: sha256Buffer(content),
      bytes: content.length,
    });

    const envelope = await inspectEncryptedFile(encrypted);
    expect(envelope.keyId).toBe('k2');
    expect(envelope.size).toBeGreaterThan(content.length);

    const decrypted = await decryptFile(encrypted, output);
    expect(decrypted.keyId).toBe('k2');
    expect(await readFile(output)).toEqual(content);
  });

  it('detects a tampered ciphertext (auth tag failure)', async () => {
    const input = tempPath('tamper.txt');
    const encrypted = tempPath('tamper.enc');
    const output = tempPath('tamper.out');
    await writeFile(input, Buffer.alloc(4096, 7));
    await encryptFile(input, encrypted);

    const payload = await readFile(encrypted);
    payload[Math.floor(payload.length / 2)] ^= 0xff;
    await writeFile(encrypted, payload);

    await expect(decryptFile(encrypted, output)).rejects.toThrow();
  });

  it('cannot decrypt with a keyring that does not hold the key id', async () => {
    const input = tempPath('key.txt');
    const encrypted = tempPath('key.enc');
    await writeFile(input, Buffer.from('data'));
    await encryptFile(input, encrypted);

    process.env.BACKUP_ENCRYPTION_KEYS = JSON.stringify({ k1: KEY_1 });
    process.env.BACKUP_ENCRYPTION_KEY = KEY_1;
    process.env.BACKUP_ENCRYPTION_KEY_ID = 'k1';
    resetBackupConfigCache();

    await expect(inspectEncryptedFile(encrypted)).resolves.toMatchObject({ keyId: 'k2' });
    const output = tempPath('key.out');
    await expect(decryptFile(encrypted, output)).rejects.toThrow(/k2/);

    process.env.BACKUP_ENCRYPTION_KEYS = JSON.stringify({ k1: KEY_1, k2: KEY_2 });
    process.env.BACKUP_ENCRYPTION_KEY = KEY_2;
    process.env.BACKUP_ENCRYPTION_KEY_ID = 'k2';
    resetBackupConfigCache();
  });

  it('round-trips buffers (manifest payloads)', () => {
    const plaintext = Buffer.from(JSON.stringify({ hello: 'world', rows: 42 }));
    const encrypted = encryptBuffer(plaintext);
    expect(decryptBuffer(encrypted)).toEqual(plaintext);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0x01;
    expect(() => decryptBuffer(tampered)).toThrow();
  });

  it('uploads encrypted bytes with signed metadata and verifies bytes read back through the R2 adapter', async () => {
    vi.stubEnv('BACKUP_R2_ACCOUNT_ID', 'backup-test-account');
    vi.stubEnv('BACKUP_R2_ACCESS_KEY_ID', 'backup-test-access-key');
    vi.stubEnv('BACKUP_R2_SECRET_ACCESS_KEY', 'backup-test-secret-key');
    vi.stubEnv('BACKUP_R2_BUCKET_NAME', 'backup-test-bucket');
    vi.stubEnv('BACKUP_R2_ENDPOINT', 'https://backup-test.example.test');

    let uploaded: ArrayBuffer | null = null;
    const key = 'database/fixture.dump.enc';
    const plaintext = Buffer.from('Synthetic database archive');
    const encrypted = encryptBuffer(plaintext);
    const checksum = sha256Buffer(encrypted);
    const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(request.url).toBe(`https://backup-test.example.test/backup-test-bucket/${key}`);
      expect(request.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256/);
      if (request.method === 'PUT') {
        expect(request.headers.get('x-amz-meta-sha256')).toBe(checksum);
        uploaded = await request.arrayBuffer();
        return new Response(null, { status: 200 });
      }
      expect(request.method).toBe('GET');
      return new Response(uploaded, { status: 200 });
    });
    vi.stubGlobal('fetch', transport);
    try {
      await uploadBufferToBackup({ key, body: encrypted, metadata: { sha256: checksum } });
      const downloaded = await downloadBackupObjectToBuffer(key);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(sha256Buffer(downloaded)).toBe(checksum);
      expect(decryptBuffer(downloaded)).toEqual(plaintext);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe('backup manifest authenticity', () => {
  const inventory = [
    {
      sourceKey: 'patients/00000000-0000-0000-0000-000000000000/file.pdf',
      backupKey: 'documents/2026/12/12/job/objects/abc.enc',
      sizeBytes: 12,
      sha256: 'a'.repeat(64),
      contentType: 'application/pdf',
      sourceEtag: 'etag',
    },
  ];

  function manifest(): Omit<BackupManifest, 'signature'> {
    return {
      manifestVersion: '1.0',
      backupId: 'BKP-20261212-ABCDEF',
      jobId: '00000000-0000-0000-0000-000000000001',
      backupType: 'FULL_SYSTEM',
      operation: 'BACKUP',
      sourceEnvironment: 'test',
      backupFormatVersion: '1.0',
      applicationVersion: '0.0.0',
      gitCommitSha: null,
      migrationVersion: '0039',
      postgresVersion: 'PostgreSQL 17',
      snapshotReference: 'pg_dump-snapshot@2026-12-12T00:00:00.000Z',
      recoveryPointAt: '2026-12-12T00:00:00.000Z',
      startedAt: '2026-12-12T00:00:00.000Z',
      completedAt: '2026-12-12T00:05:00.000Z',
      database: {
        included: true,
        scope: ['tables'],
        tableCount: 1,
        objectCount: 10,
        limitations: [],
      },
      documents: {
        included: true,
        objectCount: 1,
        totalBytes: 12,
        inventoryChecksum: buildDocumentInventoryChecksum(inventory),
        inventory,
        prefix: 'full-system/2026/12/12/job/objects',
        consistentWithDatabase: true,
      },
      recoveryDependencies: ['key'],
      verificationStatus: 'PENDING',
    };
  }

  it('signs and verifies a manifest with HMAC-SHA256', () => {
    const signed = signManifest(manifest());
    expect(signed.signature?.algorithm).toBe('HMAC-SHA256');
    expect(verifyManifestSignature(signed)).toMatchObject({ valid: true, reason: null });
  });

  it('rejects a tampered archive checksum or injected field', () => {
    const signed = signManifest(manifest());
    const tampered = {
      ...signed,
      documents: { ...signed.documents, totalBytes: 999_999 },
    };
    expect(verifyManifestSignature(tampered).valid).toBe(false);

    const injected = { ...signed, extra: 'attacker' } as BackupManifest;
    expect(verifyManifestSignature(injected).valid).toBe(false);
  });

  it('rejects a manifest signed with an unavailable key id', () => {
    const signed = signManifest(manifest());
    const tampered = {
      ...signed,
      signature: { ...signed.signature!, keyId: 'missing' },
    };
    expect(verifyManifestSignature(tampered)).toMatchObject({
      valid: false,
      keyId: 'missing',
    });
  });

  it('produces stable canonical JSON regardless of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});
