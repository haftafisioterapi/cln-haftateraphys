import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * Kerangka section dashboard Superadmin.
 *
 * Memakai `Card` global agar radius, border, spacing, dan tipografi tetap
 * mengikuti design system Hafta (tidak ada styling lokal yang menyimpang).
 */
export function SectionPanel({
  id,
  eyebrow,
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
  footer,
}: {
  id?: string;
  eyebrow?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
}) {
  return (
    <Card id={id} className={cn('h-full gap-3 border-border/60 py-3.5 sm:py-4', className)}>
      <CardHeader className="gap-0.5">
        <div className="min-w-0">
          {eyebrow ? (
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{eyebrow}</p>
          ) : null}
          <CardTitle className="mt-0.5 text-base font-bold leading-snug text-foreground">
            <h2>{title}</h2>
          </CardTitle>
          {description ? (
            <CardDescription className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {description}
            </CardDescription>
          ) : null}
        </div>
        {action ? <CardAction className="self-start">{action}</CardAction> : null}
      </CardHeader>
      <CardContent className={cn('min-w-0', bodyClassName)}>{children}</CardContent>
      {footer ? <div className="px-(--card-spacing) pt-2">{footer}</div> : null}
    </Card>
  );
}

export function PanelLink({
  href,
  children,
  className,
  ariaLabel,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-[var(--hafta-50)] px-2.5 text-[11px] font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35',
        className,
      )}
    >
      {children}
      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
    </Link>
  );
}

export function SectionEmptyState({
  title,
  description,
  tone = 'neutral',
}: {
  title: string;
  description?: string;
  tone?: 'neutral' | 'warning';
}) {
  return (
    <div
      role="status"
      className={cn(
        'rounded-2xl border px-3 py-4 text-center',
        tone === 'warning'
          ? 'border-[var(--hafta-200)] bg-[var(--hafta-50)]/70'
          : 'border-dashed border-border bg-[var(--hafta-surface-soft)]',
      )}
    >
      <p className="text-xs font-semibold text-foreground">{title}</p>
      {description ? (
        <p className="mx-auto mt-1 max-w-md text-[11px] leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}
