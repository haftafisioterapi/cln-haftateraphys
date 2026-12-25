import 'server-only';

import { getSentryOptions } from './sentry-options';
import type { IntegrationStatus } from '@/lib/observability/status';

const SENTRY_API_ORIGIN = 'https://sentry.io/api/0';
const SENTRY_TIMEOUT_MS = 4_000;
const SENTRY_SUCCESS_TTL_MS = 60_000;
const SENTRY_UNKNOWN_TTL_MS = 30_000;
const SENTRY_FAILURE_TTL_MS = 15_000;
const SENTRY_RATE_LIMIT_TTL_MS = 5 * 60_000;
const SENTRY_EVENT_LOOKBACK = '7d';
const SENTRY_EVENT_PAGE_SIZE = 100;
const SENTRY_EVENT_MAX_PAGES = 5;
const SENTRY_EVENT_FRESHNESS_MS = 24 * 60 * 60_000;

export type SentryProjectVerification =
  | 'PROJECT_VERIFIED'
  | 'PROJECT_MISMATCH'
  | 'ACCESS_DENIED'
  | 'NOT_VERIFIED';

export type SentryHealthSnapshot = {
  at: number;
  status: IntegrationStatus;
  detail: string;
  latencyMs: number | null;
  configurationReady: boolean;
  stale: boolean;
  projectVerification: SentryProjectVerification;
  productionEventCount: number | null;
  latestProductionEventAt: string | null;
};

type SentryProjectResponse = {
  id?: unknown;
  slug?: unknown;
  organization?: { slug?: unknown } | null;
};

type SentryEventTag = { key?: unknown; value?: unknown };
type SentryEventResponse = {
  dateCreated?: unknown;
  environment?: unknown;
  tags?: unknown;
};

type CacheEntry = { expiresAt: number; value: SentryHealthSnapshot };

let sentryHealthCache: CacheEntry | null = null;
let sentryHealthRequest: Promise<SentryHealthSnapshot> | null = null;

function readProjectIdFromDsn(dsn: unknown): string | null {
  if (typeof dsn !== 'string' || !dsn.trim()) return null;
  try {
    const parsed = new URL(dsn);
    const validSentryIngestHost = /^(?:o\d+\.)?ingest(?:\.[a-z0-9-]+)?\.sentry\.io$/i.test(parsed.hostname);
    const projectId = parsed.pathname.split('/').filter(Boolean).at(-1);
    return validSentryIngestHost && projectId && /^\d+$/.test(projectId) ? projectId : null;
  } catch {
    return null;
  }
}

function isValidSlug(value: string) {
  return /^[a-z0-9][a-z0-9-]{0,79}$/.test(value);
}

function makeSnapshot(
  input: Omit<SentryHealthSnapshot, 'at'>,
  now: () => number,
): SentryHealthSnapshot {
  return { ...input, at: now() };
}

function getCacheTtl(status: IntegrationStatus, detail: string) {
  if (detail.includes('HTTP 429')) return SENTRY_RATE_LIMIT_TTL_MS;
  if (status === 'OPERATIONAL') return SENTRY_SUCCESS_TTL_MS;
  if (status === 'OUTAGE' || status === 'DEGRADED') return SENTRY_FAILURE_TTL_MS;
  return SENTRY_UNKNOWN_TTL_MS;
}

function cache(value: SentryHealthSnapshot, now: () => number) {
  sentryHealthCache = { value, expiresAt: now() + getCacheTtl(value.status, value.detail) };
  return value;
}

function responseFailure(
  status: number,
  phase: 'project' | 'events',
  latencyMs: number,
  now: () => number,
): SentryHealthSnapshot {
  const common = {
    latencyMs,
    configurationReady: true,
    stale: false,
    productionEventCount: null,
    latestProductionEventAt: null,
  };
  if (status === 401 || status === 403) {
    return makeSnapshot({
      ...common,
      status: 'UNKNOWN',
      projectVerification: 'ACCESS_DENIED',
      detail: status === 401
        ? 'Sentry menolak credential pemeriksaan; validitas atau akses token belum dapat diverifikasi.'
        : 'Sentry menolak akses baca project atau event; permission project:read belum terbukti tersedia.',
    }, now);
  }
  if (status === 404) {
    return makeSnapshot({
      ...common,
      status: 'UNKNOWN',
      projectVerification: phase === 'project' ? 'PROJECT_MISMATCH' : 'PROJECT_VERIFIED',
      detail: phase === 'project'
        ? 'Sentry tidak menemukan organization atau project dengan identitas yang dikonfigurasi.'
        : 'Project Sentry terverifikasi, tetapi Events API mengembalikan HTTP 404; ingestion belum dapat diverifikasi.',
    }, now);
  }
  if (status === 429) {
    return makeSnapshot({
      ...common,
      status: 'DEGRADED',
      projectVerification: phase === 'events' ? 'PROJECT_VERIFIED' : 'NOT_VERIFIED',
      detail: 'Sentry membatasi permintaan pemeriksaan (HTTP 429); pemeriksaan ditunda dengan backoff.',
    }, now);
  }
  if (status >= 500) {
    return makeSnapshot({
      ...common,
      status: 'OUTAGE',
      projectVerification: phase === 'events' ? 'PROJECT_VERIFIED' : 'NOT_VERIFIED',
      detail: `Sentry API tidak tersedia saat pemeriksaan (HTTP ${status}).`,
    }, now);
  }
  return makeSnapshot({
    ...common,
    status: 'UNKNOWN',
    projectVerification: phase === 'events' ? 'PROJECT_VERIFIED' : 'NOT_VERIFIED',
    detail: `Sentry API mengembalikan respons yang tidak dapat digunakan (HTTP ${status}); ingestion belum terverifikasi.`,
  }, now);
}

function getEventEnvironment(event: SentryEventResponse): string | null {
  if (typeof event.environment === 'string') return event.environment;
  if (!Array.isArray(event.tags)) return null;
  const environmentTag = (event.tags as SentryEventTag[]).find((tag) => tag?.key === 'environment');
  return typeof environmentTag?.value === 'string' ? environmentTag.value : null;
}

function getEventTimestamp(event: SentryEventResponse): number | null {
  if (typeof event.dateCreated !== 'string') return null;
  const timestamp = Date.parse(event.dateCreated);
  return Number.isFinite(timestamp) ? timestamp : null;
}

async function readJson(response: Response): Promise<unknown | null> {
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

type EventPageCursor = { next: string | null; complete: boolean; valid: boolean };

/** Only accept Sentry's documented Link cursor; never fetch a URL from a response header. */
function readNextEventCursor(linkHeader: string | null, expectedPath: string, eventCount: number): EventPageCursor {
  if (!linkHeader) {
    return { next: null, complete: eventCount < SENTRY_EVENT_PAGE_SIZE, valid: eventCount < SENTRY_EVENT_PAGE_SIZE };
  }

  const nextLink = linkHeader.split(/,(?=\s*<)/).find((part) => /;\s*rel="?next"?/i.test(part));
  if (!nextLink) return { next: null, complete: true, valid: true };

  const urlMatch = nextLink.match(/<([^>]+)>/);
  if (!urlMatch) return { next: null, complete: false, valid: false };
  try {
    const nextUrl = new URL(urlMatch[1]);
    if (nextUrl.protocol !== 'https:' || nextUrl.hostname !== 'sentry.io' || nextUrl.pathname !== expectedPath) {
      return { next: null, complete: false, valid: false };
    }

    const resultState = nextLink.match(/;\s*results="?(true|false)"?/i)?.[1]?.toLowerCase();
    if (resultState === 'false') return { next: null, complete: true, valid: true };

    const cursor = nextUrl.searchParams.get('cursor');
    return cursor
      ? { next: cursor, complete: false, valid: true }
      : { next: null, complete: false, valid: false };
  } catch {
    return { next: null, complete: false, valid: false };
  }
}

async function runSentryHealthCheck(fetcher: typeof fetch, now: () => number): Promise<SentryHealthSnapshot> {
  const token = process.env.SENTRY_HEALTH_READ_TOKEN?.trim();
  const organizationSlug = process.env.SENTRY_ORG_SLUG?.trim().toLowerCase() ?? '';
  const projectSlug = process.env.SENTRY_PROJECT_SLUG?.trim().toLowerCase() ?? '';
  const sentryOptions = getSentryOptions();
  const dsnProjectId = readProjectIdFromDsn(sentryOptions.dsn);
  const configurationReady = Boolean(sentryOptions.dsn);

  if (!configurationReady) {
    return makeSnapshot({
      status: 'NOT_CONFIGURED',
      detail: 'DSN Sentry tidak tersedia pada runtime ini.',
      latencyMs: null,
      configurationReady: false,
      stale: false,
      projectVerification: 'NOT_VERIFIED',
      productionEventCount: null,
      latestProductionEventAt: null,
    }, now);
  }
  if (!token) {
    return makeSnapshot({
      status: 'UNKNOWN',
      detail: 'DSN Sentry tersedia, tetapi token API read-only belum dikonfigurasi; penerimaan event belum dapat diverifikasi.',
      latencyMs: null,
      configurationReady: true,
      stale: false,
      projectVerification: 'NOT_VERIFIED',
      productionEventCount: null,
      latestProductionEventAt: null,
    }, now);
  }
  if (!isValidSlug(organizationSlug) || !isValidSlug(projectSlug) || !dsnProjectId) {
    return makeSnapshot({
      status: 'UNKNOWN',
      detail: 'Identitas organization, project, atau DSN tidak dapat divalidasi dengan format yang aman.',
      latencyMs: null,
      configurationReady: true,
      stale: false,
      projectVerification: 'NOT_VERIFIED',
      productionEventCount: null,
      latestProductionEventAt: null,
    }, now);
  }

  const expectedEnvironment = String(sentryOptions.environment ?? '').trim().toLowerCase();
  if (!expectedEnvironment) {
    return makeSnapshot({
      status: 'UNKNOWN',
      detail: 'Environment Sentry tidak tersedia; event Production tidak dapat dibedakan dari environment lain.',
      latencyMs: null,
      configurationReady: true,
      stale: false,
      projectVerification: 'NOT_VERIFIED',
      productionEventCount: null,
      latestProductionEventAt: null,
    }, now);
  }

  const startedAt = now();
  const requestHeaders = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const projectUrl = `${SENTRY_API_ORIGIN}/projects/${encodeURIComponent(organizationSlug)}/${encodeURIComponent(projectSlug)}/`;
  let projectVerified = false;

  try {
    const projectResponse = await fetcher(projectUrl, {
      method: 'GET',
      headers: requestHeaders,
      cache: 'no-store',
      signal: AbortSignal.timeout(SENTRY_TIMEOUT_MS),
    });
    const projectLatencyMs = Math.max(0, now() - startedAt);
    if (!projectResponse.ok) return responseFailure(projectResponse.status, 'project', projectLatencyMs, now);

    const project = await readJson(projectResponse) as SentryProjectResponse | null;
    const returnedProjectId = project?.id === undefined || project?.id === null ? '' : String(project.id);
    const returnedProjectSlug = typeof project?.slug === 'string' ? project.slug.toLowerCase() : '';
    const returnedOrganizationSlug = typeof project?.organization?.slug === 'string'
      ? project.organization.slug.toLowerCase()
      : '';
    if (!project || !returnedProjectId || !returnedProjectSlug || !returnedOrganizationSlug) {
      return makeSnapshot({
        status: 'UNKNOWN',
        detail: 'Sentry merespons pemeriksaan project, tetapi identitas project tidak lengkap untuk diverifikasi.',
        latencyMs: projectLatencyMs,
        configurationReady: true,
        stale: false,
        projectVerification: 'NOT_VERIFIED',
        productionEventCount: null,
        latestProductionEventAt: null,
      }, now);
    }
    if (returnedProjectId !== dsnProjectId || returnedProjectSlug !== projectSlug || returnedOrganizationSlug !== organizationSlug) {
      return makeSnapshot({
        status: 'UNKNOWN',
        detail: 'Project Sentry yang merespons tidak cocok dengan slug konfigurasi dan project ID pada DSN aplikasi.',
        latencyMs: projectLatencyMs,
        configurationReady: true,
        stale: false,
        projectVerification: 'PROJECT_MISMATCH',
        productionEventCount: null,
        latestProductionEventAt: null,
      }, now);
    }
    projectVerified = true;

    const eventsPath = `/projects/${encodeURIComponent(organizationSlug)}/${encodeURIComponent(projectSlug)}/events/`;
    const observedProductionEvents: Array<{ timestamp: number }> = [];
    let observedErrorEventCount = 0;
    let nextCursor: string | null = null;
    let queryComplete = false;

    for (let page = 0; page < SENTRY_EVENT_MAX_PAGES; page += 1) {
      const eventsUrl = new URL(`${SENTRY_API_ORIGIN}${eventsPath}`);
      eventsUrl.searchParams.set('statsPeriod', SENTRY_EVENT_LOOKBACK);
      eventsUrl.searchParams.set('per_page', String(SENTRY_EVENT_PAGE_SIZE));
      eventsUrl.searchParams.set('full', 'false');
      if (nextCursor) eventsUrl.searchParams.set('cursor', nextCursor);

      const eventsResponse = await fetcher(eventsUrl.toString(), {
        method: 'GET',
        headers: requestHeaders,
        cache: 'no-store',
        signal: AbortSignal.timeout(SENTRY_TIMEOUT_MS),
      });
      const latencyMs = Math.max(0, now() - startedAt);
      if (!eventsResponse.ok) return responseFailure(eventsResponse.status, 'events', latencyMs, now);

      const events = await readJson(eventsResponse);
      if (!Array.isArray(events) || events.some((event) => !event || typeof event !== 'object' || Array.isArray(event))) {
        return makeSnapshot({
          status: 'UNKNOWN',
          detail: 'Sentry Events API mengembalikan metadata dengan format yang tidak dapat diverifikasi.',
          latencyMs,
          configurationReady: true,
          stale: false,
          projectVerification: 'PROJECT_VERIFIED',
          productionEventCount: null,
          latestProductionEventAt: null,
        }, now);
      }

      observedErrorEventCount += events.length;
      observedProductionEvents.push(...(events as SentryEventResponse[]).flatMap((event) => {
        const environment = getEventEnvironment(event)?.trim().toLowerCase();
        const timestamp = getEventTimestamp(event);
        return environment === expectedEnvironment && timestamp !== null ? [{ timestamp }] : [];
      }));

      const pageCursor = readNextEventCursor(eventsResponse.headers.get('link'), `/api/0${eventsPath}`, events.length);
      if (!pageCursor.valid) {
        return makeSnapshot({
          status: 'UNKNOWN',
          detail: 'Sentry Events API tidak memberikan pagination cursor yang dapat diverifikasi; cakupan pencarian tidak lengkap.',
          latencyMs,
          configurationReady: true,
          stale: false,
          projectVerification: 'PROJECT_VERIFIED',
          productionEventCount: observedProductionEvents.length,
          latestProductionEventAt: null,
        }, now);
      }
      if (pageCursor.complete) {
        queryComplete = true;
        break;
      }
      nextCursor = pageCursor.next;
    }

    const latencyMs = Math.max(0, now() - startedAt);
    const productionEvents = observedProductionEvents;
    const latestTimestamp = productionEvents.reduce<number | null>(
      (latest, event) => latest === null || event.timestamp > latest ? event.timestamp : latest,
      null,
    );
    const checkedAt = now();
    const freshnessMs = latestTimestamp === null ? null : checkedAt - latestTimestamp;
    const futureEvent = freshnessMs !== null && freshnessMs < 0;
    const freshEvent = freshnessMs !== null && freshnessMs >= 0 && freshnessMs <= SENTRY_EVENT_FRESHNESS_MS;
    const latestProductionEventAt = latestTimestamp === null ? null : new Date(latestTimestamp).toISOString();

    if (freshEvent) {
      return makeSnapshot({
        status: 'OPERATIONAL',
        detail: `Sentry Events API menemukan ${productionEvents.length} event error environment ${expectedEnvironment} pada ${observedErrorEventCount} event yang diperiksa; event terakhir ${latestProductionEventAt}. Ini membuktikan ingestion error event, bukan cakupan seluruh telemetry.`,
        latencyMs,
        configurationReady: true,
        stale: false,
        projectVerification: 'PROJECT_VERIFIED',
        productionEventCount: productionEvents.length,
        latestProductionEventAt,
      }, () => checkedAt);
    }
    if (latestTimestamp !== null && freshnessMs !== null && freshnessMs > SENTRY_EVENT_FRESHNESS_MS) {
      if (!queryComplete) {
        return makeSnapshot({
          status: 'UNKNOWN',
          detail: `Event error Production terakhir yang teramati sudah lebih dari 24 jam (${latestProductionEventAt}), tetapi pagination masih memiliki hasil lain; freshness event terbaru belum dapat dipastikan.`,
          latencyMs,
          configurationReady: true,
          stale: false,
          projectVerification: 'PROJECT_VERIFIED',
          productionEventCount: productionEvents.length,
          latestProductionEventAt,
        }, () => checkedAt);
      }
      return makeSnapshot({
        status: 'UNKNOWN',
        detail: `Project Sentry terverifikasi, tetapi event terakhir environment ${expectedEnvironment} sudah lebih dari 24 jam (${latestProductionEventAt}).`,
        latencyMs,
        configurationReady: true,
        stale: true,
        projectVerification: 'PROJECT_VERIFIED',
        productionEventCount: productionEvents.length,
        latestProductionEventAt,
      }, () => checkedAt);
    }
    const noEventDetail = futureEvent
      ? 'Sentry mengembalikan timestamp event yang berada jauh di masa depan; freshness tidak dapat diverifikasi.'
      : queryComplete
        ? `Project dan API Sentry terhubung. Tidak ditemukan error event environment ${expectedEnvironment} dalam tujuh hari pada ${observedErrorEventCount} event yang diperiksa; ini tidak membuktikan ingestion untuk telemetry non-error.`
        : `Project dan API Sentry terhubung. Tidak ditemukan error event environment ${expectedEnvironment} pada ${observedErrorEventCount} event di ${SENTRY_EVENT_MAX_PAGES} halaman; masih ada hasil lanjutan sehingga cakupan belum lengkap.`;
    return makeSnapshot({
      status: 'UNKNOWN',
      detail: noEventDetail,
      latencyMs,
      configurationReady: true,
      stale: false,
      projectVerification: 'PROJECT_VERIFIED',
      productionEventCount: productionEvents.length,
      latestProductionEventAt,
    }, () => checkedAt);
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return makeSnapshot({
      status: 'DEGRADED',
      detail: timedOut
        ? 'Pemeriksaan Sentry melewati batas waktu; ingestion belum dapat diverifikasi.'
        : 'Sentry API tidak dapat dijangkau dari runtime saat pemeriksaan; ingestion belum dapat diverifikasi.',
      latencyMs: null,
      configurationReady: true,
      stale: false,
      projectVerification: projectVerified ? 'PROJECT_VERIFIED' : 'NOT_VERIFIED',
      productionEventCount: null,
      latestProductionEventAt: null,
    }, now);
  }
}

export async function checkSentryIntegration(options: {
  force?: boolean;
  fetcher?: typeof fetch;
  now?: () => number;
} = {}): Promise<SentryHealthSnapshot> {
  const now = options.now ?? Date.now;
  if (!options.force && sentryHealthCache && sentryHealthCache.expiresAt > now()) {
    return sentryHealthCache.value;
  }
  if (!options.force && sentryHealthRequest) return sentryHealthRequest;

  const fetcher = options.fetcher ?? fetch;
  const request = runSentryHealthCheck(fetcher, now).then((value) => cache(value, now));
  if (!options.force) sentryHealthRequest = request;
  try {
    return await request;
  } finally {
    if (sentryHealthRequest === request) sentryHealthRequest = null;
  }
}
