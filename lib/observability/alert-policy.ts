/**
 * Kebijakan alert operasional terpusat (single source of truth).
 *
 * Setiap alert di Beranda Superadmin WAJIB berasal dari salah satu rule di
 * modul ini dan dari bukti aktual (baris database, hasil health check, atau
 * audit record). Tidak ada alert sintetis untuk mengisi tampilan.
 *
 * Acknowledged/dismissed belum dipersistensi di v1. Karena itu state alert
 * hanya `OPEN` atau `UNKNOWN`; membuka halaman tidak pernah menandai alert
 * selesai (AC-A07).
 */

import type { SeverityTone, StatusTone } from './status';

export type AlertSeverity = 'P0' | 'P1' | 'P2' | 'P3';

export type AlertDomain = 'database' | 'backup' | 'recovery' | 'security' | 'configuration' | 'maintenance';

export type AlertState = 'OPEN' | 'UNKNOWN';

export type SeverityPolicy = {
  label: string;
  definition: string;
  example: string;
  /** Bobot urutan; lebih kecil = lebih mendesak. */
  rank: number;
  tone: SeverityTone;
  /** Target waktu respons operasional. */
  responseTarget: string;
};

export const ALERT_SEVERITY_POLICY: Record<AlertSeverity, SeverityPolicy> = {
  P0: {
    label: 'Kritis',
    definition: 'Layanan inti tidak tersedia atau tidak ada recovery point yang memenuhi RPO.',
    example: 'Database tidak dapat dihubungi; tidak ada backup terverifikasi dalam 2× RPO.',
    rank: 0,
    tone: 'critical',
    responseTarget: 'Segera — hentikan perubahan dan pulihkan layanan.',
  },
  P1: {
    label: 'Tinggi',
    definition: 'Perlindungan data atau integritas sistem terganggu, tetapi layanan inti masih berjalan.',
    example: 'Backup gagal berulang, integritas backup gagal, pemulihan tidak siap.',
    rank: 1,
    tone: 'critical',
    responseTarget: 'Hari yang sama — sebelum siklus backup berikutnya.',
  },
  P2: {
    label: 'Sedang',
    definition: 'Kesiapan operasional menurun dan perlu ditangani dalam siklus kerja normal.',
    example: 'Worker tanpa heartbeat, test restore kedaluwarsa, perubahan role istimewa.',
    rank: 2,
    tone: 'warning',
    responseTarget: 'Dalam 1–3 hari kerja.',
  },
  P3: {
    label: 'Rendah',
    definition: 'Konfigurasi opsional belum lengkap atau informasi pemeliharaan.',
    example: 'Monitor error belum terverifikasi, email belum dikonfigurasi.',
    rank: 3,
    tone: 'neutral',
    responseTarget: 'Backlog pemeliharaan.',
  },
};

/**
 * Ambang batas resmi. Nilai ini yang dipakai evaluasi alert, bukan angka
 * yang ditulis ulang di komponen atau query.
 */
export const ALERT_THRESHOLDS = {
  /** Backup gagal dalam jendela ini dianggap P1. */
  backupFailureCriticalWindowHours: 24,
  /** Backup gagal lebih lama dari window atas tetapi masih dalam 7 hari = P2. */
  backupFailureWarningWindowDays: 7,
  /** Jumlah penonaktifan akun yang dianggap perlu ditinjau. */
  accountSuspensionBurstCount: 3,
  accountSuspensionBurstWindowHours: 24,
  /** Perubahan role istimewa yang perlu ditinjau. */
  privilegedRoleChangeWindowDays: 7,
  /** Heartbeat worker dianggap basi setelah ini. */
  workerHeartbeatStaleMinutes: 15,
  /** Heartbeat scheduler dianggap basi setelah ini. */
  schedulerHeartbeatStaleMinutes: 180,
  /** Schedule yang melewati jadwal lebih dari ini dianggap terlewat. */
  scheduleMissedToleranceMinutes: 60,
  /** Ambang storage mendekati penuh (persentase). Belum dipakai bila kuota tidak tersedia. */
  storageUsageWarningPercent: 85,
} as const;

export const PRIVILEGED_ROLES = ['SUPER_ADMIN', 'ADMIN'] as const;

export type SystemAlert = {
  /** Identitas kanonik untuk deduplikasi. Satu rule = satu id. */
  id: string;
  domain: AlertDomain;
  severity: AlertSeverity;
  title: string;
  description: string;
  /** Ringkasan dampak bila tidak ditindaklanjuti. */
  impact: string;
  /** Layanan terdampak (nama manusiawi, tanpa detail infra sensitif). */
  service: string;
  /** Waktu deteksi berbasis bukti; null bila hanya kondisi konfigurasi. */
  detectedAt: string | null;
  state: AlertState;
  action: { label: string; href: string } | null;
  /** Ringkasan bukti yang mendasari alert (aman ditampilkan). */
  evidence: string;
};

export function severityPolicy(severity: AlertSeverity): SeverityPolicy {
  return ALERT_SEVERITY_POLICY[severity];
}

export function severityTone(severity: AlertSeverity): SeverityTone {
  return ALERT_SEVERITY_POLICY[severity].tone;
}

export function severityChipTone(severity: AlertSeverity): StatusTone {
  return severity === 'P0' || severity === 'P1' ? 'critical' : severity === 'P2' ? 'warning' : 'neutral';
}

function detectedTimestamp(alert: SystemAlert): number {
  if (!alert.detectedAt) return 0;
  const value = new Date(alert.detectedAt).getTime();
  return Number.isNaN(value) ? 0 : value;
}

/**
 * Urutan: severity tertinggi, lalu waktu deteksi terbaru, lalu domain.
 * `P0` tidak pernah tersembunyi di belakang alert lain.
 */
export function compareAlerts(a: SystemAlert, b: SystemAlert): number {
  const severityDiff = severityPolicy(a.severity).rank - severityPolicy(b.severity).rank;
  if (severityDiff !== 0) return severityDiff;
  const timeDiff = detectedTimestamp(b) - detectedTimestamp(a);
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

/** Deduplikasi berdasarkan identitas kanonik; severity tertinggi dipertahankan. */
export function dedupeAlerts(alerts: readonly SystemAlert[]): SystemAlert[] {
  const byId = new Map<string, SystemAlert>();
  for (const alert of alerts) {
    const existing = byId.get(alert.id);
    if (!existing || severityPolicy(alert.severity).rank < severityPolicy(existing.severity).rank) {
      byId.set(alert.id, alert);
    }
  }
  return [...byId.values()];
}

export function sortAlerts(alerts: readonly SystemAlert[]): SystemAlert[] {
  return dedupeAlerts(alerts).sort(compareAlerts);
}

export function highestSeverity(alerts: readonly SystemAlert[]): AlertSeverity | null {
  if (alerts.length === 0) return null;
  return alerts.reduce<AlertSeverity>(
    (current, alert) => (severityPolicy(alert.severity).rank < severityPolicy(current).rank ? alert.severity : current),
    'P3',
  );
}

export function countBySeverity(alerts: readonly SystemAlert[]): Record<AlertSeverity, number> {
  const counts: Record<AlertSeverity, number> = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const alert of alerts) counts[alert.severity] += 1;
  return counts;
}

/**
 * Sumber alert yang benar-benar dievaluasi. Dipakai UI untuk membedakan
 * "tidak ada temuan" dari "pemantauan belum mencakup domain tertentu".
 */
export type AlertCoverage = {
  database: boolean;
  backup: boolean;
  security: boolean;
  maintenance: boolean;
};

export const ALERT_ACTION_TARGETS = {
  backupHistory: '/dashboard/backup-recovery?tab=history',
  backupOverview: '/dashboard/backup-recovery',
  backupSchedule: '/dashboard/backup-recovery?tab=schedule',
  backupRecovery: '/dashboard/backup-recovery?tab=recovery',
  auditLogs: '/dashboard/audit-logs',
  maintenance: '/dashboard/maintenance',
  settings: '/dashboard/settings',
  users: '/dashboard/users',
} as const;
