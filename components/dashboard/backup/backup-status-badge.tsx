import { AlertTriangle, CheckCircle2, CircleHelp, Clock3, Database, DatabaseBackup, FileArchive, Loader2, XCircle } from 'lucide-react';
import { badgeVariants } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function BackupTypeIcon({ type, className }: { type: string; className?: string }) {
  const Icon = type === 'DATABASE' ? Database : type === 'DOCUMENTS' ? FileArchive : DatabaseBackup;
  return <Icon className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
}

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'border-success/25 bg-success/5 text-[var(--hafta-grn-800)]',
  warning: 'border-warning/25 bg-warning/5 text-[var(--hafta-700)]',
  danger: 'border-[var(--hafta-red-200)] bg-[var(--hafta-red-50)] text-[var(--hafta-red-800)]',
  info: 'border-[var(--hafta-ble-200)] bg-[var(--hafta-ble-50)] text-[var(--hafta-ble-800)]',
  neutral: 'border-[var(--hafta-line)] bg-[var(--hafta-surface-soft)] text-stone-700',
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
        badgeVariants({ variant: 'outline' }),
        'gap-1.5 px-2.5 py-1 text-xs leading-tight',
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
    QUEUED: { label: 'Dalam antrean', tone: 'warning', icon: 'clock' },
    PROCESSING: { label: 'Sedang diproses', tone: 'info', icon: 'spin' },
    DUMPING: { label: 'Membuat dump', tone: 'info', icon: 'spin' },
    COMPRESSING: { label: 'Kompresi', tone: 'info', icon: 'spin' },
    ENCRYPTING: { label: 'Enkripsi', tone: 'info', icon: 'spin' },
    UPLOADING: { label: 'Unggah', tone: 'info', icon: 'spin' },
    VERIFYING: { label: 'Memverifikasi', tone: 'info', icon: 'spin' },
    COMPLETED: { label: 'Selesai', tone: 'success', icon: 'check' },
    FAILED: { label: 'Gagal', tone: 'danger', icon: 'x' },
    CANCEL_REQUESTED: { label: 'Pembatalan diminta', tone: 'warning', icon: 'clock' },
    CANCELLED: { label: 'Dibatalkan', tone: 'neutral', icon: 'x' },
  };

const INTEGRITY: Record<string, { label: string; tone: StatusTone; icon: 'check' | 'x' | 'clock' | 'help' | 'spin' }> =
  {
    VERIFIED: { label: 'Terverifikasi', tone: 'success', icon: 'check' },
    PENDING: { label: 'Belum diverifikasi', tone: 'neutral', icon: 'clock' },
    VERIFYING: { label: 'Memverifikasi', tone: 'info', icon: 'spin' },
    FAILED: { label: 'Verifikasi gagal', tone: 'danger', icon: 'x' },
    UNKNOWN: { label: 'Tidak diketahui', tone: 'neutral', icon: 'help' },
  };

const HEALTH: Record<string, { label: string; tone: StatusTone; icon: 'check' | 'x' | 'clock' | 'help' | 'spin' }> = {
  CONNECTED: { label: 'Terhubung', tone: 'success', icon: 'check' },
  DEGRADED: { label: 'Lambat', tone: 'warning', icon: 'clock' },
  DISCONNECTED: { label: 'Terputus', tone: 'danger', icon: 'x' },
  UNKNOWN: { label: 'Tidak diketahui', tone: 'neutral', icon: 'help' },
  NOT_CONFIGURED: { label: 'Belum dikonfigurasi', tone: 'neutral', icon: 'help' },
  NOT_CHECKED: { label: 'Belum diperiksa', tone: 'neutral', icon: 'help' },
  UNAVAILABLE: { label: 'Tidak tersedia', tone: 'danger', icon: 'x' },
  HEARTBEAT_MISSING: { label: 'Heartbeat belum ada', tone: 'neutral', icon: 'help' },
  HEARTBEAT_STALE: { label: 'Heartbeat kedaluwarsa', tone: 'warning', icon: 'clock' },
  RUNNING: { label: 'Berjalan', tone: 'success', icon: 'check' },
  ENABLED: { label: 'Aktif', tone: 'info', icon: 'clock' },
  MISSED: { label: 'Terlewat', tone: 'danger', icon: 'x' },
  DUE: { label: 'Jatuh tempo', tone: 'warning', icon: 'clock' },
  SCHEDULED: { label: 'Terjadwal', tone: 'success', icon: 'clock' },
  DISABLED: { label: 'Nonaktif', tone: 'neutral', icon: 'help' },
};

const READINESS: Record<string, { label: string; tone: StatusTone; icon: 'check' | 'x' | 'clock' | 'help' | 'alert' }> =
  {
    VERIFIED: { label: 'Siap', tone: 'success', icon: 'check' },
    NEEDS_VERIFICATION: { label: 'Perlu verifikasi', tone: 'warning', icon: 'clock' },
    WARNING: { label: 'Perlu tindakan', tone: 'warning', icon: 'alert' },
    CRITICAL: { label: 'Kritis', tone: 'danger', icon: 'x' },
    UNKNOWN: { label: 'Belum dapat dinilai', tone: 'neutral', icon: 'help' },
  };

export function JobStatusBadge({ status, historical = false }: { status: string; historical?: boolean }) {
  const config = JOB_STATUS[status] ?? { label: status, tone: 'neutral' as const, icon: 'dot' as const };
  return (
    <StatusBadge tone={config.tone} icon={historical && config.icon === 'spin' ? 'clock' : config.icon}>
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

export const INTEGRITY_STATUS_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(INTEGRITY).map(([key, value]) => [key, value.label]),
);

export const TYPE_LABEL: Record<string, string> = {
  DATABASE: 'Database',
  DOCUMENTS: 'Dokumen',
  FULL_SYSTEM: 'Sistem lengkap',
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
