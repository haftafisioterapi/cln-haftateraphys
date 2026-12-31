import { describe, expect, it } from 'vitest';
import {
  ALERT_SEVERITY_POLICY,
  ALERT_THRESHOLDS,
  compareAlerts,
  countBySeverity,
  dedupeAlerts,
  highestSeverity,
  severityChipTone,
  sortAlerts,
  type SystemAlert,
} from '@/lib/observability/alert-policy';

function alert(overrides: Partial<SystemAlert> & Pick<SystemAlert, 'id' | 'severity'>): SystemAlert {
  return {
    domain: 'backup',
    title: 'Temuan uji',
    description: 'Deskripsi uji',
    impact: 'Dampak uji',
    service: 'Layanan uji',
    detectedAt: null,
    state: 'OPEN',
    action: null,
    evidence: 'Bukti uji',
    ...overrides,
  };
}

describe('alert severity policy', () => {
  it('defines labels, ranks, and response targets for every severity', () => {
    for (const severity of ['P0', 'P1', 'P2', 'P3'] as const) {
      const policy = ALERT_SEVERITY_POLICY[severity];
      expect(policy.label.length).toBeGreaterThan(0);
      expect(policy.definition.length).toBeGreaterThan(0);
      expect(policy.responseTarget.length).toBeGreaterThan(0);
    }
    expect(ALERT_SEVERITY_POLICY.P0.rank).toBeLessThan(ALERT_SEVERITY_POLICY.P1.rank);
    expect(ALERT_SEVERITY_POLICY.P1.rank).toBeLessThan(ALERT_SEVERITY_POLICY.P2.rank);
    expect(ALERT_SEVERITY_POLICY.P2.rank).toBeLessThan(ALERT_SEVERITY_POLICY.P3.rank);
  });

  it('maps P0/P1 to critical tone and P2 to warning', () => {
    expect(severityChipTone('P0')).toBe('critical');
    expect(severityChipTone('P1')).toBe('critical');
    expect(severityChipTone('P2')).toBe('warning');
    expect(severityChipTone('P3')).toBe('neutral');
  });

  it('keeps thresholds in one documented place', () => {
    expect(ALERT_THRESHOLDS.backupFailureCriticalWindowHours).toBeGreaterThan(0);
    expect(ALERT_THRESHOLDS.workerHeartbeatStaleMinutes).toBeGreaterThan(0);
    expect(ALERT_THRESHOLDS.schedulerHeartbeatStaleMinutes).toBeGreaterThan(
      ALERT_THRESHOLDS.workerHeartbeatStaleMinutes,
    );
  });
});

describe('alert ordering', () => {
  it('orders by severity then by most recent detection', () => {
    const items = [
      alert({ id: 'p3-old', severity: 'P3', detectedAt: '2026-12-01T00:00:00Z' }),
      alert({ id: 'p1-older', severity: 'P1', detectedAt: '2026-12-10T00:00:00Z' }),
      alert({ id: 'p0', severity: 'P0', detectedAt: '2026-12-11T00:00:00Z' }),
      alert({ id: 'p1-newer', severity: 'P1', detectedAt: '2026-12-12T00:00:00Z' }),
    ];
    const sorted = sortAlerts(items).map((item) => item.id);
    expect(sorted).toEqual(['p0', 'p1-newer', 'p1-older', 'p3-old']);
  });

  it('is a stable total order for equal severity and timestamp', () => {
    const items = [alert({ id: 'b', severity: 'P2' }), alert({ id: 'a', severity: 'P2' })];
    expect([...items].sort(compareAlerts).map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('never hides a P0 behind lower severities', () => {
    const items = [alert({ id: 'p3', severity: 'P3' }), alert({ id: 'p0', severity: 'P0' })];
    expect(sortAlerts(items)[0].id).toBe('p0');
  });
});

describe('alert deduplication', () => {
  it('collapses the same canonical identity to one alert', () => {
    const deduped = dedupeAlerts([
      alert({ id: 'backup.failed-recent', severity: 'P2' }),
      alert({ id: 'backup.failed-recent', severity: 'P1' }),
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].severity).toBe('P1');
  });

  it('keeps different identities separate', () => {
    const deduped = dedupeAlerts([
      alert({ id: 'backup.failed-recent', severity: 'P2' }),
      alert({ id: 'config.backup-incomplete', severity: 'P1' }),
    ]);
    expect(deduped).toHaveLength(2);
  });
});

describe('severity aggregation', () => {
  it('reports the highest severity and per-severity counts', () => {
    const items = [
      alert({ id: 'a', severity: 'P1' }),
      alert({ id: 'b', severity: 'P2' }),
      alert({ id: 'c', severity: 'P2' }),
    ];
    expect(highestSeverity(items)).toBe('P1');
    expect(countBySeverity(items)).toEqual({ P0: 0, P1: 1, P2: 2, P3: 0 });
  });

  it('returns null when there is no finding', () => {
    expect(highestSeverity([])).toBeNull();
  });
});
