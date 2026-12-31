import { afterEach, describe, expect, it, vi } from 'vitest';
import { requireSession } from '@/lib/auth/require-session';
import {
  decideMaintenance,
  isMaintenanceExemptPath,
  isWithinMaintenanceWindow,
  readMaintenanceFlags,
  normalizeBoolean,
} from '@/lib/maintenance';
import { isoToJakartaWallClock, jakartaWallClockToIso } from '@/lib/maintenance-time';

const authMocks = vi.hoisted(() => ({
  headers: vi.fn(),
  getSession: vi.fn(async () => null),
}));
vi.mock('next/headers', () => ({ headers: authMocks.headers }));
vi.mock('@/lib/auth', () => ({ getAuth: () => ({ api: { getSession: authMocks.getSession } }) }));

const active = readMaintenanceFlags({
  maintenance_mode: 'true',
  maintenance_title: 'Perawatan',
  maintenance_message: 'Sedang diperbaiki.',
});

describe('maintenance mode', () => {
  it('normalizes boolean-like settings', () => {
    expect(normalizeBoolean('true')).toBe(true);
    expect(normalizeBoolean('force')).toBe(true);
    expect(normalizeBoolean('false')).toBe(false);
    expect(normalizeBoolean(undefined)).toBe(false);
  });

  it('blocks pages while active and respects the end time', () => {
    expect(decideMaintenance({ flags: active }).mode).toBe('maintenance');
    expect(
      decideMaintenance({ flags: active, now: new Date('2026-11-16T10:00:00+07:00') }).mode,
    ).toBe('maintenance');
    expect(isWithinMaintenanceWindow(active)).toBe(true);
  });

  it('ends automatically after the configured until time', () => {
    const scheduled = readMaintenanceFlags({
      maintenance_mode: 'true',
      maintenance_until: '2026-11-16T09:00:00+07:00',
    });
    expect(
      decideMaintenance({ flags: scheduled, now: new Date('2026-11-16T10:00:00+07:00') }).mode,
    ).toBe('allow');
  });

  it('keeps static assets, auth API, login, and dashboard reachable', () => {
    for (const path of [
      '/maintenance',
      '/api/auth/session',
      '/_next/static/chunk.js',
      '/images/logo.png',
      '/login',
      '/dashboard',
      '/dashboard/settings',
    ]) {
      expect(isMaintenanceExemptPath(path), path).toBe(true);
    }
    expect(isMaintenanceExemptPath('/dashboard/patients')).toBe(true);
  });

  it('rewrites public content routes', () => {
    expect(decideMaintenance({ flags: active }).mode).toBe('maintenance');
    for (const path of ['/', '/layanan', '/tentang', '/register', '/dashboard-does-not-exist']) {
      expect(isMaintenanceExemptPath(path), path).toBe(false);
    }
  });
});

describe('recovery write freeze at the session boundary', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('blocks authenticated Server Actions before looking up or refreshing a session', async () => {
    vi.stubEnv('RECOVERY_WRITE_FREEZE', 'true');
    authMocks.headers.mockResolvedValue(new Headers({ 'next-action': 'synthetic-action' }));
    await expect(requireSession()).rejects.toMatchObject({ name: 'ForbiddenError' });
    expect(authMocks.getSession).not.toHaveBeenCalled();
  });

  it('continues to check authentication for the recovery API during freeze', async () => {
    vi.stubEnv('RECOVERY_WRITE_FREEZE', 'true');
    authMocks.headers.mockResolvedValue(new Headers({ 'x-pathname': '/api/backup/emergency' }));
    await expect(requireSession()).rejects.toMatchObject({ name: 'UnauthenticatedError' });
    expect(authMocks.getSession).toHaveBeenCalledOnce();
  });
});

describe('maintenance wall-clock conversion (Asia/Jakarta)', () => {
  it('stores Jakarta wall-clock as UTC without shifting the selected time', () => {
    // 20:00 WIB = 13:00 UTC pada hari yang sama.
    expect(jakartaWallClockToIso('2026-12-12T20:00')).toBe('2026-12-12T13:00:00.000Z');
    // 06:00 WIB = 23:00 UTC hari sebelumnya.
    expect(jakartaWallClockToIso('2026-12-12T06:00')).toBe('2026-12-11T23:00:00.000Z');
  });

  it('loads a stored timestamp back as the same Jakarta wall-clock', () => {
    const iso = jakartaWallClockToIso('2026-12-12T20:00');
    expect(iso).not.toBeNull();
    expect(isoToJakartaWallClock(iso as string)).toBe('2026-12-12T20:00');
  });

  it('rejects empty and impossible dates instead of normalizing them', () => {
    expect(jakartaWallClockToIso('')).toBeNull();
    expect(jakartaWallClockToIso('2026-02-31T10:00')).toBeNull();
    expect(jakartaWallClockToIso('2026-12-12T24:00')).toBeNull();
    expect(jakartaWallClockToIso('12/12/2026 20:00')).toBeNull();
    expect(isoToJakartaWallClock('')).toBe('');
  });

  it('keeps countdown end time identical to the stored configuration', () => {
    const scheduled = readMaintenanceFlags({
      maintenance_mode: 'true',
      maintenance_until: jakartaWallClockToIso('2026-12-12T20:00') as string,
    });
    // Masih di dalam jendela pada 19:59 WIB, berakhir pada 20:00 WIB.
    expect(
      decideMaintenance({ flags: scheduled, now: new Date('2026-12-12T19:59:00+07:00') }).mode,
    ).toBe('maintenance');
    expect(
      decideMaintenance({ flags: scheduled, now: new Date('2026-12-12T20:00:01+07:00') }).mode,
    ).toBe('allow');
  });
});
