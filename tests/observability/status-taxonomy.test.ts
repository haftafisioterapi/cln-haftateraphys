import { describe, expect, it } from 'vitest';
import {
  aggregateIntegrationStatus,
  presentStatus,
  resolveFreshness,
  INTEGRATION_STATUSES,
  STATUS_PRESENTATION,
} from '@/lib/observability/status';

describe('canonical status taxonomy', () => {
  it('defines a presentation for every status', () => {
    for (const status of INTEGRATION_STATUSES) {
      const presentation = presentStatus(status);
      expect(presentation.label.length).toBeGreaterThan(0);
      expect(presentation.tone).toBeTruthy();
      expect(presentation).toBe(STATUS_PRESENTATION[status]);
    }
  });

  it('never treats unknown or not-configured as operating', () => {
    expect(presentStatus('UNKNOWN').countsAsOperating).toBe(false);
    expect(presentStatus('NOT_CONFIGURED').countsAsOperating).toBe(false);
    expect(presentStatus('OUTAGE').countsAsOperating).toBe(false);
    expect(presentStatus('OPERATIONAL').countsAsOperating).toBe(true);
  });
});

describe('aggregateIntegrationStatus', () => {
  it('returns UNKNOWN when there is nothing to assess', () => {
    expect(aggregateIntegrationStatus([])).toBe('UNKNOWN');
  });

  it('escalates a critical outage to OUTAGE even when optional services are healthy', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'OUTAGE', criticality: 'critical' },
        { status: 'OPERATIONAL', criticality: 'optional' },
        { status: 'OPERATIONAL', criticality: 'important' },
      ]),
    ).toBe('OUTAGE');
  });

  it('reports DEGRADED when a critical service is slow', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'DEGRADED', criticality: 'critical' },
        { status: 'OPERATIONAL', criticality: 'important' },
      ]),
    ).toBe('DEGRADED');
  });

  it('reports DEGRADED when an important service is down but critical services are healthy', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'OPERATIONAL', criticality: 'critical' },
        { status: 'OUTAGE', criticality: 'important' },
        { status: 'OPERATIONAL', criticality: 'optional' },
      ]),
    ).toBe('DEGRADED');
  });

  it('does not let an optional outage mask an operational core', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'OPERATIONAL', criticality: 'critical' },
        { status: 'OPERATIONAL', criticality: 'important' },
        { status: 'OUTAGE', criticality: 'optional' },
        { status: 'UNKNOWN', criticality: 'optional' },
      ]),
    ).toBe('OPERATIONAL');
  });

  it('reports NOT_CONFIGURED when a required service was never configured', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'OPERATIONAL', criticality: 'critical' },
        { status: 'NOT_CONFIGURED', criticality: 'critical' },
      ]),
    ).toBe('NOT_CONFIGURED');
  });

  it('reports MAINTENANCE only when no outage or degradation exists', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'OPERATIONAL', criticality: 'critical' },
        { status: 'MAINTENANCE', criticality: 'important' },
      ]),
    ).toBe('MAINTENANCE');
    expect(
      aggregateIntegrationStatus([
        { status: 'DEGRADED', criticality: 'critical' },
        { status: 'MAINTENANCE', criticality: 'important' },
      ]),
    ).toBe('DEGRADED');
  });

  it('keeps a missing critical check visible alongside a healthy service', () => {
    expect(aggregateIntegrationStatus([
      { status: 'UNKNOWN', criticality: 'critical' },
      { status: 'OPERATIONAL', criticality: 'important' },
    ])).toBe('UNKNOWN');
  });

  it('preserves degradation of an important service', () => {
    expect(aggregateIntegrationStatus([
      { status: 'OPERATIONAL', criticality: 'critical' },
      { status: 'DEGRADED', criticality: 'important' },
    ])).toBe('DEGRADED');
  });

  it('returns UNKNOWN when every primary signal is unknown', () => {
    expect(
      aggregateIntegrationStatus([
        { status: 'UNKNOWN', criticality: 'critical' },
        { status: 'UNKNOWN', criticality: 'important' },
      ]),
    ).toBe('UNKNOWN');
  });
});

describe('freshness', () => {
  const now = new Date('2026-12-12T12:00:00Z');

  it('marks recent data fresh', () => {
    expect(resolveFreshness(new Date(now.getTime() - 30_000), 180_000, now)).toBe('fresh');
  });

  it('marks old data stale', () => {
    expect(resolveFreshness(new Date(now.getTime() - 181_000), 180_000, now)).toBe('stale');
  });

  it('distinguishes missing and invalid timestamps from fresh data', () => {
    expect(resolveFreshness(null, 180_000, now)).toBe('unknown');
    expect(resolveFreshness('not-a-date', 180_000, now)).toBe('unknown');
  });
});
