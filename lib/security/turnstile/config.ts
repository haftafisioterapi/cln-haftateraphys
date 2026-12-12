/**
 * Satu sumber konfigurasi Turnstile untuk client dan server.
 *
 * - Sitekey boleh terekspos ke browser melalui `NEXT_PUBLIC_*`.
 * - Secret key TIDAK boleh diimpor dari modul ini; lihat `verify-turnstile.ts`.
 */

export const TURNSTILE_TOKEN_HEADER = 'x-turnstile-token';

export const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

export const TURNSTILE_SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Batas resmi panjang token Cloudflare. */
export const TURNSTILE_TOKEN_MAX_LENGTH = 2048;

/** Token berlaku 300 detik; refresh lokal sedikit lebih awal untuk margin. */
export const TURNSTILE_CLIENT_TOKEN_TTL_MS = 290_000;

/**
 * Kunci uji resmi Cloudflare. Hanya dipakai pada environment non-production
 * dan selalu ditolak oleh konfigurasi production.
 */
export const OFFICIAL_TEST_SITE_KEYS: ReadonlySet<string> = new Set([
  '1x00000000000000000000AA',
  '2x00000000000000000000AB',
  '1x00000000000000000000BB',
  '2x00000000000000000000BB',
  '3x00000000000000000000FF',
]);

export const OFFICIAL_TEST_SECRET_KEYS: ReadonlySet<string> = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

const OFFICIAL_TEST_SITE_KEY = '1x00000000000000000000AA';
const OFFICIAL_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA';

export function isOfficialTestSiteKey(value: string | null | undefined): boolean {
  return typeof value === 'string' && OFFICIAL_TEST_SITE_KEYS.has(value);
}

export function isOfficialTestSecretKey(value: string | null | undefined): boolean {
  return typeof value === 'string' && OFFICIAL_TEST_SECRET_KEYS.has(value);
}

/**
 * Sitekey yang dipakai widget.
 *
 * Di production, sitekey wajib diisi dan tidak boleh kunci uji resmi; bila
 * tidak valid hasilnya `null` sehingga form fail-closed (bukan diam-diam
 * melewati verifikasi).
 */
export function resolveTurnstileSiteKey(): string | null {
  const configured = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  if (process.env.NODE_ENV === 'production') {
    if (!configured || isOfficialTestSiteKey(configured)) return null;
    return configured;
  }

  if (configured) return configured;

  // Local development/CI tanpa konfigurasi: pakai kunci uji resmi agar alur
  // form tetap dapat diuji. Kunci uji tidak pernah dipakai di production.
  return OFFICIAL_TEST_SITE_KEY;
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
