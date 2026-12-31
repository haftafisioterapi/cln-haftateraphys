/**
 * Konfigurasi server-only Cloudflare Turnstile.
 *
 * Jangan impor modul ini dari client component. Secret key hanya dibaca di
 * sini dan dipakai oleh `verify-turnstile.ts`.
 */

import { readTurnstileCredential } from './config';

export const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function resolveTurnstileSecretKey(): string | null {
  return readTurnstileCredential(process.env.TURNSTILE_SECRET_KEY);
}

const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * Semua deployment memakai daftar hostname dari environment. Nilainya berupa
 * hostname persis seperti pada respons Siteverify, tanpa skema atau port.
 */
export function resolveTurnstileAllowedHostnames(): string[] {
  const explicit = (process.env.TURNSTILE_ALLOWED_HOSTNAMES ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  if (explicit.some((hostname) => hostname.length > 253 || !HOSTNAME_PATTERN.test(hostname))) {
    return [];
  }

  if (
    process.env.NODE_ENV === 'production' &&
    explicit.some(
      (hostname) =>
        hostname === 'localhost' || hostname.endsWith('.localhost') || /^127(?:\.\d{1,3}){3}$/.test(hostname),
    )
  ) {
    return [];
  }

  return Array.from(new Set(explicit));
}
