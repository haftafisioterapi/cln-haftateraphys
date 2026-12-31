import { describe, expect, it } from 'vitest';
import { getDashboardNavigation, getDashboardNavigationFlat } from '@/lib/permissions/dashboard-navigation';

function labels(role: Parameters<typeof getDashboardNavigation>[0]) {
  return getDashboardNavigationFlat(role).map((item) => item.label);
}

describe('dashboard navigation information architecture', () => {
  it('keeps Superadmin focused on system administration', () => {
    const groups = getDashboardNavigation('SUPER_ADMIN');
    expect(groups.map((group) => group.label)).toEqual(['Utama', 'Administrasi', 'Sistem', 'Akun']);

    const items = labels('SUPER_ADMIN');
    expect(items).toContain('Pengguna');
    expect(items).toContain('Log Audit');
    expect(items).toContain('Pengaturan');
    expect(items).toContain('Pemeliharaan');
    expect(items).toContain('Backup & Recovery');
    expect(items).toContain('Data Saya');
    expect(items).toContain('Perangkat & Sesi');
  });

  it('does not expose clinical operational menus to Superadmin', () => {
    const items = labels('SUPER_ADMIN');
    expect(items).not.toContain('Jadwal');
    expect(items).not.toContain('Pasien');
    expect(items).not.toContain('Rekam Medis');
    expect(items).not.toContain('Dokumen');
    expect(items.some((label) => label === 'Daftar Sesi' || label === 'Pasien Aktif')).toBe(false);
  });

  it('keeps clinical navigation for admin, therapist, staff, and patient roles', () => {
    const topLevel = (role: Parameters<typeof getDashboardNavigation>[0]) =>
      getDashboardNavigation(role).flatMap((group) => group.items.map((item) => item.label));

    for (const role of ['ADMIN', 'THERAPIST', 'STAFF'] as const) {
      expect(topLevel(role)).toContain('Jadwal');
      expect(topLevel(role)).toContain('Pasien');
    }
    expect(topLevel('USER')).toContain('Jadwal');
  });

  it('never returns an empty group', () => {
    for (const role of ['SUPER_ADMIN', 'ADMIN', 'THERAPIST', 'STAFF', 'USER'] as const) {
      for (const group of getDashboardNavigation(role)) {
        expect(group.items.length, `${role}/${group.label}`).toBeGreaterThan(0);
      }
    }
  });
});
