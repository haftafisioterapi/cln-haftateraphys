import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/auth/[...all]/route';
import { getAuthOriginPolicy, isAllowedAuthRequest, isAllowedAuthRequestUrl } from '@/lib/auth/origin-policy';

describe('auth origin policy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    'https://haftafisioterapi.web.id/api/auth/sign-in/email',
    'https://www.haftafisioterapi.web.id/api/auth/sign-in/email',
    'https://cln-haftafisioterapi.vercel.app/api/auth/sign-in/email',
  ])('menerima origin Production resmi dari %s', (requestUrl) => {
    expect(isAllowedAuthRequestUrl(requestUrl, 'production')).toBe(true);
  });

  it('menerima localhost:3000 hanya pada development', () => {
    const requestUrl = 'http://localhost:3000/api/auth/sign-in/email';

    expect(isAllowedAuthRequestUrl(requestUrl, 'development')).toBe(true);
    expect(isAllowedAuthRequestUrl(requestUrl, 'production')).toBe(false);
  });

  it.each([
    'https://preview-123.cln-haftafisioterapi.vercel.app/api/auth/sign-in/email',
    'https://unapproved.example/api/auth/sign-in/email',
  ])('menolak hostname yang tidak diizinkan: %s', (requestUrl) => {
    expect(isAllowedAuthRequestUrl(requestUrl, 'production')).toBe(false);
  });

  it('tidak memberi akses dari forwarded host yang tidak dipercaya', () => {
    const request = new Request('https://unapproved.example/api/auth/get-session', {
      headers: {
        host: 'unapproved.example',
        'x-forwarded-host': 'haftafisioterapi.web.id',
        'x-forwarded-proto': 'https',
      },
    });

    expect(isAllowedAuthRequest(request, 'production')).toBe(false);
  });

  it('menolak Host yang berbeda dari request URL meskipun Origin URL termasuk allowlist', () => {
    const request = new Request('https://haftafisioterapi.web.id/api/auth/get-session', {
      headers: { host: 'unapproved.example' },
    });

    expect(isAllowedAuthRequest(request, 'production')).toBe(false);
  });

  it('memakai fallback canonical dan daftar host exact per environment', () => {
    expect(getAuthOriginPolicy('development')).toMatchObject({
      allowedHosts: ['localhost:3000'],
      fallback: 'http://localhost:3000',
      protocol: 'http',
      trustedOrigins: ['http://localhost:3000'],
    });
    expect(getAuthOriginPolicy('production')).toMatchObject({
      allowedHosts: [
        'haftafisioterapi.web.id',
        'www.haftafisioterapi.web.id',
        'cln-haftafisioterapi.vercel.app',
      ],
      fallback: 'https://haftafisioterapi.web.id',
      protocol: 'https',
    });
  });

  it('menolak request auth eksternal di Route Handler sebelum memanggil Better Auth', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const request = new NextRequest('https://unapproved.example/api/auth/get-session', {
      method: 'GET',
      headers: { host: 'unapproved.example' },
    });

    const response = await GET(request);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: 'AUTH_ORIGIN_NOT_ALLOWED' });
  });
});
