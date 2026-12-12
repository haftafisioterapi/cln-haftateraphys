import type { TurnstileAction } from './types';

const AUTH_BASE_PATH = '/api/auth';

/**
 * Menormalkan path API auth dengan aturan yang sama seperti Better Auth
 * (buang prefix basePath dan trailing slash) agar tidak ada varian path yang
 * lolos dari pemeriksaan Turnstile.
 *
 * Mengembalikan `null` bila URL berada di luar base path `/api/auth`.
 */
export function normalizeAuthApiPath(requestUrl: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(requestUrl).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return null;
  }

  if (pathname === AUTH_BASE_PATH) return '/';
  if (!pathname.startsWith(`${AUTH_BASE_PATH}/`)) return null;

  return pathname.slice(AUTH_BASE_PATH.length).replace(/\/+$/, '') || '/';
}

/**
 * Menentukan action Turnstile dari endpoint auth yang dipanggil.
 *
 * Action berasal dari path server (tepercaya), bukan dari body/header client.
 * Semua endpoint kredensial di bawah `/sign-in/*` dan `/sign-up/*` diwajibkan
 * verifikasi agar endpoint alternatif (mis. sign-in username) tidak menjadi
 * jalur bypass.
 */
export function resolveProtectedAuthAction(
  method: string,
  requestUrl: string,
): TurnstileAction | null {
  if (method.toUpperCase() !== 'POST') return null;

  const path = normalizeAuthApiPath(requestUrl);
  if (!path) return null;

  if (path === '/sign-in' || path.startsWith('/sign-in/')) return 'login';
  if (path === '/sign-up' || path.startsWith('/sign-up/')) return 'register';

  return null;
}
