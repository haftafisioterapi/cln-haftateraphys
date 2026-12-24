import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { appendFile, open, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { getEncryptionKeyring, type EncryptionKeyring } from './config';

/**
 * Authenticated envelope encryption for backup artifacts.
 *
 * Format (v1):
 *   magic "HFBK0001" | uint32 header length | UTF-8 JSON header | ciphertext | 16-byte GCM tag
 *
 * - AES-256-GCM, random 96-bit nonce per artifact.
 * - Header is authenticated as AAD, so a swapped key id / nonce is detected.
 * - Keys are derived from the configured 256-bit master key via HKDF-SHA256.
 * - No custom cryptography; only Node's audited crypto primitives.
 */

const MAGIC = Buffer.from('HFBK0001', 'ascii');
const HEADER_LENGTH_BYTES = 4;
const MAX_HEADER_BYTES = 4096;
export const BACKUP_ENVELOPE_PREFIX_BYTES = MAGIC.length + HEADER_LENGTH_BYTES + MAX_HEADER_BYTES;
const AUTH_TAG_BYTES = 16;
const ALGORITHM = 'AES-256-GCM';

type EnvelopeHeader = {
  v: 1;
  keyId: string;
  alg: typeof ALGORITHM;
  iv: string;
  createdAt: string;
};

export type EncryptFileResult = {
  keyId: string;
  algorithm: string;
  iv: string;
  ciphertextBytes: number;
  outputBytes: number;
};

export type DecryptFileResult = {
  keyId: string;
  header: EnvelopeHeader;
};

function deriveKey(masterKey: Buffer, purpose: string): Buffer {
  const derived = hkdfSync('sha256', masterKey, Buffer.from('hafta-backup-envelope-v1'), Buffer.from(purpose), 32);
  return Buffer.from(derived);
}

export class BackupKeyUnavailableError extends Error {
  constructor(keyId: string) {
    const label = /^[a-zA-Z0-9._-]{1,64}$/.test(keyId) ? ` "${keyId}"` : '';
    super(`Kunci enkripsi historis${label} tidak tersedia pada keyring.`);
  }
}

function encryptionKey(keyring: EncryptionKeyring, keyId: string): Buffer {
  const masterKey = keyring.keys.get(keyId);
  if (!masterKey) {
    throw new BackupKeyUnavailableError(keyId);
  }
  return deriveKey(masterKey, 'aes-256-gcm');
}

export function manifestSigningKey(keyring: EncryptionKeyring, keyId: string): Buffer {
  const masterKey = keyring.keys.get(keyId);
  if (!masterKey) {
    throw new Error(`Kunci manifest "${keyId}" tidak tersedia.`);
  }
  return deriveKey(masterKey, 'manifest-hmac-sha256');
}

function encodeHeader(header: EnvelopeHeader): Buffer {
  return Buffer.from(JSON.stringify(header), 'utf8');
}

function buildEnvelopeHeader(keyId: string): { header: EnvelopeHeader; bytes: Buffer } {
  const header: EnvelopeHeader = {
    v: 1,
    keyId,
    alg: ALGORITHM,
    iv: randomBytes(12).toString('base64'),
    createdAt: new Date().toISOString(),
  };
  return { header, bytes: encodeHeader(header) };
}

function prefixFor(headerBytes: Buffer): Buffer {
  const length = Buffer.alloc(HEADER_LENGTH_BYTES);
  length.writeUInt32BE(headerBytes.length, 0);
  return Buffer.concat([MAGIC, length, headerBytes]);
}

export async function encryptFile(inputPath: string, outputPath: string): Promise<EncryptFileResult> {
  const keyring = getEncryptionKeyring();
  const keyId = keyring.currentKeyId;
  const key = encryptionKey(keyring, keyId);
  const { header, bytes: headerBytes } = buildEnvelopeHeader(keyId);
  const iv = Buffer.from(header.iv, 'base64');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(headerBytes);

  const out = createWriteStream(outputPath, { flags: 'wx', mode: 0o600 });
  out.write(prefixFor(headerBytes));
  await pipeline(createReadStream(inputPath), cipher, out);
  const authTag = cipher.getAuthTag();
  await appendFile(outputPath, authTag, { mode: 0o600 });

  const output = await stat(outputPath);
  const input = await stat(inputPath);
  return {
    keyId,
    algorithm: ALGORITHM,
    iv: header.iv,
    ciphertextBytes: input.size,
    outputBytes: output.size,
  };
}

async function readExact(handle: Awaited<ReturnType<typeof open>>, length: number, position: number) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new Error('Arsip backup terpotong.');
  return buffer;
}

async function readEnvelope(path: string) {
  const info = await stat(path);
  const minimum = MAGIC.length + HEADER_LENGTH_BYTES + 2 + AUTH_TAG_BYTES;
  if (info.size < minimum) throw new Error('Arsip backup tidak valid atau terpotong.');

  const handle = await open(path, 'r');
  try {
    const magic = await readExact(handle, MAGIC.length, 0);
    if (!magic.equals(MAGIC)) {
      throw new Error('Format arsip backup tidak dikenali.');
    }
    const lengthBuffer = await readExact(handle, HEADER_LENGTH_BYTES, MAGIC.length);
    const headerLength = lengthBuffer.readUInt32BE(0);
    if (headerLength < 2 || headerLength > 4096) {
      throw new Error('Header arsip backup tidak valid.');
    }
    const headerStart = MAGIC.length + HEADER_LENGTH_BYTES;
    const headerBytes = await readExact(handle, headerLength, headerStart);
    let header: EnvelopeHeader;
    try {
      header = JSON.parse(headerBytes.toString('utf8')) as EnvelopeHeader;
    } catch {
      throw new Error('Header arsip backup tidak dapat dibaca.');
    }
    if (header.v !== 1 || header.alg !== ALGORITHM || typeof header.iv !== 'string') {
      throw new Error('Versi atau algoritma arsip backup tidak didukung.');
    }
    if (typeof header.keyId !== 'string' || header.keyId.length === 0) {
      throw new Error('Arsip backup tidak memiliki key id.');
    }
    const tagPosition = info.size - AUTH_TAG_BYTES;
    const authTag = await readExact(handle, AUTH_TAG_BYTES, tagPosition);
    return {
      header,
      headerBytes,
      authTag,
      cipherStart: headerStart + headerLength,
      cipherEndExclusive: tagPosition,
      size: info.size,
    };
  } finally {
    await handle.close();
  }
}

export async function decryptFile(inputPath: string, outputPath: string): Promise<DecryptFileResult> {
  const keyring = getEncryptionKeyring();
  const envelope = await readEnvelope(inputPath);
  const key = encryptionKey(keyring, envelope.header.keyId);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.header.iv, 'base64'));
  decipher.setAAD(envelope.headerBytes);
  decipher.setAuthTag(envelope.authTag);

  await pipeline(
    createReadStream(inputPath, {
      start: envelope.cipherStart,
      end: envelope.cipherEndExclusive - 1,
    }),
    decipher,
    createWriteStream(outputPath, { flags: 'wx', mode: 0o600 }),
  );

  return { keyId: envelope.header.keyId, header: envelope.header };
}

/** Read the envelope header without decrypting the archive. */
export async function inspectEncryptedFile(path: string) {
  const envelope = await readEnvelope(path);
  return {
    keyId: envelope.header.keyId,
    algorithm: envelope.header.alg,
    createdAt: envelope.header.createdAt,
    size: envelope.size,
  };
}

export function encryptBuffer(plaintext: Buffer, keyring = getEncryptionKeyring()): Buffer {
  const keyId = keyring.currentKeyId;
  const key = encryptionKey(keyring, keyId);
  const { header, bytes: headerBytes } = buildEnvelopeHeader(keyId);
  const cipher = createCipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
  cipher.setAAD(headerBytes);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([prefixFor(headerBytes), ciphertext, cipher.getAuthTag()]);
}

export class BackupArtifactKeyMissingError extends Error {
  constructor() {
    super('Arsip backup tidak memiliki key id.');
  }
}

function readBufferHeader(payload: Buffer) {
  const headerStart = MAGIC.length + HEADER_LENGTH_BYTES;
  if (payload.length < headerStart + 2 || !payload.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Format arsip manifest tidak dikenali.');
  }
  const headerLength = payload.readUInt32BE(MAGIC.length);
  if (headerLength < 2 || headerLength > MAX_HEADER_BYTES || headerStart + headerLength > payload.length) {
    throw new Error('Header arsip manifest tidak valid.');
  }
  const headerBytes = payload.subarray(headerStart, headerStart + headerLength);
  const header = JSON.parse(headerBytes.toString('utf8')) as EnvelopeHeader;
  if (!header || header.v !== 1 || header.alg !== ALGORITHM || typeof header.iv !== 'string') {
    throw new Error('Versi atau algoritma manifest tidak didukung.');
  }
  if (typeof header.keyId !== 'string' || !header.keyId.trim()) throw new BackupArtifactKeyMissingError();
  return { header, headerBytes, ciphertextStart: headerStart + headerLength };
}

export function readBackupEnvelopeKeyId(prefix: Buffer) {
  return readBufferHeader(prefix).header.keyId;
}

export function decryptBuffer(payload: Buffer, keyring = getEncryptionKeyring()): Buffer {
  const { header, headerBytes, ciphertextStart } = readBufferHeader(payload);
  if (payload.length < ciphertextStart + AUTH_TAG_BYTES) throw new Error('Arsip manifest terpotong.');
  const key = encryptionKey(keyring, header.keyId);
  const tagStart = payload.length - AUTH_TAG_BYTES;
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
  decipher.setAAD(headerBytes);
  decipher.setAuthTag(payload.subarray(tagStart));
  return Buffer.concat([decipher.update(payload.subarray(ciphertextStart, tagStart)), decipher.final()]);
}

export async function sha256File(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(
    createReadStream(path),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        bytes += chunk.length;
        hash.update(chunk);
        yield chunk;
      }
    },
    // Drain without retaining the file in memory.
    async function* (source: AsyncIterable<Buffer>) {
      for await (const _chunk of source) {
        // no-op
      }
    },
  );
  return { sha256: hash.digest('hex'), bytes };
}

export function sha256Buffer(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}
