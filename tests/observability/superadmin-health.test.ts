import { describe, expect, it } from 'vitest';
import {
  describeEmailAcceptanceEvidence,
  getFullSystemRpoPolicyNote,
  isBackupFailureUnrecovered,
  resolveBackupStorageStatus,
  resolveBackupWorkerHealth,
  resolveEmailIntegrationStatus,
} from '@/lib/observability/superadmin-health';

const now = new Date('2026-12-22T03:00:00.000Z');
const recent = '2026-12-22T02:55:00.000Z';
const stale = '2026-12-22T02:40:00.000Z';
const veryStale = '2026-12-22T00:00:00.000Z';
const expiredEmailEvidence = '2026-12-20T00:00:00.000Z';

describe('Super Admin infrastructure health evidence', () => {
  it('reports accessible R2 as operational and keeps archive health separate', () => {
    expect(resolveBackupStorageStatus({ configured: true, probe: 'CONNECTED', latencyMs: 120 })).toEqual({
      status: 'OPERATIONAL', label: undefined,
    });
  });

  it('reports high latency as degraded with a latency label, not an access outage', () => {
    expect(resolveBackupStorageStatus({ configured: true, probe: 'CONNECTED', latencyMs: 3_001 })).toEqual({
      status: 'DEGRADED', label: 'Latensi tinggi',
    });
  });

  it('reports failed R2 access and missing configuration distinctly', () => {
    expect(resolveBackupStorageStatus({ configured: true, probe: 'DISCONNECTED', latencyMs: null }).status).toBe('OUTAGE');
    expect(resolveBackupStorageStatus({ configured: false, probe: 'NOT_CONFIGURED', latencyMs: null }).status).toBe('NOT_CONFIGURED');
  });

  it('does not mark a worker critical merely because it is idle', () => {
    const result = resolveBackupWorkerHealth({
      now,
      activeJobs: 0,
      workerConfigured: false,
      workerHeartbeatAt: veryStale,
      schedulerHeartbeatAt: recent,
      latestSuccessfulAt: '2026-12-22T02:05:00.000Z',
      latestFailureAt: null,
    });

    expect(result).toMatchObject({ status: 'UNKNOWN', statusLabel: 'Idle', configurationReady: true, stale: false });
    expect(result.detail).toContain('tidak ada job aktif');
  });

  it('marks an active job stale only when its worker heartbeat is stale', () => {
    const result = resolveBackupWorkerHealth({
      now,
      activeJobs: 1,
      workerConfigured: true,
      workerHeartbeatAt: stale,
      schedulerHeartbeatAt: recent,
      latestSuccessfulAt: '2026-12-22T02:05:00.000Z',
      latestFailureAt: null,
    });

    expect(result).toMatchObject({ status: 'OUTAGE', stale: true, configurationReady: true });
  });

  it('reports an unrecovered worker failure and clears it after a later success', () => {
    expect(isBackupFailureUnrecovered('2026-12-22T02:50:00.000Z', '2026-12-22T02:05:00.000Z')).toBe(true);
    expect(isBackupFailureUnrecovered('2026-12-22T02:10:00.000Z', '2026-12-22T02:55:00.000Z')).toBe(false);
    expect(resolveBackupWorkerHealth({
      now,
      activeJobs: 0,
      workerConfigured: true,
      workerHeartbeatAt: recent,
      schedulerHeartbeatAt: recent,
      latestSuccessfulAt: '2026-12-22T02:55:00.000Z',
      latestFailureAt: '2026-12-22T02:50:00.000Z',
    }).status).toBe('OPERATIONAL');
  });

  it('requires delivery evidence before calling configured email operational', () => {
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'UNKNOWN', acceptedAt: null, now }).status).toBe('UNKNOWN');
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'UNKNOWN', acceptedAt: recent, now }).status).toBe('OPERATIONAL');
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'UNKNOWN', acceptedAt: expiredEmailEvidence, now }).status).toBe('UNKNOWN');
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'OUTAGE', acceptedAt: recent, now }).status).toBe('OUTAGE');
    expect(resolveEmailIntegrationStatus({ configured: false, endpointStatus: 'UNKNOWN', acceptedAt: null, now }).status).toBe('NOT_CONFIGURED');
  });

  it('marks a newer failed email attempt degraded while preserving a later accepted send', () => {
    const failedAt = '2026-12-22T02:59:00.000Z';
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'UNKNOWN', acceptedAt: null, failedAt, now }).status)
      .toBe('DEGRADED');
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'UNKNOWN', acceptedAt: recent, failedAt, now }).status)
      .toBe('DEGRADED');
    expect(resolveEmailIntegrationStatus({ configured: true, endpointStatus: 'UNKNOWN', acceptedAt: failedAt, failedAt: recent, now }).status)
      .toBe('OPERATIONAL');
  });

  it('distinguishes an unreadable acceptance audit from a readable audit with no accepted send', () => {
    expect(describeEmailAcceptanceEvidence({ available: false, acceptedAt: null, now }))
      .toContain('tidak dapat dibaca');
    expect(describeEmailAcceptanceEvidence({ available: true, acceptedAt: null, now }))
      .toContain('belum ditemukan catatan penerimaan');
    expect(describeEmailAcceptanceEvidence({ available: true, acceptedAt: recent, now }))
      .toContain(recent);
    expect(describeEmailAcceptanceEvidence({ available: true, acceptedAt: expiredEmailEvidence, now }))
      .toContain('lebih dari 24 jam');
    expect(describeEmailAcceptanceEvidence({
      available: true, acceptedAt: recent, failedAt: '2026-12-22T02:59:00.000Z',
      failureCode: 'provider_rate_limited', providerHttpStatus: 429, now,
    })).toContain('respons provider HTTP 429');
  });

  it('reports the Full System daily cadence as policy mismatch without changing RPO', () => {
    const note = getFullSystemRpoPolicyNote({
      rpoHours: 6,
      enabledSchedules: [
        { type: 'DATABASE', frequency: 'EVERY_6_HOURS', hour: 0, timezone: 'Asia/Jakarta' },
        { type: 'FULL_SYSTEM', frequency: 'DAILY', hour: 2, timezone: 'Asia/Jakarta' },
      ],
    });
    expect(note).toContain('Full System berjalan harian pukul 02:00 Asia/Jakarta');
    expect(note).toContain('target RPO 6 jam');
    expect(getFullSystemRpoPolicyNote({ rpoHours: 24, enabledSchedules: [{ type: 'FULL_SYSTEM', frequency: 'DAILY', hour: 2, timezone: 'Asia/Jakarta' }] })).toBeNull();
  });
});
