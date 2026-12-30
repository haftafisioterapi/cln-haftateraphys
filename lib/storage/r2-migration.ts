import { createHash } from 'node:crypto';
import {
  extractPreservedHeaders,
  getObjectFrom,
  headObjectFrom,
  iterateObjects,
  putObjectTo,
  type R2Config,
} from './r2';

export type MigrationStatus =
  | 'planned'
  | 'identical'
  | 'conflict'
  | 'copied'
  | 'verified'
  | 'failed';

export type MigrationEntry = {
  key: string;
  size: number;
  sourceEtag: string | null;
  targetEtag?: string | null;
  sourceSha256?: string;
  targetSha256?: string;
  status: MigrationStatus;
  attempts?: number;
  error?: string;
};

export type MigrationManifest = {
  version: 1;
  createdAt: string;
  mode: 'dry-run' | 'execute' | 'verify';
  sourceBucket: string;
  targetBucket: string;
  prefix: string | null;
  entries: MigrationEntry[];
};

export function sha256Hex(data: ArrayBuffer | ArrayBufferView | string) {
  const hash = createHash('sha256');
  if (typeof data === 'string') {
    hash.update(data);
  } else if (data instanceof ArrayBuffer) {
    hash.update(Buffer.from(data));
  } else {
    hash.update(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  }
  return hash.digest('hex');
}

export function normalizeEtag(etag: string | null | undefined) {
  if (!etag) return null;
  return etag.trim().replace(/^W\//, '').replace(/^"|"$/g, '');
}

export type CopyDecision = 'copy' | 'skip-identical' | 'conflict' | 'overwrite';

/**
 * Keputusan konservatif: target yang sudah ada tidak pernah ditimpa kecuali
 * operator meminta `--overwrite`. Target yang identik selalu dilewati.
 */
export function decideCopy(params: {
  sourceSize: number;
  sourceEtag: string | null;
  targetSize: number | null;
  targetEtag: string | null;
  targetExists?: boolean;
  overwrite: boolean;
}): CopyDecision {
  if (params.targetSize === null) {
    if (params.targetExists) return params.overwrite ? 'overwrite' : 'conflict';
    return 'copy';
  }

  const sourceEtag = normalizeEtag(params.sourceEtag);
  const targetEtag = normalizeEtag(params.targetEtag);

  if (
    params.sourceSize === params.targetSize &&
    sourceEtag !== null &&
    targetEtag !== null &&
    sourceEtag === targetEtag
  ) {
    return 'skip-identical';
  }

  return params.overwrite ? 'overwrite' : 'conflict';
}

/** Sanitasi pesan error agar endpoint/credential tidak masuk log. */
export function sanitizeError(error: unknown, config: R2Config) {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .split(config.endpoint)
    .join('[redacted-endpoint]')
    .split(config.accessKeyId)
    .join('[redacted-key]')
    .split(config.secretAccessKey)
    .join('[redacted-secret]');
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function run() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => run()),
  );
  return results;
}

export async function planMigration(params: {
  source: R2Config;
  target: R2Config;
  prefix?: string;
  overwrite: boolean;
  maxObjects: number;
  maxBytes: number;
  onProgress?: (checked: number, key: string) => void;
}): Promise<MigrationEntry[]> {
  const entries: MigrationEntry[] = [];
  let totalBytes = 0;

  for await (const object of iterateObjects(params.source, params.prefix)) {
    const targetHead = await headObjectFrom(params.target, object.key);
    const decision = decideCopy({
      sourceSize: object.size,
      sourceEtag: object.etag,
      targetSize: targetHead?.size ?? null,
      targetEtag: targetHead?.etag ?? null,
      targetExists: targetHead !== null,
      overwrite: params.overwrite,
    });

    const status: MigrationStatus =
      decision === 'skip-identical'
        ? 'identical'
        : decision === 'conflict'
          ? 'conflict'
          : 'planned';

    entries.push({
      key: object.key,
      size: object.size,
      sourceEtag: object.etag,
      targetEtag: targetHead?.etag ?? null,
      status,
    });

    totalBytes += object.size;
    if (entries.length > params.maxObjects) {
      throw new Error(
        `Jumlah objek melebihi batas aman ${params.maxObjects}. Jalankan ulang dengan --max-objects yang lebih besar bila disetujui.`,
      );
    }
    if (totalBytes > params.maxBytes) {
      throw new Error(
        `Total byte melebihi batas aman ${params.maxBytes}. Jalankan ulang dengan --max-bytes yang lebih besar bila disetujui.`,
      );
    }
    params.onProgress?.(entries.length, object.key);
  }

  return entries;
}

async function copyOne(params: {
  source: R2Config;
  target: R2Config;
  entry: MigrationEntry;
  overwrite: boolean;
}): Promise<MigrationEntry> {
  const { source, target, entry, overwrite } = params;

  const targetHead = await headObjectFrom(target, entry.key);
  if (targetHead) {
    const decision = decideCopy({
      sourceSize: entry.size,
      sourceEtag: entry.sourceEtag,
      targetSize: targetHead.size,
      targetEtag: targetHead.etag,
      targetExists: true,
      overwrite,
    });
    if (decision === 'skip-identical') {
      return { ...entry, targetEtag: targetHead.etag, status: 'identical' };
    }
    if (decision === 'conflict') {
      // ETag multipart tidak selalu MD5. Bandingkan byte sebenarnya sebelum
      // menyatakan konflik agar final sync tidak menghasilkan false positive.
      const [sourceResponse, targetResponse] = await Promise.all([
        getObjectFrom(source, entry.key),
        getObjectFrom(target, entry.key),
      ]);
      const [sourceHash, targetHash] = await Promise.all([
        sourceResponse.arrayBuffer().then(sha256Hex),
        targetResponse.arrayBuffer().then(sha256Hex),
      ]);
      if (sourceHash === targetHash) {
        return {
          ...entry,
          sourceSha256: sourceHash,
          targetSha256: targetHash,
          targetEtag: targetHead.etag,
          status: 'identical',
        };
      }
      return {
        ...entry,
        sourceSha256: sourceHash,
        targetSha256: targetHash,
        targetEtag: targetHead.etag,
        status: 'conflict',
        error: 'Objek target sudah ada dengan checksum berbeda.',
      };
    }
  }

  const sourceResponse = await getObjectFrom(source, entry.key);
  const sourceBuffer = await sourceResponse.arrayBuffer();
  const sourceSha256 = sha256Hex(sourceBuffer);

  // Deteksi objek sumber berubah sejak perencanaan (ukuran saja; ETag multipart
  // tidak selalu MD5 sehingga checksum byte penuh dipakai untuk verifikasi).
  if (sourceBuffer.byteLength !== entry.size) {
    return {
      ...entry,
      status: 'failed',
      error: 'Ukuran objek sumber berubah sejak perencanaan.',
    };
  }

  const headers = extractPreservedHeaders(sourceResponse.headers);
  await putObjectTo(target, {
    key: entry.key,
    body: sourceBuffer,
    headers,
    contentType: sourceResponse.headers.get('content-type') ?? 'application/octet-stream',
  });

  const targetHeadAfter = await headObjectFrom(target, entry.key);
  if (!targetHeadAfter) {
    return { ...entry, status: 'failed', error: 'Objek target tidak ditemukan setelah salin.' };
  }
  const targetResponse = await getObjectFrom(target, entry.key);
  const targetBuffer = await targetResponse.arrayBuffer();
  const targetSha256 = sha256Hex(targetBuffer);
  if (targetBuffer.byteLength !== sourceBuffer.byteLength || targetSha256 !== sourceSha256) {
    return {
      ...entry,
      sourceSha256,
      targetSha256,
      targetEtag: targetHeadAfter.etag,
      status: 'failed',
      error: 'Checksum SHA-256 target berbeda dengan sumber.',
    };
  }

  return {
    ...entry,
    sourceSha256,
    targetSha256,
    targetEtag: targetHeadAfter.etag,
    status: 'copied',
  };
}

/**
 * Menyalin objek yang direncanakan. Tidak pernah memanggil DELETE dan tidak
 * menghapus objek target yang tidak ada di sumber.
 */
export async function executeMigration(params: {
  source: R2Config;
  target: R2Config;
  entries: MigrationEntry[];
  overwrite: boolean;
  concurrency: number;
  retries: number;
  onProgress?: (completed: number, total: number) => void;
}): Promise<MigrationEntry[]> {
  const work = params.entries.filter(
    (entry) => entry.status === 'planned' || (entry.status === 'conflict' && params.overwrite),
  );

  let completed = 0;
  return mapLimit(work, params.concurrency, async (entry) => {
    let lastError = 'Gagal menyalin objek.';
    for (let attempt = 1; attempt <= params.retries; attempt += 1) {
      try {
        const result = await copyOne({
          source: params.source,
          target: params.target,
          entry,
          overwrite: params.overwrite,
        });
        completed += 1;
        params.onProgress?.(completed, work.length);
        return { ...result, attempts: attempt };
      } catch (error) {
        lastError = sanitizeError(error, params.source);
        if (attempt < params.retries) {
          await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
        }
      }
    }
    completed += 1;
    params.onProgress?.(completed, work.length);
    return { ...entry, status: 'failed' as const, error: lastError, attempts: params.retries };
  });
}

/** Verifikasi ulang target terhadap checksum manifest (dan sumber bila diminta). */
export async function verifyMigration(params: {
  source: R2Config;
  target: R2Config;
  entries: MigrationEntry[];
  againstSource: boolean;
  concurrency: number;
}): Promise<MigrationEntry[]> {
  return mapLimit(params.entries, params.concurrency, async (entry): Promise<MigrationEntry> => {
    try {
      const targetHead = await headObjectFrom(params.target, entry.key);
      if (!targetHead) {
        return { ...entry, status: 'failed', error: 'Objek target hilang.' };
      }
      if (targetHead.size !== null && targetHead.size !== entry.size) {
        return {
          ...entry,
          status: 'failed',
          error: 'Ukuran objek target tidak cocok dengan manifest.',
        };
      }

      let expected = entry.sourceSha256;
      let sourceHash: string | undefined;
      if (!expected || params.againstSource) {
        sourceHash = sha256Hex(await (await getObjectFrom(params.source, entry.key)).arrayBuffer());
        if (expected && sourceHash !== expected) {
          return {
            ...entry,
            status: 'failed',
            error: 'Checksum sumber berubah sejak migrasi.',
            sourceSha256: sourceHash,
          };
        }
        expected = expected ?? sourceHash;
      }

      const targetBytes = await (await getObjectFrom(params.target, entry.key)).arrayBuffer();
      const targetHash = sha256Hex(targetBytes);
      if (targetBytes.byteLength !== entry.size || targetHash !== expected) {
        return {
          ...entry,
          sourceSha256: expected,
          targetSha256: targetHash,
          status: 'failed',
          error: 'Checksum target tidak cocok dengan sumber.',
        };
      }

      return {
        ...entry,
        sourceSha256: expected,
        targetSha256: targetHash,
        targetEtag: targetHead.etag,
        status: 'verified',
      };
    } catch (error) {
      return { ...entry, status: 'failed', error: sanitizeError(error, params.target) };
    }
  });
}

export function summarizeMigration(entries: readonly MigrationEntry[]) {
  const summary: Record<MigrationStatus | 'total' | 'totalBytes', number> = {
    total: entries.length,
    totalBytes: 0,
    planned: 0,
    identical: 0,
    conflict: 0,
    copied: 0,
    verified: 0,
    failed: 0,
  };
  for (const entry of entries) {
    summary[entry.status] += 1;
    summary.totalBytes += entry.size;
  }
  return summary;
}
