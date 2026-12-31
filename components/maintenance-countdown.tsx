'use client';

import { useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';

type Remaining = { days: number; hours: number; minutes: number; seconds: number };

function calculateRemaining(target: string): Remaining | null {
  const targetTime = new Date(target).getTime();
  if (Number.isNaN(targetTime)) return null;
  const diff = targetTime - Date.now();
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0 };
  return {
    days: Math.floor(diff / 86_400_000),
    hours: Math.floor((diff / 3_600_000) % 24),
    minutes: Math.floor((diff / 60_000) % 60),
    seconds: Math.floor((diff / 1_000) % 60),
  };
}

function Unit({ value, label }: { value: number; label: string }) {
  return (
    <span className="flex min-w-[2.5rem] flex-col items-center">
      <span className="font-mono text-lg font-semibold leading-none tabular-nums text-foreground">
        {String(value).padStart(2, '0')}
      </span>
      <span className="mt-1 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
    </span>
  );
}

/**
 * Countdown pemeliharaan — hanya ditampilkan bila waktu selesai benar-benar
 * dikonfigurasi. Tidak ada progress bar atau estimasi palsu.
 */
export function MaintenanceCountdown({ until }: { until: string }) {
  const [remaining, setRemaining] = useState<Remaining | null>(null);

  useEffect(() => {
    const update = () => setRemaining(calculateRemaining(until));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [until]);

  if (!until) return null;

  const finished = remaining && remaining.days + remaining.hours + remaining.minutes + remaining.seconds === 0;

  return (
    <div className="flex flex-col items-center text-center">
      <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <Clock3 className="size-3.5" aria-hidden="true" />
        {finished ? 'Pemeliharaan segera berakhir' : 'Perkiraan kembali normal'}
      </p>

      {finished ? (
        <p className="mt-2 text-sm text-muted-foreground">Silakan tekan Coba kembali beberapa saat lagi.</p>
      ) : (
        <div className="mt-3 flex items-start justify-center gap-3">
          <Unit value={remaining?.days ?? 0} label="Hari" />
          <Unit value={remaining?.hours ?? 0} label="Jam" />
          <Unit value={remaining?.minutes ?? 0} label="Menit" />
          <Unit value={remaining?.seconds ?? 0} label="Detik" />
        </div>
      )}

      <p className="mt-2 text-[11px] text-muted-foreground">
        {new Date(until).toLocaleString('id-ID', {
          dateStyle: 'long',
          timeStyle: 'short',
          timeZone: 'Asia/Jakarta',
        })}{' '}
        WIB
      </p>
    </div>
  );
}
