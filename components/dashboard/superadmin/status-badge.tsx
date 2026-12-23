import { CheckCircle2, CircleAlert, CircleSlash, CircleX, HelpCircle, Wrench } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { presentStatus, type IntegrationStatus, type StatusTone } from '@/lib/observability/status';
import { severityChipTone, severityPolicy, type AlertSeverity } from '@/lib/observability/alert-policy';

/**
 * Chip status tunggal untuk observability.
 *
 * Label teks selalu tampil; warna hanya penguat. Ini memenuhi AC-X05
 * (informasi tidak boleh disampaikan lewat warna saja).
 */

export const STATUS_TONE_CLASSES: Record<StatusTone, string> = {
  positive: 'border-[var(--hafta-grn-300)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)]',
  warning: 'border-[var(--hafta-200)] bg-[var(--hafta-50)] text-[var(--hafta-700)]',
  critical: 'border-[var(--hafta-red-300)] bg-[var(--hafta-red-50)] text-[var(--hafta-red-700)]',
  neutral: 'border-border bg-[var(--hafta-surface-soft)] text-muted-foreground',
  unknown: 'border-dashed border-border bg-card text-muted-foreground',
};

const STATUS_ICONS: Record<IntegrationStatus, React.ComponentType<{ className?: string }>> = {
  OPERATIONAL: CheckCircle2,
  DEGRADED: CircleAlert,
  OUTAGE: CircleX,
  MAINTENANCE: Wrench,
  NOT_CONFIGURED: CircleSlash,
  UNKNOWN: HelpCircle,
};

function BadgeWithHint({ title, className, children }: {
  title?: string;
  className: string;
  children: React.ReactNode;
}) {
  if (!title) return <span className={className}>{children}</span>;

  return (
    <Tooltip>
      <TooltipTrigger className={className}>{children}</TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </Tooltip>
  );
}

export function StatusBadge({
  status,
  label,
  title,
  className,
  showIcon = true,
}: {
  status: IntegrationStatus;
  label?: string;
  title?: string;
  className?: string;
  showIcon?: boolean;
}) {
  const presentation = presentStatus(status);
  const Icon = STATUS_ICONS[status];
  return (
    <BadgeWithHint
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
        STATUS_TONE_CLASSES[presentation.tone],
        className,
      )}
    >
      {showIcon ? <Icon className="h-3 w-3" aria-hidden="true" /> : null}
      {label ?? presentation.shortLabel}
    </BadgeWithHint>
  );
}

export function SeverityBadge({ severity, className }: { severity: AlertSeverity; className?: string }) {
  const policy = severityPolicy(severity);
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
        STATUS_TONE_CLASSES[severityChipTone(severity)],
        className,
      )}
    >
      {severity}
      <span className="sr-only">{policy.label}</span>
    </span>
  );
}

export function MetadataBadge({
  children,
  tone = 'neutral',
  className,
  title,
}: {
  children: React.ReactNode;
  tone?: StatusTone;
  className?: string;
  title?: string;
}) {
  return (
    <BadgeWithHint
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
        STATUS_TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </BadgeWithHint>
  );
}
