import {
  TURNSTILE_TOKEN_MAX_LENGTH,
  isOfficialTestSiteKey,
} from './config';
import {
  TURNSTILE_SITEVERIFY_URL,
  resolveTurnstileAllowedHostnames,
  resolveTurnstileSecretKey,
} from './server-config';
import type {
  TurnstileAction,
  TurnstileFailure,
  TurnstileVerificationResult,
} from './types';

/**
 * Verifikasi token Cloudflare Turnstile — server-only.
 *
 * Jangan pernah mengimpor modul ini dari client component. Secret key tidak
 * pernah dikirim ke browser dan token mentah tidak pernah dilog.
 */

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 300;

type SiteverifyPayload = Record<string, unknown>;

type AttemptOutcome =
  | { kind: 'payload'; payload: SiteverifyPayload }
  | { kind: 'network' }
  | { kind: 'http'; status: number };

type VerifierConfig = {
  secretKey: string;
  allowedHostnames: string[];
  testMode: boolean;
};

function failure(
  reason: TurnstileFailure['reason'],
  retryable: boolean,
): TurnstileVerificationResult {
  return { ok: false, failure: { reason, retryable } };
}

function logFailure(action: TurnstileAction, reason: TurnstileFailure['reason']): void {
  // Hanya metadata aman: tanpa token, tanpa secret, tanpa data pengguna.
  console.warn(`[turnstile] verifikasi gagal action=${action} reason=${reason}`);
}

/**
 * Diagnostik konfigurasi tanpa membocorkan kredensial: hanya status boolean
 * dan jumlah hostname. Berguna saat deployment lupa mengisi env produksi.
 */
function logConfigDiagnostics(): void {
  const { secretKey, testMode } = resolveTurnstileSecretKey();
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';

  console.warn('[turnstile] konfigurasi tidak valid', {
    secretConfigured: Boolean(secretKey),
    secretIsTestKey: testMode,
    siteKeyConfigured: Boolean(siteKey),
    siteKeyIsTestKey: isOfficialTestSiteKey(siteKey),
    allowedHostnames: resolveTurnstileAllowedHostnames().length,
    nodeEnv: process.env.NODE_ENV,
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is SiteverifyPayload {
  return typeof value === 'object' && value !== null;
}

function readErrorCodes(payload: SiteverifyPayload): string[] {
  const raw = payload['error-codes'];
  if (!Array.isArray(raw)) return [];
  return raw.filter((code): code is string => typeof code === 'string');
}

function resolveVerifierConfig(): VerifierConfig | null {
  const { secretKey, testMode } = resolveTurnstileSecretKey();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!secretKey) return null;

  if (isProduction) {
    // Fail-closed: kunci uji atau sitekey uji tidak boleh mengaktifkan
    // verifikasi semu di production.
    if (testMode) return null;
    const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? '';
    if (!siteKey || isOfficialTestSiteKey(siteKey)) return null;
  }

  const allowedHostnames = resolveTurnstileAllowedHostnames();
  // Hostname tidak dapat diverifikasi tanpa allowlist tepercaya. Jangan
  // melewati pemeriksaan hanya karena konfigurasi kosong.
  if (!testMode && allowedHostnames.length === 0) return null;

  return { secretKey, allowedHostnames, testMode };
}

async function requestSiteverify(
  secretKey: string,
  token: string,
  idempotencyKey: string,
): Promise<AttemptOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret: secretKey,
        response: token,
        idempotency_key: idempotencyKey,
      }).toString(),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!response.ok) {
      return { kind: 'http', status: response.status };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { kind: 'network' };
    }

    if (!isRecord(payload) || typeof payload.success !== 'boolean') {
      return { kind: 'network' };
    }

    return { kind: 'payload', payload };
  } catch {
    return { kind: 'network' };
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyTurnstileToken(input: {
  token: string | null | undefined;
  action: TurnstileAction;
}): Promise<TurnstileVerificationResult> {
  const action = input.action;

  const config = resolveVerifierConfig();
  if (!config) {
    logConfigDiagnostics();
    logFailure(action, 'misconfigured');
    return failure('misconfigured', false);
  }

  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!token) {
    logFailure(action, 'missing_token');
    return failure('missing_token', true);
  }

  // Token asli Cloudflare dapat memuat titik/tanda baca; yang penting batas
  // panjang resmi dan tidak ada karakter kontrol/whitespace.
  if (token.length > TURNSTILE_TOKEN_MAX_LENGTH || /[\u0000-\u0020\u007f]/.test(token)) {
    logFailure(action, 'invalid_token');
    return failure('invalid_token', false);
  }

  const idempotencyKey = crypto.randomUUID();
  let finalPayload: SiteverifyPayload | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const outcome = await requestSiteverify(config.secretKey, token, idempotencyKey);

    if (outcome.kind === 'payload') {
      finalPayload = outcome.payload;
      const codes = readErrorCodes(outcome.payload);

      // `internal-error` bersifat sementara; aman diulang dengan idempotency key
      // yang sama sehingga Cloudflare mengembalikan hasil yang konsisten.
      if (codes.includes('internal-error') && attempt < MAX_ATTEMPTS) {
        await delay(RETRY_DELAY_MS);
        continue;
      }
      break;
    }

    const retryableHttp = outcome.kind === 'http' && (outcome.status >= 500 || outcome.status === 429);
    if ((outcome.kind === 'network' || retryableHttp) && attempt < MAX_ATTEMPTS) {
      await delay(RETRY_DELAY_MS);
      continue;
    }

    logFailure(action, 'unavailable');
    return failure('unavailable', true);
  }

  if (!finalPayload) {
    logFailure(action, 'unavailable');
    return failure('unavailable', true);
  }

  if (finalPayload.success !== true) {
    const codes = readErrorCodes(finalPayload);

    if (codes.includes('internal-error')) {
      logFailure(action, 'unavailable');
      return failure('unavailable', true);
    }

    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) {
      logFailure(action, 'misconfigured');
      return failure('misconfigured', false);
    }

    if (codes.includes('timeout-or-duplicate')) {
      logFailure(action, 'expired');
      return failure('expired', true);
    }

    logFailure(action, 'invalid_token');
    return failure('invalid_token', false);
  }

  // Kunci uji resmi tidak mengembalikan action/hostname. Pemeriksaan ketat
  // hanya dilakukan pada kunci produksi.
  if (!config.testMode) {
    const hostname = typeof finalPayload.hostname === 'string' ? finalPayload.hostname : '';
    if (!hostname || !config.allowedHostnames.includes(hostname.toLowerCase())) {
      logFailure(action, 'hostname_mismatch');
      return failure('hostname_mismatch', false);
    }

    const responseAction = typeof finalPayload.action === 'string' ? finalPayload.action : '';
    if (responseAction !== action) {
      logFailure(action, 'action_mismatch');
      return failure('action_mismatch', false);
    }
  }

  return { ok: true, action, testMode: config.testMode };
}
