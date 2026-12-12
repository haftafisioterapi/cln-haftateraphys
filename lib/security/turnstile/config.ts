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

const OFFICIAL_TEST_SITE_KEY = '1x00000000000000000000AA';

export function isOfficialTestSiteKey(value: string | null | undefined): boolean {
  return typeof value === 'string' && OFFICIAL_TEST_SITE_KEYS.has(value);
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
