import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { checkSentryIntegration } from '@/lib/monitoring/sentry-health';

const projectResponse = () => new Response(JSON.stringify({
  id: '4512543267160064',
  slug: 'hafta-fisioterapi',
  organization: { slug: 'hafta-fisioterapi' },
}), { status: 200, headers: { 'Content-Type': 'application/json' } });

const event = (environment: string, dateCreated: string, extra: Record<string, unknown> = {}) => ({
  eventID: 'synthetic-event-id',
  dateCreated,
  tags: [{ key: 'environment', value: environment }],
  ...extra,
});

const response = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', ...headers },
});

function configureSentry() {
  vi.stubEnv('SENTRY_HEALTH_READ_TOKEN', 'synthetic-read-token');
  vi.stubEnv('SENTRY_ORG_SLUG', 'hafta-fisioterapi');
  vi.stubEnv('SENTRY_PROJECT_SLUG', 'hafta-fisioterapi');
  vi.stubEnv('SENTRY_DSN', 'https://public-key@o4512543254577152.ingest.us.sentry.io/4512543267160064');
  vi.stubEnv('NEXT_PUBLIC_SENTRY_ENVIRONMENT', 'production');
}

function sequenceFetcher(responses: Response[]) {
  const pending = [...responses];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
    const next = pending.shift();
    if (!next) throw new Error('Unexpected request');
    return next;
  });
  return fetcher as typeof fetch & typeof fetcher;
}

afterEach(() => vi.unstubAllEnvs());

describe('Sentry read-only integration health', () => {
  it('keeps ingestion unknown without the dedicated read-only token and does not call Sentry', async () => {
    configureSentry();
    vi.stubEnv('SENTRY_HEALTH_READ_TOKEN', '');
    const fetcher = vi.fn() as unknown as typeof fetch;

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'UNKNOWN', projectVerification: 'NOT_VERIFIED', configurationReady: true });
    expect(result.detail).toContain('token API read-only belum dikonfigurasi');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('verifies the project against the effective DSN and extracts only safe Production event metadata', async () => {
    configureSentry();
    const fetcher = sequenceFetcher([
      projectResponse(),
      response([event('production', '2026-12-25T03:00:00.000Z', {
        message: 'synthetic private message',
        user: { email: 'synthetic-person@example.test', ipAddress: '192.0.2.1' },
      })]),
    ]);

    const result = await checkSentryIntegration({
      force: true,
      fetcher,
      now: () => Date.parse('2026-12-25T03:01:00.000Z'),
    });

    expect(result).toMatchObject({
      status: 'OPERATIONAL',
      projectVerification: 'PROJECT_VERIFIED',
      productionEventCount: 1,
      latestProductionEventAt: '2026-12-25T03:00:00.000Z',
      configurationReady: true,
      stale: false,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const eventsRequest = String(fetcher.mock.calls[1]?.[0]);
    expect(eventsRequest).toContain('https://sentry.io/api/0/projects/hafta-fisioterapi/hafta-fisioterapi/events/');
    expect(eventsRequest).toContain('full=false');
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer synthetic-read-token' });
    expect(JSON.stringify(result)).not.toContain('synthetic private message');
    expect(JSON.stringify(result)).not.toContain('synthetic-person@example.test');
    expect(JSON.stringify(result)).not.toContain('192.0.2.1');
    expect(JSON.stringify(result)).not.toContain('synthetic-read-token');
  });

  it('rejects a Sentry project whose identity does not match the configured slug and DSN project ID', async () => {
    configureSentry();
    const fetcher = sequenceFetcher([response({
      id: '9999999999999999',
      slug: 'hafta-fisioterapi',
      organization: { slug: 'hafta-fisioterapi' },
    })]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'UNKNOWN', projectVerification: 'PROJECT_MISMATCH' });
    expect(result.detail).toContain('project ID pada DSN aplikasi');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not count events from a different environment as Production evidence', async () => {
    configureSentry();
    const fetcher = sequenceFetcher([projectResponse(), response([
      event('preview', '2026-12-25T03:00:00.000Z'),
      event('staging', '2026-12-25T02:59:00.000Z'),
    ])]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'UNKNOWN', projectVerification: 'PROJECT_VERIFIED', productionEventCount: 0 });
    expect(result.detail).toContain('Tidak ditemukan error event environment production');
    expect(result.detail).toContain('telemetry non-error');
  });

  it('follows a trusted Sentry cursor and finds a Production error event beyond the first 100 records', async () => {
    configureSentry();
    const firstPage = Array.from({ length: 100 }, (_, index) =>
      event('preview', `2026-12-25T03:${String(index % 60).padStart(2, '0')}:00.000Z`));
    const cursorUrl = 'https://sentry.io/api/0/projects/hafta-fisioterapi/hafta-fisioterapi/events/?cursor=page-two';
    const fetcher = sequenceFetcher([
      projectResponse(),
      response(firstPage, 200, { Link: `<${cursorUrl}>; rel="next"; results="true"; cursor="page-two"` }),
      response([event('production', '2026-12-25T03:00:00.000Z')]),
    ]);

    const result = await checkSentryIntegration({
      force: true,
      fetcher,
      now: () => Date.parse('2026-12-25T03:01:00.000Z'),
    });

    expect(result).toMatchObject({
      status: 'OPERATIONAL',
      productionEventCount: 1,
      latestProductionEventAt: '2026-12-25T03:00:00.000Z',
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(String(fetcher.mock.calls[2]?.[0])).toContain('cursor=page-two');
  });

  it('does not claim there were no Production errors when Sentry pagination remains incomplete', async () => {
    configureSentry();
    const fullNonProductionPage = Array.from({ length: 100 }, (_, index) =>
      event('preview', `2026-12-25T03:${String(index % 60).padStart(2, '0')}:00.000Z`));
    const fetcher = sequenceFetcher([
      projectResponse(),
      ...Array.from({ length: 5 }, (_, page) => response(fullNonProductionPage, 200, {
        Link: `<https://sentry.io/api/0/projects/hafta-fisioterapi/hafta-fisioterapi/events/?cursor=page-${page + 1}>; rel="next"; results="true"; cursor="page-${page + 1}"`,
      })),
    ]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'UNKNOWN', productionEventCount: 0 });
    expect(result.detail).toContain('500 event di 5 halaman');
    expect(result.detail).toContain('cakupan belum lengkap');
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it('rejects an untrusted pagination URL instead of making an arbitrary follow-up request', async () => {
    configureSentry();
    const fullPage = Array.from({ length: 100 }, () => event('preview', '2026-12-25T03:00:00.000Z'));
    const fetcher = sequenceFetcher([
      projectResponse(),
      response(fullPage, 200, {
        Link: '<https://attacker.invalid/api/0/projects/hafta-fisioterapi/hafta-fisioterapi/events/?cursor=x>; rel="next"; results="true"; cursor="x"',
      }),
    ]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'UNKNOWN', projectVerification: 'PROJECT_VERIFIED' });
    expect(result.detail).toContain('pagination cursor yang dapat diverifikasi');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps old Production events stale instead of reporting operational', async () => {
    configureSentry();
    const fetcher = sequenceFetcher([projectResponse(), response([
      event('production', '2026-12-23T03:00:00.000Z'),
    ])]);

    const result = await checkSentryIntegration({
      force: true,
      fetcher,
      now: () => Date.parse('2026-12-25T03:00:00.000Z'),
    });

    expect(result).toMatchObject({ status: 'UNKNOWN', projectVerification: 'PROJECT_VERIFIED', stale: true });
    expect(result.detail).toContain('lebih dari 24 jam');
  });

  it.each([
    [401, 'ACCESS_DENIED'],
    [403, 'ACCESS_DENIED'],
    [404, 'PROJECT_MISMATCH'],
  ] as const)('maps project API HTTP %s without calling it a provider outage', async (status, verification) => {
    configureSentry();
    const fetcher = sequenceFetcher([response({}, status)]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result.status).toBe('UNKNOWN');
    expect(result.projectVerification).toBe(verification);
    expect(result.status).not.toBe('OUTAGE');
  });

  it.each([
    [401, 'UNKNOWN'],
    [403, 'UNKNOWN'],
    [404, 'UNKNOWN'],
    [429, 'DEGRADED'],
  ] as const)('maps Events API HTTP %s after project verification', async (status, expectedStatus) => {
    configureSentry();
    const fetcher = sequenceFetcher([projectResponse(), response({}, status)]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result.status).toBe(expectedStatus);
    expect(result.projectVerification).toBe(status === 401 || status === 403 ? 'ACCESS_DENIED' : 'PROJECT_VERIFIED');
  });

  it('reports provider server errors as outage but keeps a verified project identity', async () => {
    configureSentry();
    const fetcher = sequenceFetcher([projectResponse(), response({}, 503)]);

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'OUTAGE', projectVerification: 'PROJECT_VERIFIED' });
  });

  it('handles timeout and malformed responses without returning provider payloads', async () => {
    configureSentry();
    const timeoutFetcher = vi.fn(async () => { throw new DOMException('synthetic timeout', 'TimeoutError'); }) as typeof fetch;
    const timeout = await checkSentryIntegration({ force: true, fetcher: timeoutFetcher });
    expect(timeout).toMatchObject({ status: 'DEGRADED', projectVerification: 'NOT_VERIFIED' });
    expect(JSON.stringify(timeout)).not.toContain('synthetic timeout');

    const malformedFetcher = sequenceFetcher([
      new Response('{invalid', { status: 200 }),
    ]);
    const malformed = await checkSentryIntegration({ force: true, fetcher: malformedFetcher });
    expect(malformed).toMatchObject({ status: 'UNKNOWN', projectVerification: 'NOT_VERIFIED' });

    const malformedEventsFetcher = sequenceFetcher([projectResponse(), response([null])]);
    const malformedEvents = await checkSentryIntegration({ force: true, fetcher: malformedEventsFetcher });
    expect(malformedEvents).toMatchObject({ status: 'UNKNOWN', projectVerification: 'PROJECT_VERIFIED' });
  });

  it('backs off and caches results, then rechecks after expiry', async () => {
    configureSentry();
    let clock = Date.parse('2026-12-25T03:00:00.000Z');
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/events/') ? response([]) : projectResponse()) as typeof fetch;

    const first = await checkSentryIntegration({ force: true, fetcher, now: () => clock });
    const cached = await checkSentryIntegration({ fetcher, now: () => clock });
    expect(cached).toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(2);

    clock += 60_001;
    await checkSentryIntegration({ fetcher, now: () => clock });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('uses a bounded backoff after Sentry returns HTTP 429', async () => {
    configureSentry();
    let clock = Date.parse('2026-12-25T03:00:00.000Z');
    const fetcher = sequenceFetcher([projectResponse(), response({}, 429)]);

    const first = await checkSentryIntegration({ force: true, fetcher, now: () => clock });
    const cached = await checkSentryIntegration({ fetcher, now: () => clock });
    expect(first.status).toBe('DEGRADED');
    expect(cached).toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(2);

    clock += 5 * 60_000 + 1;
    const retryFetcher = sequenceFetcher([projectResponse(), response([])]);
    await checkSentryIntegration({
      fetcher: retryFetcher,
      now: () => clock,
    });
    expect(retryFetcher).toHaveBeenCalledTimes(2);
  });

  it('refuses an untrusted DSN host before contacting Sentry', async () => {
    configureSentry();
    vi.stubEnv('SENTRY_DSN', 'https://public-key@attacker.invalid/4512543267160064');
    const fetcher = vi.fn() as unknown as typeof fetch;

    const result = await checkSentryIntegration({ force: true, fetcher });

    expect(result).toMatchObject({ status: 'UNKNOWN', projectVerification: 'NOT_VERIFIED' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
