import { describe, expect, it } from 'vitest';
import {
  encodeObjectKey,
  extractPreservedHeaders,
  parseListObjectsXml,
  resolveR2Endpoint,
} from '@/lib/storage/r2';
import {
  decideCopy,
  normalizeEtag,
  sanitizeError,
  sha256Hex,
  summarizeMigration,
  type MigrationEntry,
} from '@/lib/storage/r2-migration';

describe('R2 object key encoding', () => {
  it('mempertahankan pemisah folder dan meng-encode segmen berisiko', () => {
    expect(encodeObjectKey('patients/abc/file name 100%.pdf')).toBe(
      'patients/abc/file%20name%20100%25.pdf',
    );
    expect(encodeObjectKey('/patients/abc/foto.png')).toBe('patients/abc/foto.png');
    expect(encodeObjectKey('patients/abc/ruang#1?.png')).toBe(
      'patients/abc/ruang%231%3F.png',
    );
  });
});

describe('resolveR2Endpoint', () => {
  it('menurunkan endpoint dari Account ID dan menerima override tanpa slash akhir', () => {
    expect(resolveR2Endpoint('abc123')).toBe('https://abc123.r2.cloudflarestorage.com');
    expect(resolveR2Endpoint('abc123', 'https://storage.example.test/')).toBe(
      'https://storage.example.test',
    );
  });

  it('menolak endpoint dengan credential, query, atau fragment', () => {
    expect(() => resolveR2Endpoint('abc123', 'https://user:pass@storage.example.test')).toThrow();
    expect(() => resolveR2Endpoint('abc123', 'https://storage.example.test?x=1')).toThrow();
    expect(() => resolveR2Endpoint('abc123', 'https://storage.example.test#x')).toThrow();
  });
});

describe('parseListObjectsXml', () => {
  it('membaca objek, entitas XML, ukuran, dan token lanjutan', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>token&amp;next</NextContinuationToken>
  <Contents>
    <Key>patients/a&amp;b/laporan.pdf</Key>
    <LastModified>2026-01-02T03:04:05.000Z</LastModified>
    <ETag>&quot;abc123&quot;</ETag>
    <Size>1024</Size>
  </Contents>
  <Contents>
    <Key>_system-checks/check.png</Key>
    <Size>68</Size>
  </Contents>
</ListBucketResult>`;

    const page = parseListObjectsXml(xml);
    expect(page.isTruncated).toBe(true);
    expect(page.nextContinuationToken).toBe('token&next');
    expect(page.objects).toEqual([
      {
        key: 'patients/a&b/laporan.pdf',
        size: 1024,
        etag: '"abc123"',
        lastModified: '2026-01-02T03:04:05.000Z',
      },
      {
        key: '_system-checks/check.png',
        size: 68,
        etag: null,
        lastModified: null,
      },
    ]);
  });

  it('menangani halaman terakhir tanpa objek', () => {
    expect(parseListObjectsXml('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>')).toEqual({
      objects: [],
      isTruncated: false,
      nextContinuationToken: null,
    });
  });
});

describe('decideCopy (non-destruktif)', () => {
  const base = {
    sourceSize: 100,
    sourceEtag: '"etag-1"',
    targetSize: 100,
    targetEtag: '"etag-1"',
    overwrite: false,
  };

  it('menyalin bila target belum ada', () => {
    expect(decideCopy({ ...base, targetSize: null, targetEtag: null })).toBe('copy');
  });

  it('does not assume an existing object with missing HEAD size is absent', () => {
    expect(decideCopy({ ...base, targetSize: null, targetEtag: null, targetExists: true })).toBe('conflict');
    expect(decideCopy({ ...base, targetSize: null, targetEtag: null, targetExists: true, overwrite: true })).toBe('overwrite');
  });

  it('melewati objek identik', () => {
    expect(decideCopy(base)).toBe('skip-identical');
    expect(normalizeEtag('W/"etag-1"')).toBe('etag-1');
  });

  it('menandai konflik bila isi berbeda dan overwrite tidak diminta', () => {
    expect(decideCopy({ ...base, sourceEtag: '"etag-2"' })).toBe('conflict');
    expect(decideCopy({ ...base, sourceSize: 101 })).toBe('conflict');
  });

  it('hanya menimpa dengan izin eksplisit', () => {
    expect(decideCopy({ ...base, sourceEtag: '"etag-2"', overwrite: true })).toBe('overwrite');
  });

  it('konservatif bila ETag tidak tersedia', () => {
    expect(decideCopy({ ...base, sourceEtag: null, targetEtag: null })).toBe('conflict');
  });
});

describe('header dan integritas migrasi', () => {
  it('menyalin metadata aman dan membuang header otentikasi/panjang', () => {
    const headers = new Headers({
      'content-type': 'application/pdf',
      'cache-control': 'private, max-age=0',
      'content-disposition': "attachment; filename*=UTF-8''laporan.pdf",
      'x-amz-meta-original': 'laporan.pdf',
      authorization: 'AWS4-HMAC-SHA256 credential',
      'content-length': '123',
      etag: '"abc"',
    });

    expect(extractPreservedHeaders(headers)).toEqual({
      'content-type': 'application/pdf',
      'cache-control': 'private, max-age=0',
      'content-disposition': "attachment; filename*=UTF-8''laporan.pdf",
      'x-amz-meta-original': 'laporan.pdf',
    });
  });

  it('menghitung SHA-256 yang stabil', () => {
    expect(sha256Hex('hafta')).toBe(
      '328a99520150a7fb32ba9287c0363a8343437f73c82059f6414702f077f02804',
    );
  });

  it('meredaksi endpoint dan credential dari pesan error', () => {
    const config = {
      accountId: 'account',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'SECRETEXAMPLE',
      bucket: 'haftafisio-documents',
      endpoint: 'https://account.r2.cloudflarestorage.com',
    };
    const message = sanitizeError(
      new Error('gagal https://account.r2.cloudflarestorage.com AKIAEXAMPLE SECRETEXAMPLE'),
      config,
    );
    expect(message).not.toContain('account.r2.cloudflarestorage.com');
    expect(message).not.toContain('AKIAEXAMPLE');
    expect(message).not.toContain('SECRETEXAMPLE');
    expect(message).toContain('[redacted');
  });
});

describe('summarizeMigration', () => {
  it('menghitung status dan total byte', () => {
    const entries: MigrationEntry[] = [
      { key: 'a', size: 10, sourceEtag: null, status: 'copied' },
      { key: 'b', size: 20, sourceEtag: null, status: 'verified' },
      { key: 'c', size: 30, sourceEtag: null, status: 'failed' },
    ];
    expect(summarizeMigration(entries)).toMatchObject({
      total: 3,
      totalBytes: 60,
      copied: 1,
      verified: 1,
      failed: 1,
    });
  });
});
