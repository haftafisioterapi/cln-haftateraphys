/**
 * Tipe bersama Cloudflare Turnstile (client + server).
 *
 * Modul ini tidak boleh berisi secret. Secret key hanya dibaca di
 * `verify-turnstile.ts` (server-only).
 */

export const TURNSTILE_ACTIONS = {
  login: 'login',
  register: 'register',
} as const;

export type TurnstileAction = (typeof TURNSTILE_ACTIONS)[keyof typeof TURNSTILE_ACTIONS];

/** Alasan kegagalan yang dipetakan ke pesan aman untuk pengguna. */
export type TurnstileFailureReason =
  | 'missing_token'
  | 'invalid_token'
  | 'expired'
  | 'action_mismatch'
  | 'hostname_mismatch'
  | 'unavailable'
  | 'misconfigured';

export type TurnstileFailure = {
  reason: TurnstileFailureReason;
  /** True bila percobaan ulang dengan token baru masih masuk akal. */
  retryable: boolean;
};

export type TurnstileVerificationResult =
  | { ok: true; action: TurnstileAction; testMode: boolean }
  | { ok: false; failure: TurnstileFailure };
