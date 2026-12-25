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

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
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
    expect(result.detail).toContain('Ini bukan bukti Sentry gagal');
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
      String(input).endsWith('/events/') ? response([]) : projectResponse()) as typeof fetch;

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
