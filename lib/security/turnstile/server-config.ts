/**
 * Konfigurasi server-only Cloudflare Turnstile.
 *
 * Jangan impor modul ini dari client component. Secret key hanya dibaca di
 * sini dan dipakai oleh `verify-turnstile.ts`.
 */

export const TURNSTILE_SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const OFFICIAL_TEST_SECRET_KEYS: ReadonlySet<string> = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

const OFFICIAL_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA';

export function isOfficialTestSecretKey(value: string | null | undefined): boolean {
  return typeof value === 'string' && OFFICIAL_TEST_SECRET_KEYS.has(value);
}

/**
 * Secret key server-side.
 *
 * Nilai kosong di production akan ditolak oleh verifier (fail-closed).
 * Di luar production, kunci uji resmi dipakai bila belum dikonfigurasi.
 */
export function resolveTurnstileSecretKey(): {
  secretKey: string | null;
  testMode: boolean;
} {
  const configured = process.env.TURNSTILE_SECRET_KEY?.trim() ?? '';

  if (configured) {
    return { secretKey: configured, testMode: isOfficialTestSecretKey(configured) };
  }

  if (process.env.NODE_ENV === 'production') {
    return { secretKey: null, testMode: false };
  }

  return { secretKey: OFFICIAL_TEST_SECRET_KEY, testMode: true };
}

/**
 * Hostname yang boleh muncul pada respons Siteverify.
 *
 * Sumber tepercaya: `TURNSTILE_ALLOWED_HOSTNAMES` (dipisah koma), lalu fallback
 * ke hostname `NEXT_PUBLIC_APP_URL`. Header Host dari request tidak pernah
 * dipakai sebagai allowlist.
 */
export function resolveTurnstileAllowedHostnames(): string[] {
  const explicit = (process.env.TURNSTILE_ALLOWED_HOSTNAMES ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  if (explicit.length > 0) return Array.from(new Set(explicit));

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) return [];

  try {
    const hostname = new URL(appUrl).hostname.toLowerCase();
    return hostname ? [hostname] : [];
  } catch {
    return [];
  }
}
