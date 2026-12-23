/**
 * Canonical observability status taxonomy.
 *
 * Dipakai oleh Beranda Superadmin (System Control Center) dan boleh dipakai
 * modul monitoring lain. Satu-satunya sumber istilah status, tone semantik,
 * dan ambang freshness — jangan mendefinisikan ulang di komponen.
 *
 * Prinsip yang ditegakkan modul ini:
 * - `0` bukan `unknown`; `unknown` bukan `operational`.
 * - Keberadaan konfigurasi bukan bukti layanan beroperasi.
 * - Status yang sudah melewati ambang freshness wajib ditandai stale.
 */

export const INTEGRATION_STATUSES = [
  'OPERATIONAL',
  'DEGRADED',
  'OUTAGE',
  'MAINTENANCE',
  'NOT_CONFIGURED',
  'UNKNOWN',
] as const;

export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

/** Tone visual semantik. Warna tidak boleh menjadi satu-satunya pembeda. */
export type StatusTone = 'positive' | 'warning' | 'critical' | 'neutral' | 'unknown';

export type StatusPresentation = {
  label: string;
  shortLabel: string;
  tone: StatusTone;
  description: string;
  /** True bila status ini berarti layanan terbukti beroperasi. */
  countsAsOperating: boolean;
};

export const STATUS_PRESENTATION: Record<IntegrationStatus, StatusPresentation> = {
  OPERATIONAL: {
    label: 'Operasional',
    shortLabel: 'Operasional',
    tone: 'positive',
    description: 'Pemeriksaan terakhir berhasil dan tidak ada indikasi gangguan.',
    countsAsOperating: true,
  },
  DEGRADED: {
    label: 'Mengalami Gangguan',
    shortLabel: 'Gangguan',
    tone: 'warning',
    description: 'Layanan masih merespons tetapi melewati ambang performa atau sebagian fungsi gagal.',
    countsAsOperating: true,
  },
  OUTAGE: {
    label: 'Gangguan Kritis',
    shortLabel: 'Kritis',
    tone: 'critical',
    description: 'Layanan tidak dapat dihubungi atau menolak operasi yang diperlukan.',
    countsAsOperating: false,
  },
  MAINTENANCE: {
    label: 'Pemeliharaan',
    shortLabel: 'Pemeliharaan',
    tone: 'neutral',
    description: 'Akses publik sedang dibatasi karena pemeliharaan terjadwal.',
    countsAsOperating: false,
  },
  NOT_CONFIGURED: {
    label: 'Belum Dikonfigurasi',
    shortLabel: 'Belum disiapkan',
    tone: 'neutral',
    description: 'Dependensi belum disiapkan pada environment ini sehingga kesehatan tidak dapat dinilai.',
    countsAsOperating: false,
  },
  UNKNOWN: {
    label: 'Belum Diketahui',
    shortLabel: 'Tidak diketahui',
    tone: 'unknown',
    description: 'Pemeriksaan belum tersedia atau belum menghasilkan bukti yang cukup.',
    countsAsOperating: false,
  },
};

/** Urutan tampilan: masalah lebih dulu, lalu data yang belum diketahui. */
export const STATUS_DISPLAY_ORDER: Record<IntegrationStatus, number> = {
  OUTAGE: 0,
  DEGRADED: 1,
  MAINTENANCE: 2,
  UNKNOWN: 3,
  NOT_CONFIGURED: 4,
  OPERATIONAL: 5,
};

export function presentStatus(status: IntegrationStatus): StatusPresentation {
  return STATUS_PRESENTATION[status];
}

/** Bobot layanan terhadap status sistem keseluruhan. */
export type IntegrationCriticality = 'critical' | 'important' | 'optional';

export type IntegrationStatusEntry = {
  status: IntegrationStatus;
  criticality: IntegrationCriticality;
};

/**
 * Status keseluruhan diturunkan dari status integrasi individual dengan bobot
 * kritikalitas. Integrasi opsional (mis. email) tidak boleh menjatuhkan status
 * sistem menjadi "gangguan kritis" bila layanan inti masih sehat — tetapi tetap
 * tampil sebagai gangguan pada baris integrasi dan antrean temuan.
 *
 * Urutan evaluasi:
 * 1. `OUTAGE` pada layanan kritis → OUTAGE.
 * 2. `DEGRADED` pada layanan kritis, atau `OUTAGE` pada layanan penting → DEGRADED.
 * 3. Konfigurasi kritis/penting belum lengkap → NOT_CONFIGURED.
 * 4. Pemeliharaan aktif → MAINTENANCE.
 * 5. Tidak ada bukti sama sekali → UNKNOWN.
 * 6. Selain itu → OPERATIONAL.
 */
export function aggregateIntegrationStatus(entries: readonly IntegrationStatusEntry[]): IntegrationStatus {
  if (entries.length === 0) return 'UNKNOWN';

  const critical = entries.filter((entry) => entry.criticality === 'critical');
  const important = entries.filter((entry) => entry.criticality === 'important');
  const primary = [...critical, ...important];

  if (critical.some((entry) => entry.status === 'OUTAGE')) return 'OUTAGE';
  if (critical.some((entry) => entry.status === 'DEGRADED')) return 'DEGRADED';
  if (important.some((entry) => entry.status === 'OUTAGE' || entry.status === 'DEGRADED')) return 'DEGRADED';
  if (primary.some((entry) => entry.status === 'NOT_CONFIGURED')) return 'NOT_CONFIGURED';
  if (primary.some((entry) => entry.status === 'MAINTENANCE')) return 'MAINTENANCE';
  if (primary.some((entry) => entry.status === 'UNKNOWN')) return 'UNKNOWN';
  if (primary.length > 0 && primary.every((entry) => entry.status === 'OPERATIONAL')) return 'OPERATIONAL';

  if (entries.some((entry) => entry.status === 'NOT_CONFIGURED')) return 'NOT_CONFIGURED';
  return 'UNKNOWN';
}

export type DataFreshness = 'fresh' | 'stale' | 'unknown';

/**
 * Ambang freshness per domain.
 *
 * Nilai lebih besar dari TTL cache server agar status `fresh` tidak pernah
 * mengklaim data yang sebenarnya sudah lama. Monitoring perlu tahu kapan data
 * terakhir diperiksa, bukan hanya nilainya.
 */
export const FRESHNESS_THRESHOLDS_MS = {
  systemHealth: 180_000,
  attentionQueue: 180_000,
  security: 300_000,
  users: 600_000,
  trend: 900_000,
  activity: 180_000,
  backup: 300_000,
  clinical: 600_000,
} as const;

export type FreshnessDomain = keyof typeof FRESHNESS_THRESHOLDS_MS;

export function resolveFreshness(
  checkedAt: Date | string | null,
  thresholdMs: number,
  now: Date = new Date(),
): DataFreshness {
  if (!checkedAt) return 'unknown';
  const value = checkedAt instanceof Date ? checkedAt : new Date(checkedAt);
  if (Number.isNaN(value.getTime())) return 'unknown';
  return now.getTime() - value.getTime() > thresholdMs ? 'stale' : 'fresh';
}

/** Tingkat keparahan alert. P0 paling berat. */
export type SeverityTone = 'critical' | 'warning' | 'neutral';
