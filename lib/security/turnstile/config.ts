/**
 * Satu sumber konfigurasi Turnstile yang aman untuk client dan server.
 *
 * - Sitekey boleh terekspos ke browser melalui `NEXT_PUBLIC_*`.
 * - Secret key tidak ada di modul ini; lihat `server-config.ts`.
 */

export const TURNSTILE_TOKEN_HEADER = 'x-turnstile-token';

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

/** Batas resmi panjang token Cloudflare. */
export const TURNSTILE_TOKEN_MAX_LENGTH = 2048;

/** Token berlaku 300 detik; refresh lokal sedikit lebih awal untuk margin. */
export const TURNSTILE_CLIENT_TOKEN_TTL_MS = 290_000;

/** Runtime hanya menerima kredensial widget nyata. */
export function readTurnstileCredential(value: string | undefined): string | null {
  const credential = value?.trim();
  if (!credential || /\s/.test(credential) || /^[123]x0{19,}/.test(credential)) return null;
  return credential;
}

export function resolveTurnstileSiteKey(): string | null {
  return readTurnstileCredential(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
}
