import Link from 'next/link';
import { CalendarClock, CheckCircle2, DatabaseBackup, History, RefreshCw, ShieldCheck, Timer } from 'lucide-react';
import { formatDateTime, formatRelative } from '@/lib/observability/format';
import type { BackupRecoverySummary } from '@/server/queries/superadmin-dashboard';
import type { StatusTone } from '@/lib/observability/status';
import { SectionEmptyState, SectionPanel } from './section-panel';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { MetadataBadge } from './status-badge';
import { BackupActionButton } from './backup-action-button';

const READINESS: Record<string, { label: string; tone: StatusTone; description: string }> = {
  VERIFIED: {
    label: 'Siap pemulihan',
    tone: 'positive',
    description: 'Backup terverifikasi dalam RPO dan test restore terisolasi terbaru berhasil.',
  },
  NEEDS_VERIFICATION: {
    label: 'Belum terverifikasi',
    tone: 'warning',
    description: 'Ada backup, tetapi integritas dan/atau test restore belum terbukti.',
  },
  WARNING: {
    label: 'Perlu perhatian',
    tone: 'warning',
    description: 'Kesiapan pemulihan belum ideal (RPO, test restore, atau worker).',
  },
  CRITICAL: {
    label: 'Kritis',
    tone: 'critical',
    description: 'Perlindungan data tidak memenuhi syarat minimum.',
  },
  UNKNOWN: {
    label: 'Belum diketahui',
    tone: 'unknown',
    description: 'Belum ada bukti yang cukup untuk menyatakan kesiapan pemulihan.',
  },
};

const SCHEDULE_HEALTH: Record<string, { label: string; tone: StatusTone }> = {
  SCHEDULED: { label: 'Terjadwal', tone: 'positive' },
  DUE: { label: 'Jatuh tempo', tone: 'warning' },
  MISSED: { label: 'Terlewat', tone: 'critical' },
  DISABLED: { label: 'Nonaktif', tone: 'neutral' },
  UNKNOWN: { label: 'Belum diketahui', tone: 'unknown' },
};

function Metric({
  label,
  value,
  hint,
  tone = 'neutral',
  tooltip,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: StatusTone;
  /** Penjelasan istilah teknis (Tooltip global). */
  tooltip?: string;
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-[var(--hafta-surface-soft)] px-2.5 py-2">
      <dt className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
        {tooltip ? (
          <InfoTooltip
            label={`Penjelasan ${label.toLowerCase()}`}
            content={tooltip}
            className="size-4"
            iconClassName="size-3"
          />
        ) : null}
      </dt>
      <dd className="mt-0.5">
        <span className="block text-[11px] font-bold leading-snug text-foreground">{value}</span>
        {hint ? (
          <span className="mt-0.5 block">
            <MetadataBadge tone={tone}>{hint}</MetadataBadge>
          </span>
        ) : null}
      </dd>
    </div>
  );
}

/**
 * Backup & Recovery overview — membaca modul Backup & Disaster Recovery yang
 * sudah ada. Tidak ada job/orkestrasi baru di dashboard.
 *
 * Integritas arsip (`VERIFIED`) sengaja dipisah dari kesiapan pemulihan
 * (`readiness`), mengikuti `lib/backup/readiness.ts`.
 */
export function BackupOverviewPanel({
  backup,
  canCreateBackup,
}: {
  backup: BackupRecoverySummary;
  canCreateBackup: boolean;
}) {
  const readiness = READINESS[backup.readiness.status] ?? READINESS.UNKNOWN;
  const unavailable = backup.state === 'unavailable' || backup.state === 'not_configured';
  const config = backup.configuration;

  return (
    <SectionPanel
      id="backup-recovery"
      eyebrow="Perlindungan data"
      title="Backup & Recovery"
      description="Pantau perlindungan data dan kesiapan pemulihan sistem."
      footer={
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {canCreateBackup ? (
              <BackupActionButton
                config={{
                  backupStorageConfigured: config.backupStorageConfigured,
                  encryptionConfigured: config.encryptionConfigured,
                  currentEncryptionKeyId: config.currentEncryptionKeyId,
                }}
                variant="secondary"
                label="Buat Backup"
                className="h-9 text-[11px]"
              />
            ) : null}
            <Link
              href="/dashboard/backup-recovery?tab=history"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-[11px] font-bold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              Lihat Riwayat
            </Link>
          </div>
          <p className="text-[10px] leading-relaxed text-muted-foreground/80">
            Integritas arsip tidak sama dengan kesiapan pemulihan. Status siap hanya tampil bila ada test restore
            terisolasi terbaru yang berhasil.
          </p>
        </div>
      }
    >
      {unavailable ? (
        <SectionEmptyState tone="warning" title="Modul backup belum dapat dibaca" description={backup.error?.message} />
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <MetadataBadge tone={readiness.tone}>{readiness.label}</MetadataBadge>
            <MetadataBadge tone={backup.worker.healthy ? 'positive' : backup.worker.configured ? 'critical' : 'unknown'}>
              Worker {backup.worker.healthy ? 'siaga' : backup.worker.configured ? 'tanpa heartbeat' : 'belum diketahui'}
            </MetadataBadge>
            <MetadataBadge tone={backup.configuration.workerConfigured ? 'positive' : 'neutral'}>
              Dispatch langsung {backup.configuration.workerConfigured ? 'siap' : 'belum dikonfigurasi'}
            </MetadataBadge>
            <MetadataBadge tone={backup.scheduler.healthy ? 'positive' : 'unknown'}>
              Scheduler {backup.scheduler.healthy ? 'aktif' : 'belum terdeteksi'}
            </MetadataBadge>
          </div>

          <p className="text-[10px] leading-relaxed text-muted-foreground">{readiness.description}</p>

          {backup.readiness.reasons.length > 0 ? (
            <ul className="list-inside list-disc space-y-0.5 text-[10px] leading-relaxed text-muted-foreground">
              {backup.readiness.reasons.slice(0, 3).map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}

          {backup.failureAfterLastSuccessful && backup.latestFailureAt ? (
            <p
              role="status"
              className="rounded-xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] px-2.5 py-2 text-[10px] leading-relaxed text-[var(--hafta-700)]"
            >
              Job backup gagal terbaru ({formatDateTime(backup.latestFailureAt)}) terjadi setelah backup sukses terakhir.
              Riwayat kegagalan tetap tersedia di riwayat backup.
            </p>
          ) : null}

          <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <Metric
              label="Backup berhasil terakhir"
              tooltip="Waktu selesai job backup terakhir yang berstatus sukses."
              value={backup.lastSuccessful ? formatRelative(backup.lastSuccessful.completedAt, backup.checkedAt) : 'Belum ada'}
              hint={backup.lastSuccessful ? backup.lastSuccessful.reference : undefined}
              tone={backup.lastSuccessful ? 'positive' : 'critical'}
            />
            <Metric
              label="Recovery point"
              tooltip="Titik waktu data terakhir yang dapat dipulihkan dari backup."
              value={backup.lastSuccessful ? formatDateTime(backup.lastSuccessful.recoveryPointAt) : 'Belum tersedia'}
            />
            <Metric
              label="Backup otomatis"
              tooltip="Jumlah jadwal backup otomatis yang aktif dan akan dijalankan scheduler."
              value={backup.automaticBackup.enabled ? 'Aktif' : 'Tidak aktif'}
              hint={`${backup.automaticBackup.enabledSchedules}/${backup.automaticBackup.totalSchedules} jadwal aktif`}
              tone={backup.automaticBackup.enabled ? 'positive' : 'warning'}
            />
            <Metric
              label="Jadwal berikutnya"
              tooltip="Waktu jadwal backup otomatis berikutnya beserta kesehatan jadwalnya."
              value={backup.nextScheduled ? formatDateTime(backup.nextScheduled.nextRunAt) : 'Belum dijadwalkan'}
              hint={backup.nextScheduled ? SCHEDULE_HEALTH[backup.nextScheduled.health]?.label : undefined}
              tone={
                backup.nextScheduled ? (SCHEDULE_HEALTH[backup.nextScheduled.health]?.tone ?? 'unknown') : 'unknown'
              }
            />
            <Metric
              label="Integritas arsip"
              tooltip="Nilai checksum untuk memastikan isi file backup tidak berubah atau rusak. Bukan bukti pemulihan."
              value={
                backup.integrity.status === 'VERIFIED'
                  ? 'Terverifikasi'
                  : backup.integrity.status === 'FAILED'
                    ? 'Gagal'
                    : backup.integrity.status === 'PENDING'
                      ? 'Menunggu verifikasi'
                      : 'Belum diketahui'
              }
              hint={backup.integrity.reference ?? undefined}
              tone={
                backup.integrity.status === 'VERIFIED'
                  ? 'positive'
                  : backup.integrity.status === 'FAILED'
                    ? 'critical'
                    : 'unknown'
              }
            />
            <Metric
              label="Test restore terakhir"
              tooltip="Pengujian pemulihan backup pada lingkungan terisolasi tanpa mengubah database production."
              value={
                backup.testRestore.lastStatus === 'COMPLETED'
                  ? formatRelative(backup.testRestore.lastCompletedAt, backup.checkedAt)
                  : backup.testRestore.lastStatus === 'FAILED'
                    ? 'Gagal'
                    : 'Belum pernah'
              }
              hint={backup.testRestore.reference ?? undefined}
              tone={
                backup.testRestore.lastStatus === 'COMPLETED'
                  ? 'positive'
                  : backup.testRestore.lastStatus === 'FAILED'
                    ? 'critical'
                    : 'warning'
              }
            />
            <Metric
              label="RPO"
              tooltip="Batas maksimum kehilangan data yang dapat ditoleransi ketika sistem mengalami kegagalan."
              value={`Target ${backup.rpo.targetHours} jam`}
              hint={
                backup.rpo.recoveryPointAgeHours === null
                  ? 'Recovery point belum terukur'
                  : `${Math.round(backup.rpo.recoveryPointAgeHours)} jam usia recovery point`
              }
              tone={backup.rpo.satisfied === null ? 'unknown' : backup.rpo.satisfied ? 'positive' : 'critical'}
            />
            <Metric
              label="RTO"
              tooltip="Target maksimum waktu untuk memulihkan layanan setelah terjadi kegagalan."
              value={`Target ${backup.rto.targetHours} jam`}
              hint={backup.rto.lastDrillAvailable ? 'Test restore terisolasi tercatat' : 'Belum ada drill pemulihan'}
              tone={backup.rto.lastDrillAvailable ? 'positive' : 'unknown'}
            />
          </dl>

          {backup.rpo.schedulePolicyNote ? (
            <p
              className="rounded-xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] px-2.5 py-2 text-[10px] leading-relaxed text-[var(--hafta-700)]"
              title={backup.rpo.schedulePolicyNote}
            >
              Kebijakan jadwal perlu ditinjau: Full System harian berjalan lebih jarang dari target RPO.
              Target RPO dan jadwal tidak diubah.
            </p>
          ) : null}

          <ul className="flex flex-wrap gap-1">
            {[
              { label: 'Bucket backup', ok: config.backupStorageConfigured, icon: DatabaseBackup },
              { label: 'Enkripsi', ok: config.encryptionConfigured, icon: ShieldCheck },
              { label: 'Koneksi langsung', ok: config.directDatabaseConfigured, icon: RefreshCw },
              { label: 'RPO terukur', ok: backup.rpo.satisfied === true, icon: Timer },
              { label: 'Jadwal', ok: backup.automaticBackup.enabled, icon: CalendarClock },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.label}>
                  <MetadataBadge tone={item.ok ? 'positive' : 'unknown'}>
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    {item.label}: {item.ok ? 'siap' : 'belum'}
                  </MetadataBadge>
                </li>
              );
            })}
          </ul>

          {backup.counts.active > 0 ? (
            <p className="flex items-center gap-1 rounded-lg bg-[var(--hafta-50)] px-2 py-1 text-[10px] text-[var(--hafta-700)]">
              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              {backup.counts.active} job backup sedang berjalan.
            </p>
          ) : null}
        </div>
      )}
    </SectionPanel>
  );
}
