import { open, readFile, stat } from 'node:fs/promises';
import { AwsClient } from 'aws4fetch';
import { createBackupOperationSignal } from '@/lib/backup/execution-budget';

/**
 * Satu-satunya integrasi object storage aplikasi.
 *
 * Kontrak environment (nama tidak berubah):
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME,
 *   R2_ENDPOINT (opsional; default diturunkan dari Account ID).
 *
 * `prefix` hanya dipakai tool migrasi satu kali (`R2_SOURCE_`), bukan runtime
 * aplikasi. Jangan membuat service storage kedua di tempat lain.
 */
export type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  endpoint: string;
};

export type R2ObjectHead = {
  size: number | null;
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
  headers: Headers;
};

export function parseR2ContentLength(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  const size = Number(value);
  return Number.isSafeInteger(size) ? size : null;
}

export type R2ObjectSummary = {
  key: string;
  size: number;
  etag: string | null;
  lastModified: string | null;
};

export type R2ListPage = {
  objects: R2ObjectSummary[];
  isTruncated: boolean;
  nextContinuationToken: string | null;
};

/**
 * Header yang aman dan relevan untuk disalin apa adanya saat migrasi.
 * Content-Length, ETag, dan header otentikasi tidak pernah disalin.
 */
const PRESERVED_HEADERS = [
  'content-type',
  'cache-control',
  'content-disposition',
  'content-encoding',
  'content-language',
  'expires',
] as const;

export function resolveR2Endpoint(accountId: string, explicitEndpoint?: string) {
  const endpoint = (
    explicitEndpoint?.trim() || `https://${accountId}.r2.cloudflarestorage.com`
  ).replace(/\/+$/, '');

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error('Konfigurasi R2_ENDPOINT tidak valid.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('R2_ENDPOINT harus memakai http(s).');
  }
  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    throw new Error('R2_ENDPOINT wajib HTTPS di production.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('R2_ENDPOINT tidak boleh memuat query atau fragment.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('R2_ENDPOINT tidak boleh memuat credential.');
  }

  return endpoint;
}

/**
 * Membaca konfigurasi dari environment. `prefix` default `R2_`; tool migrasi
 * memakai `R2_SOURCE_` untuk akun lama tanpa menduplikasi service runtime.
 */
export function readR2ConfigFromEnv(prefix = 'R2_'): R2Config | null {
  const read = (name: string) => process.env[`${prefix}${name}`]?.trim();
  const accountId = read('ACCOUNT_ID');
  const accessKeyId = read('ACCESS_KEY_ID');
  const secretAccessKey = read('SECRET_ACCESS_KEY');
  const bucket = read('BUCKET_NAME');
  const explicitEndpoint = read('ENDPOINT');

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    endpoint: resolveR2Endpoint(accountId, explicitEndpoint),
  };
}

export function isR2Configured() {
  try {
    return readR2ConfigFromEnv() !== null;
  } catch {
    return false;
  }
}

export function requireR2Config(): R2Config {
  const config = readR2ConfigFromEnv();
  if (!config) throw new Error('Penyimpanan dokumen belum dikonfigurasi.');
  return config;
}

export function createR2Client(config: R2Config) {
  return new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
}

/**
 * Encode setiap segmen key tanpa mengubah pemisah `/`. Object key existing
 * (mis. `patients/<uuid>/<file>.pdf`) tetap sama setelah migrasi.
 */
export function encodeObjectKey(key: string) {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function buildObjectUrl(config: R2Config, key: string) {
  return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${encodeObjectKey(key)}`;
}

function decodeXml(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function readTag(block: string, tag: string) {
  const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? decodeXml(match[1]) : null;
}

/**
 * Parser minimal ListObjectsV2 (tanpa dependency XML tambahan). Hanya membaca
 * field yang dibutuhkan; tidak pernah mencatat isi objek.
 */
export function parseListObjectsXml(xml: string): R2ListPage {
  const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].flatMap(
    ([, block]): R2ObjectSummary[] => {
      const key = readTag(block, 'Key');
      if (key === null) return [];
      const size = Number(readTag(block, 'Size') ?? '0');
      return [
        {
          key,
          size: Number.isFinite(size) ? size : 0,
          etag: readTag(block, 'ETag'),
          lastModified: readTag(block, 'LastModified'),
        },
      ];
    },
  );

  const token = readTag(xml, 'NextContinuationToken');
  return {
    objects,
    isTruncated: readTag(xml, 'IsTruncated') === 'true',
    nextContinuationToken: token && token.length > 0 ? token : null,
  };
}

/** Header yang disalin saat migrasi, termasuk custom metadata `x-amz-meta-*`. */
export function extractPreservedHeaders(headers: Headers) {
  const preserved: Record<string, string> = {};
  for (const name of PRESERVED_HEADERS) {
    const value = headers.get(name);
    if (value) preserved[name] = value;
  }
  headers.forEach((value, name) => {
    if (name.toLowerCase().startsWith('x-amz-meta-')) preserved[name.toLowerCase()] = value;
  });
  return preserved;
}

export type PutObjectParams = {
  key: string;
  body: ArrayBuffer | ArrayBufferView | string;
  contentType?: string;
  headers?: Record<string, string>;
};

/** Operasi level-rendah; dipakai runtime dan tool migrasi/verifikasi. */
export async function putObjectTo(config: R2Config, params: PutObjectParams) {
  const client = createR2Client(config);
  const headers: Record<string, string> = { ...(params.headers ?? {}) };
  if (params.contentType) headers['content-type'] = params.contentType;

  const response = await client.fetch(buildObjectUrl(config, params.key), {
    method: 'PUT',
    headers,
    // Buffer/typed array adalah BodyInit yang valid saat runtime; tipe DOM
    // membatasi ArrayBufferView ke ArrayBuffer (bukan SharedArrayBuffer).
    body: params.body as BodyInit,
    signal: createBackupOperationSignal(30 * 60_000),
  });

  if (!response.ok) {
    throw new Error(`Gagal mengunggah objek (${response.status}).`);
  }
  return response;
}

export async function getObjectFrom(config: R2Config, key: string, signal?: AbortSignal, prefixBytes?: number) {
  const client = createR2Client(config);
  const response = await client.fetch(buildObjectUrl(config, key), {
    method: 'GET',
    headers: prefixBytes ? { Range: `bytes=0-${prefixBytes - 1}` } : undefined,
    signal: signal ?? createBackupOperationSignal(30 * 60_000),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Objek tidak dapat diambil (${response.status}).`);
  }
  return response;
}

export async function headObjectFrom(config: R2Config, key: string, signal?: AbortSignal): Promise<R2ObjectHead | null> {
  const client = createR2Client(config);
  const response = await client.fetch(buildObjectUrl(config, key), {
    method: 'HEAD',
    signal: signal ?? createBackupOperationSignal(60_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Metadata objek tidak dapat dibaca (${response.status}).`);
  }
  return {
    size: parseR2ContentLength(response.headers.get('content-length')),
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
    contentType: response.headers.get('content-type'),
    headers: response.headers,
  };
}

export async function deleteObjectFrom(config: R2Config, key: string) {
  const client = createR2Client(config);
  const response = await client.fetch(buildObjectUrl(config, key), {
    method: 'DELETE',
    signal: createBackupOperationSignal(60_000),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Gagal menghapus objek (${response.status}).`);
  }
}

const MULTIPART_PART_SIZE = 8 * 1024 * 1024;

function readXmlTag(xml: string, tag: string) {
  return readTag(xml, tag);
}

/**
 * Upload a file without loading it fully into memory. Small objects use a
 * single PUT; larger objects use S3 multipart upload with abort-on-failure.
 * This is the canonical upload path for backup artifacts.
 */
export async function putFileTo(
  config: R2Config,
  params: {
    key: string;
    filePath: string;
    contentType?: string;
    headers?: Record<string, string>;
  },
): Promise<{ size: number; etag: string | null }> {
  const info = await stat(params.filePath);
  const client = createR2Client(config);
  const baseUrl = buildObjectUrl(config, params.key);

  if (info.size <= MULTIPART_PART_SIZE) {
    const response = await putObjectTo(config, {
      key: params.key,
      body: await readFile(params.filePath),
      contentType: params.contentType,
      headers: params.headers,
    });
    return { size: info.size, etag: response.headers.get('etag') };
  }

  const createUrl = new URL(baseUrl);
  createUrl.searchParams.set('uploads', '');
  const createResponse = await client.fetch(createUrl.toString(), {
    method: 'POST',
    headers: { ...(params.headers ?? {}), ...(params.contentType ? { 'content-type': params.contentType } : {}) },
    signal: createBackupOperationSignal(60_000),
  });
  if (!createResponse.ok) {
    throw new Error(`Gagal memulai multipart upload (${createResponse.status}).`);
  }
  const uploadId = readXmlTag(await createResponse.text(), 'UploadId');
  if (!uploadId) throw new Error('Multipart upload tidak mengembalikan UploadId.');

  const handle = await open(params.filePath, 'r');
  const parts: { partNumber: number; etag: string }[] = [];
  try {
    let partNumber = 1;
    let position = 0;
    while (position < info.size) {
      const length = Math.min(MULTIPART_PART_SIZE, info.size - position);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      if (bytesRead !== length) throw new Error('File backup berubah saat diunggah.');
      const partUrl = new URL(baseUrl);
      partUrl.searchParams.set('partNumber', String(partNumber));
      partUrl.searchParams.set('uploadId', uploadId);
      const partResponse = await client.fetch(partUrl.toString(), {
        method: 'PUT',
        body: buffer,
        signal: createBackupOperationSignal(30 * 60_000),
      });
      if (!partResponse.ok) {
        throw new Error(`Gagal mengunggah bagian ${partNumber} (${partResponse.status}).`);
      }
      const etag = partResponse.headers.get('etag');
      if (!etag) throw new Error(`Bagian ${partNumber} tidak mengembalikan ETag.`);
      parts.push({ partNumber, etag });
      partNumber += 1;
      position += length;
    }

    const completeUrl = new URL(baseUrl);
    completeUrl.searchParams.set('uploadId', uploadId);
    const completeBody = `<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload>${parts
      .map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${part.etag}</ETag></Part>`)
      .join('')}</CompleteMultipartUpload>`;
    const completeResponse = await client.fetch(completeUrl.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/xml' },
      body: completeBody,
      signal: createBackupOperationSignal(60_000),
    });
    if (!completeResponse.ok) {
      throw new Error(`Gagal menyelesaikan multipart upload (${completeResponse.status}).`);
    }
    const etag = readXmlTag(await completeResponse.text(), 'ETag');
    return { size: info.size, etag };
  } catch (error) {
    try {
      const abortUrl = new URL(baseUrl);
      abortUrl.searchParams.set('uploadId', uploadId);
      await client.fetch(abortUrl.toString(), {
        method: 'DELETE',
        signal: createBackupOperationSignal(30_000),
      });
    } catch {
      // Best-effort abort; the bucket lifecycle rule must still clean up.
    }
    throw error;
  } finally {
    await handle.close();
  }
}

/** Short-lived presigned GET. Callers must never persist or log the URL. */
export async function createPresignedGetUrl(config: R2Config, key: string, expiresSeconds: number) {
  const safeSeconds = Math.max(10, Math.min(900, Math.trunc(expiresSeconds)));
  const client = createR2Client(config);
  const url = new URL(buildObjectUrl(config, key));
  url.searchParams.set('X-Amz-Expires', String(safeSeconds));
  const signed = await client.sign(url.toString(), {
    method: 'GET',
    aws: { signQuery: true },
  });
  return { url: signed.url, expiresSeconds: safeSeconds };
}

export class R2ListError extends Error {
  constructor(readonly status: number) {
    super(`Daftar objek tidak dapat dibaca (${status}).`);
  }
}

export async function listObjectsFrom(
  config: R2Config,
  params?: { prefix?: string; continuationToken?: string; maxKeys?: number; signal?: AbortSignal; redirect?: RequestRedirect },
): Promise<R2ListPage> {
  const client = createR2Client(config);
  const url = new URL(`${config.endpoint}/${encodeURIComponent(config.bucket)}`);
  url.searchParams.set('list-type', '2');
  url.searchParams.set('max-keys', String(params?.maxKeys ?? 1000));
  if (params?.prefix) url.searchParams.set('prefix', params.prefix);
  if (params?.continuationToken) {
    url.searchParams.set('continuation-token', params.continuationToken);
  }

  const response = await client.fetch(url.toString(), {
    method: 'GET',
    redirect: params?.redirect,
    signal: params?.signal ?? createBackupOperationSignal(5 * 60_000),
  });
  if (!response.ok) {
    throw new R2ListError(response.status);
  }
  return parseListObjectsXml(await response.text());
}

/** Iterasi seluruh objek dengan pagination; tidak menyimpan daftar di memori. */
export async function* iterateObjects(config: R2Config, prefix?: string) {
  let token: string | undefined;
  for (;;) {
    const page = await listObjectsFrom(config, {
      prefix,
      continuationToken: token,
      maxKeys: 1000,
    });
    for (const object of page.objects) yield object;
    if (!page.isTruncated || !page.nextContinuationToken) return;
    token = page.nextContinuationToken;
  }
}

// ── API runtime aplikasi ─────────────────────────────────────────────────────

export async function uploadObject(params: {
  key: string;
  body: ArrayBuffer;
  contentType: string;
}) {
  return putObjectTo(requireR2Config(), params);
}

export async function getObject(key: string) {
  return getObjectFrom(requireR2Config(), key);
}

export async function deleteObject(key: string) {
  try {
    await deleteObjectFrom(requireR2Config(), key);
  } catch {
    // Best-effort cleanup; never block the main flow.
  }
}
