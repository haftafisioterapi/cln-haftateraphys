const TIME_ZONE = 'Asia/Jakarta';

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return 'Tidak tersedia';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Tidak tersedia';
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: TIME_ZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date) + ' WIB'
  );
}

export function formatDateTimeWithSeconds(value: string | Date | null | undefined): string {
  if (!value) return 'Tidak tersedia';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Tidak tersedia';
  return `${new Intl.DateTimeFormat('id-ID', {
    timeZone: TIME_ZONE,
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(date)} WIB`;
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return 'Tidak tersedia';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Tidak tersedia';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatRelative(value: string | Date | null | undefined, referenceTimeMs: number): string {
  if (!value) return 'Tidak tersedia';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Tidak tersedia';
  const diffSeconds = Math.round((date.getTime() - referenceTimeMs) / 1000);
  const formatter = new Intl.RelativeTimeFormat('id-ID', { numeric: 'auto' });
  const ranges: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
    ['second', 1],
  ];
  for (const [unit, seconds] of ranges) {
    if (Math.abs(diffSeconds) >= seconds || unit === 'second') {
      return formatter.format(Math.round(diffSeconds / seconds), unit);
    }
  }
  return 'baru saja';
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Tidak tersedia';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value.toLocaleString('id-ID', { maximumFractionDigits: value >= 10 ? 0 : 1 })} ${units[exponent]}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'Tidak tersedia';
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 1_000);
  if (seconds < 60) return `${seconds} detik`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return `${minutes} menit ${rest} detik`;
  const hours = Math.floor(minutes / 60);
  return `${hours} jam ${minutes % 60} menit`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Tidak tersedia';
  return value.toLocaleString('id-ID');
}

export function shortKey(value: string | null | undefined, length = 12): string {
  if (!value) return 'Tidak tersedia';
  if (value.length <= length) return value;
  return `${value.slice(0, length)}…`;
}
