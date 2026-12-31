import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Better Auth browser client origin', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('memakai origin browser saat ini untuk /api/auth', async () => {
    vi.stubEnv('BETTER_AUTH_URL', '');
    vi.stubEnv('NEXT_PUBLIC_BETTER_AUTH_URL', '');
    vi.stubEnv('NEXTAUTH_URL', '');
    vi.stubEnv('VERCEL_URL', '');
    vi.stubGlobal('window', { location: { origin: 'https://www.haftafisioterapi.web.id' } });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify(null), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { authClient } = await import('@/lib/auth/client');
    await authClient.getSession();

    expect(fetchMock).toHaveBeenCalledOnce();
    const [request] = fetchMock.mock.calls[0];
    const requestUrl = new URL(request instanceof Request ? request.url : String(request));
    expect(requestUrl.origin).toBe('https://www.haftafisioterapi.web.id');
    expect(requestUrl.pathname).toBe('/api/auth/get-session');
  });
});
