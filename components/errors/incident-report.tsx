import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { CopyReferenceButton } from '@/components/errors/copy-reference-button';
import {
  formatIncidentTimestamp,
  getErrorInfo,
  type AppErrorCode,
} from '@/lib/error-catalog';
import { cn } from '@/lib/utils';

/**
 * Isi halaman Informasi Kendala.
 *
 * Hanya menampilkan metadata yang aman dan sudah tervalidasi server-side.
 * Digest server, stack trace, path internal, dan payload tidak pernah masuk.
 */
export function IncidentReport({
  code,
  reference,
  occurredAt,
  backHref,
  className,
}: {
  code: AppErrorCode;
  reference: string | null;
  occurredAt: string | null;
  backHref: string;
  className?: string;
}) {
  const info = getErrorInfo(code);

  return (
    <section
      aria-labelledby="incident-heading"
      data-error-surface
      className={cn('hafta-error-enter mx-auto w-full max-w-[30rem] text-left', className)}
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--hafta-600)]">
        Informasi Kendala
      </p>
      <h1
        id="incident-heading"
        className="mt-2 text-balance text-[1.5rem] font-semibold leading-[1.2] tracking-tight text-foreground sm:text-[1.75rem]"
      >
        Detail kendala
      </h1>
      <p className="mt-3 text-pretty text-sm leading-relaxed text-muted-foreground sm:text-[0.9375rem]">
        Gunakan referensi berikut jika kendala berulang dan Anda memerlukan bantuan.
      </p>

      <dl className="mt-6 divide-y divide-border/70 rounded-2xl border border-border/80 bg-card px-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Referensi insiden
          </dt>
          <dd className="flex min-w-0 items-center gap-1.5">
            {reference ? (
              <>
                <span className="select-all break-all font-mono text-xs font-semibold text-foreground">
                  {reference}
                </span>
                <CopyReferenceButton reference={reference} alwaysShowLabel />
              </>
            ) : (
              <span className="text-xs text-muted-foreground">Tidak tersedia</span>
            )}
          </dd>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Kode error
          </dt>
          <dd className="font-mono text-xs font-semibold text-foreground">Error {code}</dd>
        </div>

        {occurredAt ? (
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3.5">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Waktu kejadian
            </dt>
            <dd className="text-xs text-foreground">
              {formatIncidentTimestamp(occurredAt)} WIB
            </dd>
          </div>
        ) : null}
      </dl>

      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">{info.description}</p>

      <div className="mt-6 flex w-full flex-col items-start gap-2.5">
        <Link href={backHref} className={buttonVariants({ className: 'w-full min-w-[11rem] sm:w-auto' })}>
          Kembali ke halaman
        </Link>
        <Link
          href="/kontak"
          className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-semibold text-[var(--hafta-700)] underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
        >
          Hubungi tim Hafta
        </Link>
      </div>

      <p className="mt-6 text-[11px] leading-relaxed text-muted-foreground">
        Jangan sertakan data pasien atau informasi medis saat menghubungi tim Hafta.
      </p>
    </section>
  );
}
