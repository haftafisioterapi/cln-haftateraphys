'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ClipboardCopy } from 'lucide-react';
import { cn } from '@/lib/utils';

type CopyState = 'idle' | 'copied' | 'error';

/**
 * Satu-satunya interaksi salin referensi insiden. Dipakai oleh error state dan
 * halaman Informasi Kendala agar feedback dan perilaku konsisten.
 *
 * Success hanya ditampilkan setelah clipboard benar-benar berhasil menulis.
 */
export function CopyReferenceButton({
  reference,
  className,
  alwaysShowLabel = false,
}: {
  reference: string;
  className?: string;
  alwaysShowLabel?: boolean;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const resetTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimer.current) window.clearTimeout(resetTimer.current);
    };
  }, []);

  function scheduleReset() {
    if (resetTimer.current) window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setState('idle'), 2000);
  }

  async function handleCopy() {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) {
      setState('error');
      scheduleReset();
      return;
    }

    try {
      await clipboard.writeText(reference);
      setState('copied');
    } catch {
      setState('error');
    }
    scheduleReset();
  }

  const label = state === 'copied' ? 'Tersalin' : state === 'error' ? 'Gagal menyalin' : 'Salin';

  return (
    <>
      <button
        type="button"
        onClick={() => void handleCopy()}
        className={cn(
          'tap-target inline-flex min-h-8 items-center gap-1.5 rounded-full px-1.5 text-[11px] font-semibold text-muted-foreground transition-colors',
          'hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring',
          className,
        )}
        aria-label={`Salin referensi insiden ${reference}`}
      >
        {state === 'copied' ? (
          <Check className="size-3.5 text-[var(--hafta-grn-600)]" aria-hidden="true" />
        ) : (
          <ClipboardCopy className="size-3.5" aria-hidden="true" />
        )}
        <span className={cn(!alwaysShowLabel && state === 'idle' && 'sr-only')}>{label}</span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {state === 'copied'
          ? 'Referensi insiden berhasil disalin.'
          : state === 'error'
            ? 'Referensi insiden tidak dapat disalin. Salin teksnya secara manual.'
            : ''}
      </span>
    </>
  );
}
