'use client';

import { cn } from '@/lib/utils';
import type { TurnstileController, TurnstileWidgetStatus } from './turnstile.types';

const STATUS_TEXT: Record<TurnstileWidgetStatus, string> = {
  loading: 'Verifikasi keamanan sedang berlangsung.',
  verifying: 'Verifikasi keamanan sedang berlangsung.',
  verified: 'Verifikasi keamanan selesai.',
  expired: 'Verifikasi keamanan telah kedaluwarsa.',
  error: 'Verifikasi keamanan gagal.',
};

const FAILURE_TEXT = {
  config: 'Verifikasi keamanan belum dapat dilakukan. Silakan coba kembali nanti.',
  challenge: 'Verifikasi keamanan gagal. Sistem akan mencoba kembali secara otomatis.',
  script: 'Verifikasi keamanan gagal dimuat. Periksa koneksi Anda lalu coba lagi.',
  unsupported: 'Peramban ini belum mendukung verifikasi keamanan. Perbarui peramban lalu coba lagi.',
} as const;

type TurnstileWidgetProps = {
  controller: TurnstileController;
  /** id untuk menghubungkan status dengan tombol submit lewat aria-describedby. */
  statusId: string;
  className?: string;
};

/**
 * Widget Cloudflare Turnstile native (mode Non-interactive, appearance always).
 *
 * Verifikasi berjalan otomatis; pengguna tidak perlu mencentang atau menekan
 * apa pun. Komponen ini hanya menyediakan pesan status yang aksesibel dan
 * tombol pemulihan jika verifikasi benar-benar gagal.
 */
export function TurnstileWidget({ controller, statusId, className }: TurnstileWidgetProps) {
  const { containerRef, status, failureKind, size, siteKey, retry } = controller;

  const notice =
    status === 'expired'
      ? 'Verifikasi keamanan telah kedaluwarsa. Sistem sedang memperbarui verifikasi.'
      : status === 'error'
        ? failureKind
          ? FAILURE_TEXT[failureKind]
          : STATUS_TEXT.error
        : null;

  const canRetry =
    (status === 'error' && failureKind !== 'config') || status === 'expired';

  return (
    <div className={cn('w-full', className)}>
      <div
        ref={containerRef}
        className={cn('w-full', size === 'compact' && 'flex justify-center')}
        // Tinggi widget resmi: flexible 65px, compact 140px. Ruang dipesan lebih
        // dulu agar tidak ada layout shift saat iframe Cloudflare muncul.
        style={{ minHeight: size === 'compact' ? 140 : 65 }}
      />

      <div
        id={statusId}
        role="status"
        aria-live="polite"
        className={cn(
          'mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-relaxed text-stone-600',
          notice ? 'visible' : 'sr-only',
        )}
      >
        {notice ? (
          <>
            <span>{notice}</span>
            {canRetry ? (
              <button
                type="button"
                onClick={retry}
                className="cursor-pointer rounded font-semibold text-[var(--hafta-950)] underline underline-offset-2 transition-colors hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hafta-org-300)]"
              >
                Coba lagi
              </button>
            ) : null}
          </>
        ) : (
          <span>{siteKey ? STATUS_TEXT[status] : FAILURE_TEXT.config}</span>
        )}
      </div>
    </div>
  );
}
