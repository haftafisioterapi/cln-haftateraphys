/**
 * Konversi waktu pemeliharaan — modul client-safe (tanpa akses database).
 *
 * Nilai yang disimpan di `app_settings.maintenance_until` adalah timestamp ISO
 * UTC. Nilai yang dipilih pengguna adalah wall-clock Asia/Jakarta
 * (`YYYY-MM-DDTHH:mm`), sehingga konversi harus eksplisit: `new Date(string)`
 * pada string wall-clock akan dibaca sebagai zona waktu server/browser dan
 * menggeser jam.
 *
 * Asia/Jakarta tidak menerapkan DST (offset tetap +07:00), jadi offset tetap
 * aman dan tidak bergantung pada basis data zona waktu runtime.
 */

const JAKARTA_OFFSET_MINUTES = 7 * 60;

const WALL_CLOCK_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** `YYYY-MM-DDTHH:mm` (wall-clock Jakarta) → ISO UTC, atau `null` bila tidak valid. */
export function jakartaWallClockToIso(value: string): string | null {
  const match = WALL_CLOCK_PATTERN.exec(value.trim());
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText ?? '0');

  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - JAKARTA_OFFSET_MINUTES * 60_000;
  // Tolak tanggal yang tidak ada (mis. 31 Februari) — Date.UTC menormalkannya
  // ke bulan berikutnya, yang akan menyimpan waktu yang salah tanpa error.
  const shifted = new Date(utcMs + JAKARTA_OFFSET_MINUTES * 60_000);
  if (shifted.getUTCFullYear() !== year || shifted.getUTCMonth() !== month - 1 || shifted.getUTCDate() !== day) {
    return null;
  }

  return new Date(utcMs).toISOString();
}

/** Timestamp ISO (UTC) → `YYYY-MM-DDTHH:mm` wall-clock Jakarta. */
export function isoToJakartaWallClock(value: string): string {
  if (!value.trim()) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() + JAKARTA_OFFSET_MINUTES * 60_000).toISOString().slice(0, 16);
}

/** Format tampilan waktu Indonesia untuk konfigurasi pemeliharaan. */
export function formatJakartaDateTime(value: string): string {
  if (!value.trim()) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('id-ID', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  });
}
