'use client';

import {
  AlertTriangle,
  CalendarClock,
  Cloud,
  Database,
  DatabaseBackup,
  HardDrive,
  Info,
  ShieldCheck,
  Timer,
} from 'lucide-react';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import type { BackupOverview } from '@/server/queries/backup';
import type { BackupPermissions } from './types';
import { HealthBadge, IntegrityBadge, JobStatusBadge, ReadinessBadge, TYPE_LABEL } from './backup-status-badge';
import { formatBytes, formatDateTime, formatDuration, formatNumber, formatRelative } from './backup-format';
import { Button } from '@/components/ui/button';

function SummaryCard({
  label,
  tooltip,
  icon,
  children,
  note,
}: {
  label: string;
  /** Penjelasan singkat metrik (Tooltip global). */
  tooltip?: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  note?: React.ReactNode;
}) {
  return (
    <div className="rounded-3xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <span className="flex items-center gap-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
          {tooltip ? (
            <InfoTooltip
              label={`Penjelasan ${label.toLowerCase()}`}
              content={tooltip}
              className="size-4"
              iconClassName="size-3"
            />
          ) : null}
        </span>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--hafta-org-50)] text-[var(--hafta-ink)]">
          {icon}
        </span>
      </div>
      <div className="mt-2 min-w-0">{children}</div>
      {note ? <div className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{note}</div> : null}
    </div>
  );
}

export function BackupOverviewPanel({
  overview,
  permissions,
  onViewJob,
  onCreate,
  onOpenTab,
}: {
  overview: BackupOverview;
  permissions: BackupPermissions;
  onViewJob: (jobId: string) => void;
  onCreate: () => void;
  onOpenTab: (tab: string) => void;
}) {
  const configWarnings = [
    !overview.config.backupStorageConfigured
      ? 'Bucket backup (BACKUP_R2_*) belum dikonfigurasi. Backup tidak dapat diunggah.'
      : null,
    !overview.config.encryptionConfigured ? 'Kunci enkripsi backup belum tersedia. Backup tidak dijalankan.' : null,
    !overview.config.directDatabaseConfigured
      ? 'Koneksi database langsung (DIRECT_URL) belum dikonfigurasi. pg_dump diblokir.'
      : null,
    !overview.worker.healthy
      ? 'Worker backup belum memiliki heartbeat. Job manual akan tetap QUEUED sampai worker berjalan.'
      : null,
    !overview.scheduler.healthy
      ? 'Scheduler belum memiliki heartbeat. Jadwal tidak akan berjalan sampai cron/worker scheduler aktif.'
      : null,
  ].filter((item): item is string => Boolean(item));

  return (
    <div className="space-y-4 sm:space-y-5">
      {configWarnings.length > 0 ? (
        <section
          className="rounded-3xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] p-4 text-[var(--hafta-700)]"
          aria-label="Peringatan konfigurasi"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-bold">Sebagian infrastruktur backup belum siap</p>
              <ul className="mt-1.5 space-y-1 text-xs leading-relaxed">
                {configWarnings.map((warning) => (
                  <li key={warning}>• {warning}</li>
                ))}
              </ul>
              <p className="mt-2 text-[11px]">
                Status di dashboard tidak akan menampilkan Connected/Verified tanpa bukti pemeriksaan nyata.
              </p>
            </div>
          </div>
        </section>
      ) : null}

      <section aria-label="Ringkasan backup" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <SummaryCard
          label="Status Database"
          tooltip="Hasil pemeriksaan koneksi database pada permintaan ini, bukan status historis."
          icon={<Database className="h-4 w-4" aria-hidden="true" />}
          note={overview.database.detail}
        >
          <div className="flex flex-wrap items-center gap-2">
            <HealthBadge status={overview.database.status} />
            {overview.database.latencyMs !== null ? (
              <span className="text-xs text-muted-foreground">{overview.database.latencyMs} ms</span>
            ) : null}
          </div>
        </SummaryCard>

        <SummaryCard
          label="Penyimpanan Backup"
          tooltip="Status bucket penyimpanan privat untuk arsip backup dan latensi pemeriksaannya."
          icon={<Cloud className="h-4 w-4" aria-hidden="true" />}
          note={overview.storage.detail}
        >
          <div className="flex flex-wrap items-center gap-2">
            <HealthBadge status={overview.storage.status} />
            {overview.storage.latencyMs !== null ? (
              <span className="text-xs text-muted-foreground">{overview.storage.latencyMs} ms</span>
            ) : null}
          </div>
        </SummaryCard>

        <SummaryCard
          label="Backup Terakhir Berhasil"
          tooltip="Job backup terakhir berstatus COMPLETED. Integritas arsip ditampilkan terpisah dari kesiapan pemulihan."
          icon={<DatabaseBackup className="h-4 w-4" aria-hidden="true" />}
          note={
            overview.lastSuccessful
              ? `${formatRelative(overview.lastSuccessful.completedAt)} • ${formatDuration(
                  overview.lastSuccessful.durationMs,
                )}`
              : 'Belum ada backup COMPLETED.'
          }
        >
          {overview.lastSuccessful ? (
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => onViewJob(overview.lastSuccessful!.id)}
                className="max-w-full truncate text-left text-sm font-bold text-[var(--hafta-ink)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35"
              >
                {overview.lastSuccessful.reference}
              </button>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">
                  {TYPE_LABEL[overview.lastSuccessful.type] ?? overview.lastSuccessful.type}
                </span>
                <IntegrityBadge status={overview.lastSuccessful.verificationStatus} />
              </div>
              <p className="text-[11px] text-muted-foreground">{formatDateTime(overview.lastSuccessful.completedAt)}</p>
            </div>
          ) : (
            <p className="text-sm font-semibold text-muted-foreground">Belum tersedia</p>
          )}
        </SummaryCard>

        <SummaryCard
          label="Jadwal Backup Berikutnya"
          tooltip="Jadwal otomatis berikutnya menurut scheduler, bukan perkiraan dari browser."
          icon={<CalendarClock className="h-4 w-4" aria-hidden="true" />}
          note={
            overview.nextScheduled
              ? `${overview.nextScheduled.name} • ${formatRelative(overview.nextScheduled.nextRunAt)}`
              : 'Aktifkan jadwal untuk backup otomatis.'
          }
        >
          {overview.nextScheduled ? (
            <div className="space-y-1">
              <p className="text-sm font-bold text-[var(--hafta-ink)]">
                {formatDateTime(overview.nextScheduled.nextRunAt)}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <HealthBadge status={overview.nextScheduled.health} />
                <span className="text-xs text-muted-foreground">
                  {TYPE_LABEL[overview.nextScheduled.type] ?? overview.nextScheduled.type}
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-semibold text-muted-foreground">Tidak ada jadwal aktif</p>
              {permissions.scheduleManage ? (
                <button
                  type="button"
                  onClick={() => onOpenTab('schedule')}
                  className="text-xs font-bold text-[var(--hafta-400)] underline-offset-4 hover:underline"
                >
                  Atur jadwal
                </button>
              ) : null}
            </div>
          )}
        </SummaryCard>

        <SummaryCard
          label="Penyimpanan Terpakai"
          tooltip="Total ukuran objek backup pada bucket, dibatasi 5.000 objek per pemeriksaan."
          icon={<HardDrive className="h-4 w-4" aria-hidden="true" />}
          note={
            overview.storage.truncated
              ? 'Angka aktual dibatasi 5.000 objek pada pemeriksaan ini.'
              : `${formatNumber(overview.storage.objectCount)} objek backup.`
          }
        >
          <p className="text-lg font-bold text-[var(--hafta-ink)]">
            {formatBytes(overview.storage.totalBytes)}
            {overview.storage.truncated ? <span className="text-xs font-semibold"> (≥)</span> : null}
          </p>
          {/* Waktu relatif berubah tiap detik; server dan klien dapat menghitung
              nilai yang berbeda saat hidrasi. Nilai final tetap dihitung klien. */}
          <p className="text-[11px] text-muted-foreground" suppressHydrationWarning>
            {overview.storage.checkedAt ? `Diperiksa ${formatRelative(overview.storage.checkedAt)}` : 'Belum diperiksa'}
          </p>
        </SummaryCard>

        <SummaryCard
          label="Recovery Readiness"
          tooltip="Tingkat kesiapan pemulihan berdasarkan backup, verifikasi checksum, dan test restore terisolasi."
          icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
          note={
            overview.readiness.ageHours !== null
              ? `Recovery point terverifikasi ${Math.floor(overview.readiness.ageHours)} jam lalu.`
              : 'Belum ada recovery point terverifikasi.'
          }
        >
          <ReadinessBadge status={overview.readiness.status} />
          <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
            {overview.readiness.reasons.slice(0, 3).map((reason) => (
              <li key={reason}>• {reason}</li>
            ))}
          </ul>
        </SummaryCard>
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-3xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Backup terbaru</h2>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Status aktual dari job queue, bukan estimasi.</p>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab('history')}
              className="text-xs font-bold text-[var(--hafta-400)] underline-offset-4 hover:underline"
            >
              Lihat riwayat
            </button>
          </div>

          {overview.lastSuccessful ? (
            <ul className="mt-3 divide-y divide-border">
              {[overview.lastSuccessful].map((job) => (
                <li
                  key={job.id}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onViewJob(job.id)}
                      className="truncate text-sm font-bold text-[var(--hafta-ink)] underline-offset-4 hover:underline"
                    >
                      {job.reference}
                    </button>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {TYPE_LABEL[job.type] ?? job.type} • {formatDateTime(job.completedAt)} •{' '}
                      {formatBytes(job.fileSizeBytes)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <JobStatusBadge status={job.status} />
                    <IntegrityBadge status={job.verificationStatus} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-[var(--hafta-surface-soft)] p-5 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-card text-muted-foreground ring-1 ring-border">
                <DatabaseBackup className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="mt-2 text-sm font-bold text-[var(--hafta-ink)]">Belum ada backup</p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                Buat backup manual pertama, atau aktifkan jadwal setelah infrastruktur worker siap.
              </p>
              {permissions.create ? (
                <Button type="button" onClick={onCreate} className="mt-3">
                  Buat Backup
                </Button>
              ) : null}
            </div>
          )}
        </section>

        <aside className="space-y-3">
          <div className="rounded-3xl border border-border bg-card p-4">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              <Timer className="h-3.5 w-3.5" aria-hidden="true" /> Kesehatan operasional
              <InfoTooltip
                label="Penjelasan kesehatan operasional"
                content="Heartbeat menunjukkan worker dan scheduler masih aktif. Tanpa heartbeat, job akan tetap antre."
              />
            </h3>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Worker heartbeat</dt>
                <dd>
                  <HealthBadge status={overview.worker.healthy ? 'CONNECTED' : 'UNKNOWN'} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Scheduler heartbeat</dt>
                <dd>
                  <HealthBadge status={overview.scheduler.healthy ? 'CONNECTED' : 'UNKNOWN'} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Success rate 30 hari</dt>
                <dd className="font-bold text-[var(--hafta-ink)]">
                  {overview.metrics.successRate === null
                    ? 'Tidak tersedia'
                    : `${overview.metrics.successRate.toFixed(1)}%`}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Durasi rata-rata</dt>
                <dd className="font-bold text-[var(--hafta-ink)]">
                  {formatDuration(overview.metrics.averageDurationMs)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">Gagal 7 hari</dt>
                <dd className="font-bold text-[var(--hafta-ink)]">{formatNumber(overview.metrics.failedLast7Days)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] text-muted-foreground">
              Heartbeat: worker{' '}
              {overview.worker.lastHeartbeatAt ? formatRelative(overview.worker.lastHeartbeatAt) : 'belum ada'};
              scheduler{' '}
              {overview.scheduler.lastHeartbeatAt ? formatRelative(overview.scheduler.lastHeartbeatAt) : 'belum ada'}.
            </p>
          </div>

          <div className="rounded-3xl border border-border bg-card p-4 text-[11px] leading-relaxed text-muted-foreground">
            <p className="flex items-center gap-2 text-xs font-bold text-[var(--hafta-ink)]">
              <Info className="h-3.5 w-3.5" aria-hidden="true" /> Target pemulihan
              <InfoTooltip
                label="Penjelasan target pemulihan"
                content="RPO adalah batas kehilangan data yang ditoleransi; RTO adalah target waktu pemulihan layanan. Keduanya target, bukan hasil pengukuran."
              />
            </p>
            <p className="mt-2">
              RPO database {overview.rpoHours} jam dan RTO {overview.rtoHours} jam adalah target, bukan hasil
              pengukuran. Nilai aktual dihitung dari recovery point dan drill yang benar-benar dijalankan.
            </p>
            <p className="mt-2">Zona waktu jadwal: {overview.timezone}.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
