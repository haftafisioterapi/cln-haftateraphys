import { AlertTriangle, CheckCircle2, CircleHelp, Clock3, Loader2, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'border-[var(--hafta-grn-200)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)]',
  warning: 'border-[var(--hafta-200)] bg-[var(--hafta-50)] text-[var(--hafta-700)]',
  danger: 'border-[var(--hafta-red-200)] bg-[var(--hafta-red-50)] text-[var(--hafta-red-800)]',
  info: 'border-[var(--hafta-ble-200)] bg-[var(--hafta-ble-50)] text-[var(--hafta-ble-800)]',
  neutral: 'border-border bg-[var(--hafta-surface-soft)] text-muted-foreground',
};

export function StatusBadge({
  tone,
  children,
  icon = 'dot',
  className,
}: {
  tone: StatusTone;
  children: React.ReactNode;
  icon?: 'dot' | 'check' | 'alert' | 'x' | 'clock' | 'help' | 'spin';
  className?: string;
}) {
  const Icon =
    icon === 'check'
      ? CheckCircle2
      : icon === 'alert'
        ? AlertTriangle
        : icon === 'x'
          ? XCircle
          : icon === 'clock'
            ? Clock3
            : icon === 'help'
              ? CircleHelp
              : icon === 'spin'
                ? Loader2
                : null;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none',
        TONE_CLASS[tone],
        className,
      )}
    >
      {Icon ? (
        <Icon className={cn('h-3.5 w-3.5 shrink-0', icon === 'spin' && 'animate-spin')} aria-hidden="true" />
      ) : (
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      )}
      {children}
    </span>
  );
}

const JOB_STATUS: Record<string, { label: string; tone: StatusTone; icon: 'spin' | 'check' | 'x' | 'clock' | 'dot' }> =
  {
    QUEUED: { label: 'Antrean', tone: 'neutral', icon: 'clock' },
    PROCESSING: { label: 'Diproses', tone: 'info', icon: 'spin' },
    DUMPING: { label: 'Membuat dump', tone: 'info', icon: 'spin' },
    COMPRESSING: { label: 'Kompresi', tone: 'info', icon: 'spin' },
    ENCRYPTING: { label: 'Enkripsi', tone: 'info', icon: 'spin' },
    UPLOADING: { label: 'Unggah', tone: 'info', icon: 'spin' },
    VERIFYING: { label: 'Verifikasi', tone: 'info', icon: 'spin' },
    COMPLETED: { label: 'Selesai', tone: 'success', icon: 'check' },
    FAILED: { label: 'Gagal', tone: 'danger', icon: 'x' },
    CANCEL_REQUESTED: { label: 'Minta batal', tone: 'warning', icon: 'clock' },
    CANCELLED: { label: 'Dibatalkan', tone: 'neutral', icon: 'x' },
  };

const INTEGRITY: Record<string, { label: string; tone: StatusTone; icon: 'check' | 'x' | 'clock' | 'help' | 'spin' }> =
  {
    VERIFIED: { label: 'Terverifikasi', tone: 'success', icon: 'check' },
    PENDING: { label: 'Belum diverifikasi', tone: 'warning', icon: 'clock' },
    VERIFYING: { label: 'Memverifikasi', tone: 'info', icon: 'spin' },
    FAILED: { label: 'Verifikasi gagal', tone: 'danger', icon: 'x' },
    UNKNOWN: { label: 'Tidak diketahui', tone: 'neutral', icon: 'help' },
  };

const HEALTH: Record<string, { label: string; tone: StatusTone; icon: 'check' | 'x' | 'clock' | 'help' | 'spin' }> = {
  CONNECTED: { label: 'Terhubung', tone: 'success', icon: 'check' },
  DEGRADED: { label: 'Degraded', tone: 'warning', icon: 'clock' },
  DISCONNECTED: { label: 'Terputus', tone: 'danger', icon: 'x' },
  UNKNOWN: { label: 'Tidak diketahui', tone: 'neutral', icon: 'help' },
  MISSED: { label: 'Terlewat', tone: 'danger', icon: 'x' },
  DUE: { label: 'Jatuh tempo', tone: 'warning', icon: 'clock' },
  SCHEDULED: { label: 'Terjadwal', tone: 'success', icon: 'clock' },
  DISABLED: { label: 'Nonaktif', tone: 'neutral', icon: 'help' },
};

const READINESS: Record<string, { label: string; tone: StatusTone; icon: 'check' | 'x' | 'clock' | 'help' | 'alert' }> =
  {
    VERIFIED: { label: 'Verified', tone: 'success', icon: 'check' },
    NEEDS_VERIFICATION: { label: 'Perlu verifikasi', tone: 'warning', icon: 'clock' },
    WARNING: { label: 'Warning', tone: 'warning', icon: 'alert' },
    CRITICAL: { label: 'Critical', tone: 'danger', icon: 'x' },
    UNKNOWN: { label: 'Unknown', tone: 'neutral', icon: 'help' },
  };

export function JobStatusBadge({ status }: { status: string }) {
  const config = JOB_STATUS[status] ?? { label: status, tone: 'neutral' as const, icon: 'dot' as const };
  return (
    <StatusBadge tone={config.tone} icon={config.icon}>
      {config.label}
    </StatusBadge>
  );
}

export function IntegrityBadge({ status }: { status: string }) {
  const config = INTEGRITY[status] ?? { label: status, tone: 'neutral' as const, icon: 'help' as const };
  return (
    <StatusBadge tone={config.tone} icon={config.icon}>
      {config.label}
    </StatusBadge>
  );
}

export function HealthBadge({ status }: { status: string }) {
  const config = HEALTH[status] ?? { label: status, tone: 'neutral' as const, icon: 'help' as const };
  return (
    <StatusBadge tone={config.tone} icon={config.icon}>
      {config.label}
    </StatusBadge>
  );
}

export function ReadinessBadge({ status }: { status: string }) {
  const config = READINESS[status] ?? { label: status, tone: 'neutral' as const, icon: 'help' as const };
  return (
    <StatusBadge tone={config.tone} icon={config.icon}>
      {config.label}
    </StatusBadge>
  );
}

export const JOB_STATUS_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(JOB_STATUS).map(([key, value]) => [key, value.label]),
);

export const TYPE_LABEL: Record<string, string> = {
  DATABASE: 'Database',
  DOCUMENTS: 'Dokumen',
  FULL_SYSTEM: 'Full system',
};

export const TRIGGER_LABEL: Record<string, string> = {
  MANUAL: 'Manual',
  SCHEDULED: 'Terjadwal',
  SYSTEM: 'Sistem',
  RECOVERY_SAFETY: 'Safety backup',
};

export const OPERATION_LABEL: Record<string, string> = {
  BACKUP: 'Backup',
  VERIFY: 'Verifikasi',
  TEST_RESTORE: 'Test restore',
  RETENTION: 'Retensi',
};
