import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyTurnstileToken } from '@/lib/security/turnstile/verify-turnstile';
import { resolveTurnstileAllowedHostnames } from '@/lib/security/turnstile/server-config';

const REAL_SITE_KEY = '0x4AAAAAAAproductionKey';
const REAL_SECRET = 'production-secret-value';
const VALID_TOKEN = '0.abcDEF_123-456.ghiJKL';

function configureProduction() {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', REAL_SITE_KEY);
  vi.stubEnv('TURNSTILE_SECRET_KEY', REAL_SECRET);
  vi.stubEnv('TURNSTILE_ALLOWED_HOSTNAMES', 'www.example.test, example.test');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://www.example.test');
}

function configureDevelopment() {
  configureProduction();
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('TURNSTILE_ALLOWED_HOSTNAMES', 'localhost,127.0.0.1');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:4010');
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetch(implementation: (...args: Parameters<typeof fetch>) => Promise<Response>) {
  const fn = vi.fn(implementation);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('verifikasi server-side Turnstile', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('mengonfigurasi hostname Production Hafta yang disetujui tanpa localhost', () => {
    configureProduction();
    vi.stubEnv(
      'TURNSTILE_ALLOWED_HOSTNAMES',
      'haftafisioterapi.web.id,www.haftafisioterapi.web.id,cln-haftafisioterapi.vercel.app',
    );

    expect(resolveTurnstileAllowedHostnames()).toEqual([
      'haftafisioterapi.web.id',
      'www.haftafisioterapi.web.id',
      'cln-haftafisioterapi.vercel.app',
    ]);
  });

  it('menolak token yang tidak ada tanpa memanggil Cloudflare', async () => {
    configureProduction();
    const fetchMock = mockFetch(async () => jsonResponse({ success: true }));

    const result = await verifyTurnstileToken({ token: null, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'missing_token', retryable: true },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('menolak token dengan karakter kontrol atau melebihi batas resmi', async () => {
    configureProduction();
    const fetchMock = mockFetch(async () => jsonResponse({ success: true }));

    const whitespace = await verifyTurnstileToken({ token: 'token dengan spasi', action: 'login' });
    const tooLong = await verifyTurnstileToken({ token: 'a'.repeat(2049), action: 'login' });

    expect(whitespace).toEqual({
      ok: false,
      failure: { reason: 'invalid_token', retryable: false },
    });
    expect(tooLong).toEqual({
      ok: false,
      failure: { reason: 'invalid_token', retryable: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('menerima token dengan action dan hostname yang sesuai', async () => {
    configureProduction();
    const fetchMock = mockFetch(async () =>
      jsonResponse({
        success: true,
        hostname: 'www.example.test',
        action: 'login',
        'error-codes': [],
      }),
    );

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({ ok: true, action: 'login' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(init?.method).toBe('POST');
    const body = new URLSearchParams(String(init?.body));
    expect(body.get('secret')).toBe(REAL_SECRET);
    expect(body.get('response')).toBe(VALID_TOKEN);
    expect(body.get('idempotency_key')).toBeTruthy();
  });

  it('menolak token dengan action berbeda (mis. token login dipakai untuk register)', async () => {
    configureProduction();
    mockFetch(async () =>
      jsonResponse({
        success: true,
        hostname: 'www.example.test',
        action: 'login',
        'error-codes': [],
      }),
    );

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'register' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'action_mismatch', retryable: false },
    });
  });

  it('menolak token register yang dipakai untuk login', async () => {
    configureProduction();
    mockFetch(async () =>
      jsonResponse({
        success: true,
        hostname: 'www.example.test',
        action: 'register',
        'error-codes': [],
      }),
    );

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'action_mismatch', retryable: false },
    });
  });

  it('menolak hostname di luar allowlist', async () => {
    configureProduction();
    mockFetch(async () =>
      jsonResponse({
        success: true,
        hostname: 'evil.example.test',
        action: 'login',
        'error-codes': [],
      }),
    );

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'hostname_mismatch', retryable: false },
    });
  });

  it('menolak token kedaluwarsa atau terpakai melalui timeout-or-duplicate', async () => {
    configureProduction();
    mockFetch(async () => jsonResponse({ success: false, 'error-codes': ['timeout-or-duplicate'] }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({ ok: false, failure: { reason: 'expired', retryable: true } });
  });

  it('memetakan token tidak valid ke invalid_token', async () => {
    configureProduction();
    mockFetch(async () => jsonResponse({ success: false, 'error-codes': ['invalid-input-response'] }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'invalid_token', retryable: false },
    });
  });

  it('menganggap secret salah sebagai misconfiguration, bukan sukses', async () => {
    configureProduction();
    mockFetch(async () => jsonResponse({ success: false, 'error-codes': ['invalid-input-secret'] }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'misconfigured', retryable: false },
    });
  });

  it.each([
    ['NEXT_PUBLIC_TURNSTILE_SITE_KEY', ''],
    ['TURNSTILE_SECRET_KEY', ''],
    ['NEXT_PUBLIC_TURNSTILE_SITE_KEY', '1x00000000000000000000AA'],
    ['TURNSTILE_SECRET_KEY', '1x0000000000000000000000000000000AA'],
  ])('menolak %s yang kosong atau berisi kunci uji di development', async (key, value) => {
    configureDevelopment();
    vi.stubEnv(key, value);
    const fetchMock = mockFetch(async () => jsonResponse({ success: true }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'misconfigured', retryable: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('menolak production tanpa allowlist hostname', async () => {
    configureProduction();
    vi.stubEnv('TURNSTILE_ALLOWED_HOSTNAMES', '');
    const fetchMock = mockFetch(async () => jsonResponse({ success: true }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'misconfigured', retryable: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['localhost', '127.0.0.1'])('menerima hostname development %s tanpa port', async (hostname) => {
    configureDevelopment();
    mockFetch(async () => jsonResponse({ success: true, hostname, action: 'register' }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'register' });

    expect(result).toEqual({ ok: true, action: 'register' });
  });

  it.each([
    [{ hostname: 'example.test', action: 'register' }, 'hostname_mismatch'],
    [{ hostname: 'localhost' }, 'action_mismatch'],
    [{ hostname: '127.0.0.1', action: 'login' }, 'action_mismatch'],
  ])('tetap memeriksa hostname dan action di development (%j)', async (fields, reason) => {
    configureDevelopment();
    mockFetch(async () => jsonResponse({ success: true, ...fields }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'register' });

    expect(result).toEqual({ ok: false, failure: { reason, retryable: false } });
  });

  it.each(['localhost', '127.0.0.1'])('menolak hostname development %s di production', async (hostname) => {
    configureProduction();
    mockFetch(async () => jsonResponse({ success: true, hostname, action: 'login' }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'hostname_mismatch', retryable: false },
    });
  });

  it.each(['localhost', '127.0.0.1', 'https://example.test', 'example.test:3000'])(
    'menolak allowlist production dengan entri tidak valid %s',
    async (hostname) => {
      configureProduction();
      vi.stubEnv('TURNSTILE_ALLOWED_HOSTNAMES', `www.example.test,${hostname}`);
      const fetchMock = mockFetch(async () => jsonResponse({ success: true }));

      const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

      expect(result).toEqual({
        ok: false,
        failure: { reason: 'misconfigured', retryable: false },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('mengulang kegagalan jaringan dengan idempotency key yang sama', async () => {
    configureProduction();
    const bodies: string[] = [];
    const fetchMock = mockFetch(async (_url, init) => {
      bodies.push(String(init?.body));
      if (bodies.length === 1) throw new TypeError('network down');
      return jsonResponse({
        success: true,
        hostname: 'www.example.test',
        action: 'login',
        'error-codes': [],
      });
    });

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({ ok: true, action: 'login' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const keys = bodies.map((body) => new URLSearchParams(body).get('idempotency_key'));
    expect(keys[0]).toBe(keys[1]);
  });

  it('mengembalikan unavailable setelah kegagalan berulang', async () => {
    configureProduction();
    const fetchMock = mockFetch(async () => {
      throw new TypeError('network down');
    });

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({ ok: false, failure: { reason: 'unavailable', retryable: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('mengulang internal-error sekali lalu gagal unavailable', async () => {
    configureProduction();
    const fetchMock = mockFetch(async () => jsonResponse({ success: false, 'error-codes': ['internal-error'] }));

    const result = await verifyTurnstileToken({ token: VALID_TOKEN, action: 'login' });

    expect(result).toEqual({ ok: false, failure: { reason: 'unavailable', retryable: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
