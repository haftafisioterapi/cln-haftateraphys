import Link from 'next/link';
import { ArrowUpRight, Clock3, DatabaseBackup, ServerCog, ShieldAlert, ShieldCheck, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/observability/format';
import { presentStatus } from '@/lib/observability/status';
import { severityPolicy } from '@/lib/observability/alert-policy';
import type {
  BackupRecoverySummary,
  SecuritySignalSummary,
  SystemHealthSummary,
  UserDistribution,
} from '@/server/queries/superadmin-dashboard';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { MetadataBadge, StatusBadge } from './status-badge';

/**
 * Empat summary card utama Beranda Superadmin.
 *
 * Anatomi mengikuti kartu ringkasan dashboard Hafta (label uppercase, bubble
 * ikon, nilai besar, CTA pil). Kartu pertama mempertahankan perlakuan oranye
 * sebagai identitas, tetapi status gangguan memakai tone semantik agar tidak
 * tersamarkan branding.
 */

type Accent = 'primary' | 'warning' | 'critical' | 'neutral';

const ACCENT_FRAME: Record<Accent, string> = {
  primary: 'border-[var(--hafta-400)] bg-[var(--hafta-300)] text-[var(--hafta-950)]',
  warning: 'border-[var(--hafta-200)] bg-[var(--hafta-50)] text-foreground',
  critical: 'border-[var(--hafta-red-300)] bg-[var(--hafta-red-50)] text-foreground',
  neutral: 'border-border bg-card text-foreground',
};

const ACCENT_BUBBLE: Record<Accent, string> = {
  primary: 'bg-card/70 text-foreground',
  warning: 'bg-[var(--hafta-100)] text-[var(--hafta-700)]',
  critical: 'bg-[var(--hafta-red-100)] text-[var(--hafta-red-700)]',
  neutral: 'bg-[var(--hafta-100)] text-[var(--hafta-800)]',
};

const ACCENT_LABEL: Record<Accent, string> = {
  primary: 'text-foreground/70',
  warning: 'text-[var(--hafta-700)]',
  critical: 'text-[var(--hafta-red-700)]',
  neutral: 'text-muted-foreground',
};

const ACCENT_BODY: Record<Accent, string> = {
  primary: 'text-foreground/80',
  warning: 'text-[var(--hafta-700)]',
  critical: 'text-[var(--hafta-red-700)]',
  neutral: 'text-muted-foreground',
};

const ACCENT_CTA: Record<Accent, string> = {
  primary: 'border-[var(--hafta-900)]/15 bg-card/80 hover:bg-card',
  warning: 'border-[var(--hafta-200)] bg-card/80 hover:bg-card',
  critical: 'border-[var(--hafta-red-300)] bg-card/80 hover:bg-card',
  neutral: 'bg-[var(--hafta-100)] hover:bg-[var(--hafta-org-100)]',
};

function SummaryCardFrame({
  accent,
  label,
  labelTooltip,
  icon: Icon,
  children,
  cta,
  ctaHref,
  ctaLabel,
  className,
}: {
  accent: Accent;
  label: string;
  /** Penjelasan singkat definisi metrik (Tooltip global). */
  labelTooltip?: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  cta: string;
  ctaHref: string;
  ctaLabel?: string;
  className?: string;
}) {
  return (
    <article
      className={cn('flex h-full flex-col justify-between rounded-3xl border p-3.5', ACCENT_FRAME[accent], className)}
    >
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1">
            <p className={cn('text-[9px] font-bold uppercase tracking-[0.08em]', ACCENT_LABEL[accent])}>{label}</p>
            {labelTooltip ? (
              <InfoTooltip
                label={`Penjelasan ${label.toLowerCase()}`}
                content={labelTooltip}
                className={cn('size-4', ACCENT_LABEL[accent])}
                iconClassName="size-3"
              />
            ) : null}
          </span>
          <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', ACCENT_BUBBLE[accent])}>
            <Icon className="h-4 w-4" />
          </span>
        </div>
        {children}
      </div>
      <Link
        href={ctaHref}
        aria-label={ctaLabel ?? cta}
        className={cn(
          'mt-3 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full border text-sm font-medium leading-5 transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring',
          ACCENT_CTA[accent],
        )}
      >
        {cta}
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </article>
  );
}

export function SystemStatusCard({ system }: { system: SystemHealthSummary }) {
  const accent: Accent =
    system.status === 'OUTAGE'
      ? 'critical'
      : system.status === 'DEGRADED'
        ? 'warning'
        : system.status === 'OPERATIONAL' || system.status === 'MAINTENANCE'
          ? 'primary'
          : 'neutral';

  const notOk = system.counts.degraded + system.counts.outage + system.counts.notConfigured + system.counts.unknown;

  return (
    <SummaryCardFrame
      accent={accent}
      label="Status sistem"
      labelTooltip="Status keseluruhan integrasi berdasarkan pemeriksaan terakhir. Satu layanan bermasalah dapat menurunkan status."
      icon={ServerCog}
      cta="Lihat Kesehatan Sistem"
      ctaLabel="Lihat kesehatan sistem pada halaman pemeliharaan"
      ctaHref="/dashboard/maintenance"
    >
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <p className="text-xl font-extrabold leading-tight sm:text-2xl">{system.statusLabel}</p>
        {accent !== 'primary' ? <StatusBadge status={system.status} /> : null}
      </div>
      <p className={cn('mt-1.5 flex flex-wrap items-center gap-x-1 text-[10px] leading-relaxed', ACCENT_BODY[accent])}>
        <span className="font-semibold">
          {system.counts.operational}/{system.counts.total} integrasi beroperasi
        </span>
        {notOk > 0 ? <span>· {notOk} perlu perhatian</span> : null}
      </p>
      <p className={cn('mt-1 inline-flex items-center gap-1 text-[10px]', ACCENT_BODY[accent])}>
        <Clock3 className="h-3 w-3" aria-hidden="true" />
        Diperiksa {formatDateTime(system.checkedAt)}
      </p>
    </SummaryCardFrame>
  );
}

export function UsersCard({ users }: { users: UserDistribution }) {
  const unavailable = users.state === 'unavailable';

  return (
    <SummaryCardFrame
      accent="neutral"
      label="Total pengguna"
      labelTooltip="Jumlah akun staf dan pasien, termasuk akun yang belum terverifikasi email."
      icon={Users}
      cta="Kelola Pengguna"
      ctaHref="/dashboard/users"
    >
      {unavailable ? (
        <>
          <p className="mt-2 text-xl font-extrabold leading-tight text-foreground">Tidak dapat dimuat</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
            Data pengguna tidak tersedia saat ini. Bagian lain tetap dapat digunakan.
          </p>
        </>
      ) : (
        <>
          <p className="mt-2 text-2xl font-extrabold leading-none text-foreground">
            {formatNumber(users.total)}
            <span className="ml-1 text-xs font-semibold text-muted-foreground">akun</span>
          </p>
          <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
            {users.roleCount} role aktif · {formatNumber(users.active)} aktif · {formatNumber(users.suspended)} nonaktif
          </p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground/80">
            {formatNumber(users.unverified)} akun belum terverifikasi email.
          </p>
        </>
      )}
    </SummaryCardFrame>
  );
}

export function SecurityCard({ security }: { security: SecuritySignalSummary }) {
  const unavailable = security.state === 'unavailable';
  const hasCritical = security.highestSeverity === 'P0' || security.highestSeverity === 'P1';
  const accent: Accent = unavailable
    ? 'neutral'
    : hasCritical
      ? 'critical'
      : security.openSignals > 0
        ? 'warning'
        : 'neutral';

  return (
    <SummaryCardFrame
      accent={accent}
      label="Keamanan sistem"
      labelTooltip="Sinyal keamanan yang terbuka pada jendela pemantauan, dihitung dari log audit."
      icon={security.openSignals > 0 ? ShieldAlert : ShieldCheck}
      cta="Tinjau Keamanan"
      ctaLabel="Tinjau sinyal keamanan pada log audit"
      ctaHref="/dashboard/audit-logs"
    >
      {unavailable ? (
        <>
          <p className="mt-2 text-xl font-extrabold leading-tight text-foreground">Tidak dapat dimuat</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
            Sumber sinyal keamanan tidak dapat dibaca saat ini.
          </p>
        </>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-baseline gap-1.5">
            <p className="text-2xl font-extrabold leading-none text-foreground">{formatNumber(security.openSignals)}</p>
            <span className="text-xs font-semibold text-muted-foreground">sinyal terbuka</span>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
            {security.highestSeverity
              ? `Prioritas tertinggi ${security.highestSeverity} · ${severityPolicy(security.highestSeverity).label}`
              : 'Tidak ada sinyal pada jendela pemantauan.'}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <MetadataBadge tone="unknown" title="Aplikasi belum memiliki pencatatan insiden keamanan terverifikasi.">
              Sumber sinyal: log audit
            </MetadataBadge>
            {!security.failedLoginTelemetry ? (
              <MetadataBadge tone="neutral" title="Login gagal belum dicatat aplikasi, sehingga tidak dihitung.">
                Login gagal belum terekam
              </MetadataBadge>
            ) : null}
          </div>
        </>
      )}
    </SummaryCardFrame>
  );
}

export function BackupStatusCard({ backup }: { backup: BackupRecoverySummary }) {
  const unavailable = backup.state === 'unavailable' || backup.state === 'not_configured';
  const critical = backup.readiness.status === 'CRITICAL' || backup.integrity.status === 'FAILED';
  const warning = backup.rpo.satisfied === false || backup.readiness.status === 'WARNING';
  const accent: Accent = unavailable ? 'neutral' : critical ? 'critical' : warning ? 'warning' : 'neutral';
  const statusTone = critical ? 'critical' : warning ? 'warning' : backup.lastSuccessful ? 'positive' : 'unknown';

  return (
    <SummaryCardFrame
      accent={accent}
      label="Backup terakhir"
      labelTooltip="Waktu backup berhasil terakhir. Integritas arsip belum tentu berarti siap dipulihkan."
      icon={DatabaseBackup}
      cta="Kelola Backup"
      ctaHref="/dashboard/backup-recovery"
    >
      {unavailable ? (
        <>
          <p className="mt-2 text-xl font-extrabold leading-tight text-foreground">Belum tersedia</p>
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{backup.error?.message}</p>
        </>
      ) : (
        <>
          <p className="mt-2 text-xl font-extrabold leading-tight text-foreground">
            {backup.lastSuccessful ? formatRelative(backup.lastSuccessful.completedAt, backup.checkedAt) : 'Belum ada backup'}
          </p>
          <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
            {backup.lastSuccessful
              ? `Recovery point ${formatDateTime(backup.lastSuccessful.recoveryPointAt)}`
              : 'Belum ada job backup yang selesai.'}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            <MetadataBadge tone={statusTone} title="Integritas arsip, bukan bukti pemulihan.">
              Integritas:{' '}
              {backup.integrity.status === 'VERIFIED'
                ? 'terverifikasi'
                : backup.integrity.status === 'FAILED'
                  ? 'gagal'
                  : backup.integrity.status === 'PENDING'
                    ? 'menunggu'
                    : 'belum diketahui'}
            </MetadataBadge>
            <MetadataBadge
              tone={backup.rpo.satisfied === null ? 'unknown' : backup.rpo.satisfied ? 'positive' : 'critical'}
              title={`Target RPO ${backup.rpo.targetHours} jam.`}
            >
              {backup.rpo.recoveryPointAgeHours === null
                ? 'RPO belum terukur'
                : backup.rpo.satisfied
                  ? 'Dalam RPO'
                  : 'Melewati RPO'}
            </MetadataBadge>
            {backup.rpo.schedulePolicyNote ? (
              <MetadataBadge tone="warning" title={backup.rpo.schedulePolicyNote}>
                Full System harian &gt; RPO
              </MetadataBadge>
            ) : null}
          </div>
        </>
      )}
    </SummaryCardFrame>
  );
}
