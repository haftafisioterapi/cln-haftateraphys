import { createHmac } from 'node:crypto';

function decodeBase32(input: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of input.toUpperCase().replace(/=+$/g, '')) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error('synthetic-totp-secret-invalid');
    bits += value.toString(2).padStart(5, '0');
  }
  const output: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) output.push(Number.parseInt(bits.slice(index, index + 8), 2));
  return Buffer.from(output);
}

export function syntheticTotp(secret: string, at = Date.now()) {
  const counter = Math.floor(at / 30_000);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}
