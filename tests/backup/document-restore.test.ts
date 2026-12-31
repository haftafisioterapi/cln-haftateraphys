import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getObjectFrom, headObjectFrom, iterateObjects, putFileTo } from '@/lib/storage/r2';
import { requireTestRestoreR2Config, resetBackupConfigCache } from '@/lib/backup/config';
import { backupDocumentObjects, restoreDocumentObjects, verifyApplicationReadyDocumentObjects } from '@/lib/backup/documents';
import { encryptBuffer, sha256Buffer } from '@/lib/backup/crypto';
import { buildDocumentInventoryChecksum, type BackupManifest, type DocumentInventoryEntry } from '@/lib/backup/manifest';
import type { BackupJob } from '@/lib/backup/jobs';
import { opaqueDocumentObjectKey } from '@/lib/backup/storage';

vi.mock('@/lib/storage/r2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/r2')>()),
  getObjectFrom: vi.fn(),
  headObjectFrom: vi.fn(),
  iterateObjects: vi.fn(),
  putFileTo: vi.fn(),
}));

const account = 'a'.repeat(32);
const reference = 'BKP-20261213-TEST01';
const prefix = `documents/2026/12/13/${reference}/objects`;
const restoreId = 'c26ba87a-ad9a-4b67-9cc7-e140f62b3420';
const plain = Buffer.from('synthetic document fixture');
let directory: string;

function buildManifest(inventory: DocumentInventoryEntry[]): BackupManifest {
  return {
    backupId: reference, backupType: 'DOCUMENTS', documents: {
      included: true, prefix, inventory, objectCount: inventory.length,
      totalBytes: inventory.reduce((total, entry) => total + entry.sizeBytes, 0),
      inventoryChecksum: buildDocumentInventoryChecksum(inventory), consistentWithDatabase: null,
    },
  } as BackupManifest;
}

function fixture(contentType = 'application/pdf') {
  const encrypted = encryptBuffer(plain);
  return {
    encrypted,
    entry: {
      sourceKey: 'fixtures/document.pdf',
      backupKey: opaqueDocumentObjectKey(prefix, 'fixtures/document.pdf'),
      sizeBytes: plain.length, sha256: sha256Buffer(plain),
      contentType, sourceEtag: null,
    },
  };
}

function restore(inventory: DocumentInventoryEntry[], resolveContentType?: (sourceKey: string) => Promise<string | null>, options: {
  destinationMode?: 'ISOLATED_PREFIX' | 'APPLICATION_READY';
  authorizeApplicationReady?: () => Promise<boolean>;
  resolveDocumentOwner?: (sourceKey: string) => Promise<string | null>;
} = {}) {
  return restoreDocumentObjects({
    manifest: buildManifest(inventory), target: requireTestRestoreR2Config(), restoreId, directory,
    resolveContentType,
    ...options,
    beforeWrite: async () => undefined,
  });
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hafta-doc-test-'));
  resetBackupConfigCache();
  vi.resetAllMocks();
  vi.mocked(headObjectFrom).mockResolvedValue(null);
  for (const [prefix, name] of [['R2_', 'source-fixture'], ['BACKUP_R2_', 'backup-fixture'], ['BACKUP_TEST_R2_', 'drill-fixture']]) {
    vi.stubEnv(prefix + 'ACCOUNT_ID', account);
    vi.stubEnv(prefix + 'BUCKET_NAME', name);
    vi.stubEnv(prefix + 'ACCESS_KEY_ID', name);
    vi.stubEnv(prefix + 'SECRET_ACCESS_KEY', name);
    vi.stubEnv(prefix + 'ENDPOINT', '');
  }
  vi.stubEnv('BACKUP_TEST_R2_TARGET', account + '/drill-fixture');
  vi.stubEnv('BACKUP_ENCRYPTION_KEYS', '');
  vi.stubEnv('BACKUP_ENCRYPTION_KEY_ID', 'fixture-key');
  vi.stubEnv('BACKUP_ENCRYPTION_KEY', Buffer.alloc(32, 17).toString('base64'));
});

afterEach(async () => {
  resetBackupConfigCache();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

describe('isolated document recovery', () => {
  it.each(['application/pdf', 'image/png'])('preserves authenticated %s metadata and verifies bytes on read-back', async (contentType) => {
    const { encrypted, entry } = fixture(contentType);
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    vi.mocked(putFileTo).mockImplementationOnce(async (config, request) => {
      expect(config.bucket).toBe('drill-fixture');
      expect(request.key).toBe(`drills/${restoreId}/${entry.sourceKey}`);
      expect(request.contentType).toBe(contentType);
      expect(await readFile(request.filePath)).toEqual(plain);
      return { size: plain.length, etag: null };
    });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), { headers: { 'content-type': contentType } }));
    await expect(restore([entry])).resolves.toMatchObject({
      checksumVerified: true, bytesVerified: true, objectMetadataVerified: true, objectCount: 1, totalBytes: plain.length,
      destinationMode: 'ISOLATED_PREFIX', applicationStorageResolution: 'NOT_ASSESSED',
    });
  });

  it('writes application-ready objects at the exact canonical database storage key', async () => {
    const { encrypted, entry } = fixture('application/pdf');
    const patientId = '7fcd0d44-2926-4d4b-a6c0-53d5b955ec17';
    const sourceKey = `patients/${patientId}/a65f1f9a-929e-42a4-8e3c-0d6fa0db1ee4.pdf`;
    const canonicalEntry = { ...entry, sourceKey, backupKey: opaqueDocumentObjectKey(prefix, sourceKey) };
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    vi.mocked(putFileTo).mockImplementationOnce(async (_config, request) => {
      expect(request.key).toBe(sourceKey);
      expect(request.contentType).toBe('application/pdf');
      return { size: plain.length, etag: null };
    });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), {
      headers: { 'content-type': 'application/pdf' },
    }));

    await expect(restore([canonicalEntry], undefined, {
      destinationMode: 'APPLICATION_READY',
      authorizeApplicationReady: async () => true,
      resolveDocumentOwner: async () => patientId,
    })).resolves.toMatchObject({ destinationMode: 'APPLICATION_READY', destinationCount: 1, objectMetadataVerified: true });
  });

  it('fails closed for application-ready restore without empty-target authorization or owner mapping', async () => {
    const { entry } = fixture();
    await expect(restore([entry], undefined, { destinationMode: 'APPLICATION_READY' })).rejects.toThrow(/tidak memiliki otorisasi/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('rejects an application-ready patient path bound to a different database owner', async () => {
    const { entry } = fixture();
    const patientId = '7fcd0d44-2926-4d4b-a6c0-53d5b955ec17';
    const sourceKey = `patients/${patientId}/a65f1f9a-929e-42a4-8e3c-0d6fa0db1ee4.pdf`;
    const canonicalEntry = { ...entry, sourceKey, backupKey: opaqueDocumentObjectKey(prefix, sourceKey) };
    await expect(restore([canonicalEntry], undefined, {
      destinationMode: 'APPLICATION_READY',
      authorizeApplicationReady: async () => true,
      resolveDocumentOwner: async () => 'another-patient-id',
    })).rejects.toThrow(/referensi database/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it.each([
    '../escape.pdf', '/absolute.pdf', 'patients//missing-segment.pdf', 'patients/id/../escape.pdf',
  ])('rejects non-canonical or traversing source key %s before destination writes', async (sourceKey) => {
    const { entry } = fixture();
    await expect(restore([{ ...entry, sourceKey, backupKey: opaqueDocumentObjectKey(prefix, sourceKey) }]))
      .rejects.toThrow(/Referensi artefak/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('rejects a pre-existing destination collision before writing any document', async () => {
    const { entry } = fixture();
    vi.mocked(headObjectFrom).mockResolvedValueOnce({
      size: plain.length, etag: null, lastModified: null, contentType: 'application/pdf', headers: new Headers(),
    });
    await expect(restore([entry])).rejects.toThrow(/sudah digunakan/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('application-aware verification reads canonical keys and checks bytes, size, and MIME', async () => {
    const { entry } = fixture('image/png');
    const reference = { storageKey: entry.sourceKey, patientId: 'patient-fixture', sizeBytes: plain.length, contentType: 'image/png' };
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), {
      headers: { 'content-type': 'image/png' },
    }));
    await expect(verifyApplicationReadyDocumentObjects({
      target: requireTestRestoreR2Config(), inventory: [entry], databaseReferences: [reference],
    })).resolves.toEqual({ checked: 1, missingReferences: 0, orphanObjects: 0, failed: 0 });
    expect(getObjectFrom).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'drill-fixture' }), entry.sourceKey);
  });

  it('application-aware verification distinguishes missing DB references and object metadata mismatches', async () => {
    const { entry } = fixture('application/pdf');
    const missing = await verifyApplicationReadyDocumentObjects({
      target: requireTestRestoreR2Config(), inventory: [entry], databaseReferences: [],
    });
    expect(missing).toMatchObject({ missingReferences: 0, orphanObjects: 1, failed: 1 });

    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), {
      headers: { 'content-type': 'image/png' },
    }));
    const mismatch = await verifyApplicationReadyDocumentObjects({
      target: requireTestRestoreR2Config(), inventory: [entry], databaseReferences: [{
        storageKey: entry.sourceKey, patientId: 'patient-fixture', sizeBytes: plain.length, contentType: 'application/pdf',
      }],
    });
    expect(mismatch.failed).toBe(1);
  });

  it('uses restored database MIME metadata for a legacy manifest missing Content-Type', async () => {
    const { encrypted, entry } = fixture('application/octet-stream');
    const legacy = { ...entry, contentType: null };
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    vi.mocked(putFileTo).mockImplementationOnce(async (_config, request) => {
      expect(request.contentType).toBe('image/png');
      return { size: plain.length, etag: null };
    });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), { headers: { 'content-type': 'image/png' } }));
    await expect(restore([legacy], async () => 'image/png')).resolves.toMatchObject({ objectMetadataVerified: true });
  });

  it('uses generic safe MIME without inferring it from the storage key when no trusted metadata exists', async () => {
    const { encrypted, entry } = fixture('application/octet-stream');
    const legacy = { ...entry, contentType: null };
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    vi.mocked(putFileTo).mockImplementationOnce(async (_config, request) => {
      expect(request.contentType).toBe('application/octet-stream');
      return { size: plain.length, etag: null };
    });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), { headers: { 'content-type': 'application/octet-stream' } }));
    await expect(restore([legacy])).resolves.toMatchObject({
      objectMetadataVerified: true, originalMimeFidelity: false, metadataFidelity: 'PARTIAL',
    });
  });

  it.each([
    ['rejects invalid explicit MIME metadata', 'text/html', undefined],
    ['rejects MIME that conflicts with database snapshot', 'application/pdf', async () => 'image/png'],
  ])('%s before writing', async (_label, contentType, resolveContentType) => {
    const { entry } = fixture(contentType);
    await expect(restore([entry], resolveContentType)).rejects.toThrow(/Content-Type/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('rejects read-back metadata mismatch even when plaintext checksum is intact', async () => {
    const { encrypted, entry } = fixture('application/pdf');
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    vi.mocked(putFileTo).mockResolvedValueOnce({ size: plain.length, etag: null });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), { headers: { 'content-type': 'application/octet-stream' } }));
    await expect(restore([entry])).rejects.toThrow(/Content-Type objek/);
  });

  it('treats a signed empty inventory as an empty drill', async () => {
    await expect(restore([])).resolves.toMatchObject({ objectCount: 0, totalBytes: 0, checksumVerified: true, objectMetadataVerified: true });
    expect(getObjectFrom).not.toHaveBeenCalled();
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('refuses backup and source bucket aliases as restore targets', () => {
    for (const bucket of ['source-fixture', 'backup-fixture']) {
      vi.stubEnv('BACKUP_TEST_R2_BUCKET_NAME', bucket);
      vi.stubEnv('BACKUP_TEST_R2_TARGET', account + '/' + bucket);
      expect(requireTestRestoreR2Config).toThrow(
        bucket === 'source-fixture' ? /bucket dokumen aktif/ : /bucket backup/,
      );
    }
  });

  it('rejects an altered authentication tag before writing plaintext', async () => {
    const { encrypted, entry } = fixture();
    encrypted[encrypted.length - 1] ^= 1;
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    await expect(restore([entry])).rejects.toThrow();
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('fails closed when the historical encryption key is unavailable', async () => {
    const { encrypted, entry } = fixture();
    vi.stubEnv('BACKUP_ENCRYPTION_KEY_ID', 'replacement');
    resetBackupConfigCache();
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    await expect(restore([entry])).rejects.toThrow(/tidak tersedia/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('rejects a missing artifact and checksum mismatch before writing', async () => {
    const { encrypted, entry } = fixture();
    vi.mocked(getObjectFrom).mockRejectedValueOnce(new Error('Artifact missing'));
    await expect(restore([entry])).rejects.toThrow(/missing/);
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    await expect(restore([{ ...entry, sha256: '0'.repeat(64) }])).rejects.toThrow(/Checksum/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('does not treat upload success as verified if read-back differs', async () => {
    const { encrypted, entry } = fixture();
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(encrypted)));
    vi.mocked(putFileTo).mockResolvedValueOnce({ size: plain.length, etag: null });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(Buffer.alloc(plain.length))));
    await expect(restore([entry])).rejects.toThrow(/Checksum/);
  });
});

describe('document backup capture', () => {
  const job = { reference } as BackupJob;

  it('stores an encrypted object and records evidence matching its source and artifact', async () => {
    vi.mocked(iterateObjects).mockImplementationOnce(async function* () {
      yield { key: 'fixtures/document.pdf', size: plain.length, etag: 'fixture-etag', lastModified: null };
    });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), {
      headers: { etag: '"fixture-etag"', 'content-type': 'application/pdf' },
    }));
    let stored: Buffer | undefined;
    vi.mocked(putFileTo).mockImplementationOnce(async (config, request) => {
      expect(config.bucket).toBe('backup-fixture');
      expect(request.key).toBe(opaqueDocumentObjectKey(prefix, 'fixtures/document.pdf'));
      stored = await readFile(request.filePath);
      expect(stored.equals(plain)).toBe(false);
      return { size: stored.length, etag: null };
    });

    const result = await backupDocumentObjects({ job, documentPrefix: prefix });
    expect(stored).toBeDefined();
    expect(result).toMatchObject({
      objectCount: 1, totalBytes: plain.length,
      inventory: [{
        sha256: sha256Buffer(plain), sourceEtag: 'fixture-etag', keyId: 'fixture-key',
        contentType: 'application/pdf', encryptedSha256: sha256Buffer(stored!), encryptedBytes: stored!.length,
      }],
    });
  });

  it('does not upload an object that changed after listing', async () => {
    vi.mocked(iterateObjects).mockImplementationOnce(async function* () {
      yield { key: 'fixtures/document.pdf', size: plain.length, etag: 'listed', lastModified: null };
    });
    vi.mocked(getObjectFrom).mockResolvedValueOnce(new Response(Uint8Array.from(plain), { headers: { etag: '"changed"' } }));
    await expect(backupDocumentObjects({ job, documentPrefix: prefix })).rejects.toThrow(/berubah/);
    expect(putFileTo).not.toHaveBeenCalled();
  });

  it('records an intentionally empty source separately from an unavailable source', async () => {
    vi.mocked(iterateObjects).mockImplementationOnce(async function* () {
      yield { key: '_system-checks/fixture', size: 0, etag: null, lastModified: null };
    });
    await expect(backupDocumentObjects({ job, documentPrefix: prefix })).resolves.toMatchObject({
      objectCount: 0, totalBytes: 0, inventory: [],
    });
    vi.mocked(iterateObjects).mockImplementationOnce(async function* () {
      yield* [];
      throw new Error('Source unavailable');
    });
    await expect(backupDocumentObjects({ job, documentPrefix: prefix })).rejects.toThrow(/unavailable/);
  });
});
