'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { CopyReferenceButton } from '@/components/errors/copy-reference-button';
import { ErrorIllustration } from '@/components/errors/error-illustration';
import { cn } from '@/lib/utils';
import {
  buildIncidentStatusHref,
  createIncidentReference,
  getErrorInfo,
  type AppErrorCode,
  type ErrorIllustration as ErrorIllustrationVariant,
  type ErrorOrigin,
} from '@/lib/error-catalog';

export type ErrorAction = {
  href: string;
  label: string;
  /** Link keluar aplikasi (mis. WhatsApp) dibuka di tab baru. */
  external?: boolean;
};

export type ErrorStateProps = {
  code: AppErrorCode;
  title?: string;
  description?: string;
  illustration?: ErrorIllustrationVariant;
  digest?: string | null;
  /** Tampilkan referensi insiden (disarankan hanya untuk 500). */
  showReference?: boolean;
  /** Recovery in-place (Next.js error boundary `reset`). */
  onRetry?: () => void;
  /**
   * `reload` dipakai halaman yang tidak berada di dalam error boundary
   * (mis. pemeliharaan) sehingga tombol recovery memuat ulang halaman.
   */
  retryMode?: 'reset' | 'reload';
  retryLabel?: string;
  primaryAction?: ErrorAction;
  secondaryAction?: ErrorAction;
  /**
   * Tautan Informasi Kendala dengan referensi yang sama. Lebih disarankan
   * daripada `secondaryAction` untuk error 500/403 agar referensi terbawa.
   */
  incidentAction?: { origin: ErrorOrigin; from?: string | null };
  /** Supporting information di bawah action group (mis. countdown 503). */
  supporting?: ReactNode;
  className?: string;
  /**
   * `role="alert"` hanya untuk error runtime (boundary), bukan halaman error
   * statis yang memang sengaja dibuka pengguna.
   */
  announce?: boolean;
};

function ActionLink({ action, variant }: { action: ErrorAction; variant: 'primary' | 'secondary' }) {
  const className =
    variant === 'primary'
      ? buttonVariants({ className: 'w-full min-w-[11rem] sm:w-auto' })
      : 'inline-flex min-h-11 items-center rounded-full px-3 text-xs font-semibold text-[var(--hafta-700)] underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring';

  if (action.external) {
    return (
      <a href={action.href} target="_blank" rel="noopener noreferrer" className={className}>
        {action.label}
      </a>
    );
  }

  return (
    <Link href={action.href} className={className}>
      {action.label}
    </Link>
  );
}

export function ErrorState({
  code,
  title,
  description,
  illustration,
  digest,
  showReference = false,
  onRetry,
  retryMode = 'reset',
  retryLabel = 'Coba lagi',
  primaryAction,
  secondaryAction,
  incidentAction,
  supporting,
  className,
  announce = false,
}: ErrorStateProps) {
  const info = getErrorInfo(code);
  const headingId = useId();
  const descriptionId = useId();
  const [retrying, setRetrying] = useState(false);
  const retryTimer = useRef<number | null>(null);

  // Referensi harus stabil untuk occurrence yang sama: memo per digest/error.
  // `headingId` dipakai sebagai seed deterministik bila server tidak memberi
  // digest, sehingga SSR dan hydration menghasilkan referensi yang sama.
  const reference = useMemo(
    () => (showReference ? createIncidentReference(code, digest, headingId) : null),
    [showReference, code, digest, headingId],
  );

  const incidentHref = incidentAction
    ? buildIncidentStatusHref({
        code,
        origin: incidentAction.origin,
        reference,
        from: incidentAction.from,
      })
    : null;

  useEffect(() => {
    return () => {
      if (retryTimer.current) window.clearTimeout(retryTimer.current);
    };
  }, []);

  const canRetry = Boolean(onRetry) || retryMode === 'reload';
  const effectiveSecondary =
    secondaryAction ??
    (incidentHref ? { href: incidentHref, label: 'Informasi kendala' } : undefined) ??
    (canRetry ? primaryAction : undefined);

  function handleRetry() {
    if (retrying) return;
    setRetrying(true);
    if (retryTimer.current) window.clearTimeout(retryTimer.current);
    retryTimer.current = window.setTimeout(() => setRetrying(false), 2500);

    if (retryMode === 'reload' || !onRetry) {
      window.location.reload();
      return;
    }
    onRetry();
  }

  return (
    <section
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      role={announce ? 'alert' : undefined}
      data-error-surface
      className={cn(
        'hafta-error-enter mx-auto flex w-full max-w-[30rem] flex-col items-center text-center',
        className,
      )}
    >
      <ErrorIllustration variant={illustration ?? info.illustration} />

      <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--hafta-600)]">
        Error {code}
      </p>

      <h1
        id={headingId}
        className="mt-2 text-balance text-[1.5rem] font-semibold leading-[1.2] tracking-tight text-foreground sm:text-[1.75rem]"
      >
        {title ?? info.title}
      </h1>

      <p
        id={descriptionId}
        className="mt-3 max-w-[26rem] text-pretty text-sm leading-relaxed text-muted-foreground sm:text-[0.9375rem]"
      >
        {description ?? info.description}
      </p>

      <div className="mt-6 flex w-full flex-col items-center gap-2.5">
        {canRetry && retryMode === 'reload' && !onRetry ? (
          // Reload memakai anchor agar tetap berfungsi tanpa JS.
          <a href="" className={buttonVariants({ className: 'w-full min-w-[11rem] sm:w-auto' })}>
            <RotateCcw className="size-4" aria-hidden="true" />
            {retryLabel}
          </a>
        ) : canRetry ? (
          <Button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="w-full min-w-[11rem] sm:w-auto"
          >
            {retrying ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="size-4" aria-hidden="true" />
            )}
            {retrying ? 'Mencoba…' : retryLabel}
          </Button>
        ) : primaryAction ? (
          <ActionLink action={primaryAction} variant="primary" />
        ) : null}

        {effectiveSecondary ? (
          <ActionLink action={effectiveSecondary} variant="secondary" />
        ) : null}
      </div>

      {supporting ? <div className="mt-6 w-full">{supporting}</div> : null}

      {reference ? (
        <p className="mt-6 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
          <span>Referensi:</span>
          <span className="select-all font-mono font-semibold text-foreground/80">{reference}</span>
          <CopyReferenceButton reference={reference} alwaysShowLabel />
        </p>
      ) : null}
    </section>
  );
}
