/**
 * Format tanggal/angka untuk observability dashboard.
 *
 * Semua timestamp disimpan UTC di database. Batas hari dan tampilan memakai
 * `Asia/Jakarta` sesuai kebijakan proyek (docs/DATABASE.md, docs/MASTER-PRD.md).
 */

export const OBSERVABILITY_TIMEZONE = 'Asia/Jakarta';

const dateTimeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: OBSERVABILITY_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const timeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: OBSERVABILITY_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
});

const dayKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: OBSERVABILITY_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const shortDayFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: OBSERVABILITY_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
});

const longDayFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: OBSERVABILITY_TIMEZONE,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: Date | string | null | undefined, fallback = 'Belum tersedia'): string {
  const date = toDate(value);
  return date ? `${dateTimeFormatter.format(date)} WIB` : fallback;
}

export function formatTime(value: Date | string | null | undefined, fallback = 'Belum tersedia'): string {
  const date = toDate(value);
  return date ? `${timeFormatter.format(date)} WIB` : fallback;
}

export function formatLongDate(value: Date | string | null | undefined, fallback = 'Belum tersedia'): string {
  const date = toDate(value);
  return date ? longDayFormatter.format(date) : fallback;
}

/** `YYYY-MM-DD` pada zona Asia/Jakarta. */
export function jakartaDayKey(value: Date | string): string {
  const date = toDate(value);
  if (!date) return '';
  return dayKeyFormatter.format(date);
}

/** `DD/MM` untuk label sumbu chart pada zona Asia/Jakarta. */
export function shortDayLabel(dayKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return dayKey;
  const date = new Date(`${dayKey}T12:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return dayKey;
  return shortDayFormatter.format(date);
}

export function formatNumber(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return fallback;
  return new Intl.NumberFormat('id-ID').format(value);
}

export function formatPercent(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return fallback;
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value)}%`;
}

/** Jarak waktu relatif singkat, dengan acuan waktu eksplisit agar render deterministik. */
export function formatRelative(value: Date | string | null | undefined, now: Date | string): string {
  const date = toDate(value);
  const reference = toDate(now);
  if (!date || !reference) return 'Belum tersedia';

  const diffMs = reference.getTime() - date.getTime();
  const future = diffMs < 0;
  const absolute = Math.abs(diffMs);

  const minutes = Math.round(absolute / 60_000);
  const hours = Math.round(absolute / 3_600_000);
  const days = Math.round(absolute / 86_400_000);

  let amount: string;
  if (minutes < 1) return future ? 'kurang dari semenit lagi' : 'baru saja';
  if (minutes < 60) amount = `${minutes} menit`;
  else if (hours < 24) amount = `${hours} jam`;
  else if (days < 31) amount = `${days} hari`;
  else amount = `${Math.round(days / 30)} bulan`;

  return future ? `dalam ${amount}` : `${amount} lalu`;
}

export function formatDurationMs(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return 'Belum tersedia';
  if (value < 1_000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1_000).toFixed(1)} dtk`;
  return `${Math.round(value / 60_000)} mnt`;
}

export function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return 'Belum tersedia';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}
