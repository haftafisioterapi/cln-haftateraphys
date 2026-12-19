import type { TurnstileFailureReason } from './types';

/**
 * Kode error stabil yang dikembalikan route auth dan dipetakan client ke pesan
 * yang ramah pengguna. Kode mentah Cloudflare tidak pernah dikirim ke client.
 */
export const TURNSTILE_ERROR_CODES = {
  required: 'TURNSTILE_REQUIRED',
  invalid: 'TURNSTILE_INVALID',
  expired: 'TURNSTILE_EXPIRED',
  unavailable: 'TURNSTILE_UNAVAILABLE',
} as const;

export type TurnstileErrorCode =
  (typeof TURNSTILE_ERROR_CODES)[keyof typeof TURNSTILE_ERROR_CODES];

const MESSAGES: Record<TurnstileErrorCode, string> = {
  TURNSTILE_REQUIRED: 'Verifikasi keamanan wajib diselesaikan sebelum melanjutkan.',
  TURNSTILE_INVALID: 'Verifikasi keamanan tidak valid. Silakan coba lagi.',
  TURNSTILE_EXPIRED: 'Verifikasi keamanan telah kedaluwarsa. Silakan coba lagi.',
  TURNSTILE_UNAVAILABLE: 'Verifikasi keamanan belum dapat dilakukan. Silakan coba kembali.',
};

export type TurnstileHttpError = {
  status: number;
  code: TurnstileErrorCode;
  error: string;
};

function codeForReason(reason: TurnstileFailureReason): TurnstileErrorCode {
  switch (reason) {
    case 'missing_token':
      return TURNSTILE_ERROR_CODES.required;
    case 'expired':
      return TURNSTILE_ERROR_CODES.expired;
    case 'invalid_token':
    case 'action_mismatch':
    case 'hostname_mismatch':
      // Jangan membocorkan detail pemeriksaan keamanan ke client.
      return TURNSTILE_ERROR_CODES.invalid;
    case 'unavailable':
    case 'misconfigured':
      return TURNSTILE_ERROR_CODES.unavailable;
  }
}

export function buildTurnstileHttpError(reason: TurnstileFailureReason): TurnstileHttpError {
  const code = codeForReason(reason);
  const status =
    code === TURNSTILE_ERROR_CODES.unavailable
      ? 503
      : code === TURNSTILE_ERROR_CODES.required
        ? 400
        : 403;

  return { status, code, error: MESSAGES[code] };
}

/** Pesan client untuk kode error Turnstile; `null` bila kode bukan milik Turnstile. */
export function getTurnstileClientMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  const known = Object.values(TURNSTILE_ERROR_CODES) as string[];
  if (!known.includes(code)) return null;
  return MESSAGES[code as TurnstileErrorCode];
}
