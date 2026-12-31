'use client';

import {
  AlertTriangle,
  Activity,
  CalendarClock,
  Cloud,
  Database,
  DatabaseBackup,
  HardDrive,
  Info,
  Timer,
} from 'lucide-react';
import { RECOVERY_SOURCE_LABEL } from '@/lib/backup/readiness';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import type { BackupOverview } from '@/server/queries/backup';
import type { BackupPermissions } from './types';
import { HealthBadge, IntegrityBadge, JobStatusBadge, ReadinessBadge, StatusBadge, TYPE_LABEL } from './backup-status-badge';
import { formatBytes, formatDateTime, formatDuration, formatNumber, formatRelative } from './backup-format';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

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
    <Card size="sm">
      <CardHeader className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <CardTitle className="text-sm">{label}</CardTitle>
          {tooltip ? (
            <InfoTooltip
              label={`Penjelasan ${label.toLowerCase()}`}
              content={tooltip}
              className="size-4"
              iconClassName="size-3"
            />
          ) : null}
        </div>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
          {icon}
        </span>
      </CardHeader>
      <CardContent className="min-w-0 space-y-2">
        {children}
        {note ? <CardDescription className="text-xs">{note}</CardDescription> : null}
      </CardContent>
    </Card>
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
  const directDatabaseMessage = (() => {
    switch (overview.config.directDatabaseDiagnostic) {
      case 'MISSING':
        return 'Koneksi database belum dikonfigurasi. Koneksi database langsung diperlukan untuk menjalankan backup database.';
      case 'POOLED_ENDPOINT':
        return 'Koneksi database tidak sesuai. Koneksi saat ini menggunakan connection pooling. Gunakan koneksi langsung tanpa pooling agar backup database dapat dijalankan.';
      case 'INVALID_URL':
        return 'Konfigurasi koneksi tidak valid. Periksa kembali konfigurasi koneksi database untuk backup.';
      case 'INVALID_TLS_CONFIG':
        return 'Konfigurasi keamanan koneksi tidak valid. Koneksi database harus menggunakan konfigurasi TLS yang sesuai.';
      case 'UNKNOWN':
        return 'Status koneksi belum dapat dipastikan. Sistem belum dapat memastikan konfigurasi koneksi database.';
      case 'CONFIG_VALID':
        return null;
    }
  })();
  const configWarnings = [
    !overview.config.backupStorageConfigured
      ? 'Bucket backup (BACKUP_R2_*) belum dikonfigurasi. Backup tidak dapat diunggah.'
      : null,
    overview.storage.status === 'DISCONNECTED' ? 'Bucket backup tidak dapat diakses saat diperiksa.' : null,
    !overview.config.encryptionConfigured ? 'Kunci enkripsi backup belum tersedia. Backup tidak dijalankan.' : null,
    directDatabaseMessage,
    !overview.worker.healthy
      ? 'Heartbeat worker belum tersedia atau sudah kedaluwarsa. Periksa proses worker untuk memastikan antrean diproses.'
      : null,
    !overview.scheduler.healthy
      ? 'Heartbeat scheduler belum tersedia atau sudah kedaluwarsa. Periksa pemicu cron.'
      : null,
  ].filter((item): item is string => Boolean(item));
  const databasePoint = overview.latestRecoverableByType.DATABASE;
  const databaseAgeHours = overview.readinessByType.DATABASE.ageHours;
  const databaseRpoStatus = databaseAgeHours === null
    ? { label: 'Belum terukur', tone: 'neutral' as const }
    : databaseAgeHours <= overview.rpoHours
      ? { label: 'Dalam target', tone: 'success' as const }
      : { label: 'Melewati target', tone: 'danger' as const };
  const recoveryScopes = ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const;

  return (
    <div className="space-y-4 sm:space-y-5">
      <section className="rounded-2xl border border-[var(--hafta-line)] bg-card p-4" aria-label="Titik pemulihan database">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
              <Database className="size-4" aria-hidden="true" /> Titik pemulihan database
            </h2>
            <p className="mt-1 break-words text-sm font-semibold text-[var(--hafta-ink)]">
              {databasePoint?.reference ?? 'Belum ada titik pemulihan yang dapat digunakan'}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {databasePoint?.recoveryPointAt
                ? `Dibentuk ${formatDateTime(databasePoint.recoveryPointAt)}`
                : 'Backup terverifikasi yang dapat digunakan belum tersedia.'}
            </p>
          </div>
          {databasePoint ? <IntegrityBadge status={databasePoint.verificationStatus} /> : <StatusBadge tone="neutral" icon="help">Belum tersedia</StatusBadge>}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--hafta-line)] pt-3 sm:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Usia titik</dt>
            <dd className="mt-0.5 text-sm font-bold tabular-nums text-[var(--hafta-ink)]">
              {databasePoint?.recoveryPointAt ? formatRelative(databasePoint.recoveryPointAt, overview.generatedAtMs) : 'Belum tersedia'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">RPO database</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm font-bold tabular-nums text-[var(--hafta-ink)]">
              {overview.rpoHours} jam <StatusBadge tone={databaseRpoStatus.tone} icon={databaseRpoStatus.tone === 'success' ? 'check' : databaseRpoStatus.tone === 'danger' ? 'alert' : 'help'}>{databaseRpoStatus.label}</StatusBadge>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Waktu titik</dt>
            <dd className="mt-0.5 text-xs font-semibold tabular-nums text-[var(--hafta-ink)]">
              {databasePoint?.recoveryPointAt ? formatDateTime(databasePoint.recoveryPointAt) : 'Belum tersedia'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Jadwal berikutnya</dt>
            <dd className="mt-0.5 text-xs font-semibold tabular-nums text-[var(--hafta-ink)]">
              {overview.nextScheduled?.nextRunAt ? formatDateTime(overview.nextScheduled.nextRunAt) : 'Tidak ada jadwal aktif'}
            </dd>
            {overview.nextScheduled ? <p className="text-[10px] text-muted-foreground">{overview.nextScheduled.name}</p> : null}
          </div>
        </dl>
      </section>

      {configWarnings.length > 0 ? (
        <section
          className="rounded-2xl border border-[var(--hafta-line)] bg-card p-4"
          aria-label="Peringatan konfigurasi"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-bold">Sebagian infrastruktur backup belum siap</p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-sm leading-relaxed text-stone-600">
                {configWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      ) : null}

      {overview.config.directDatabaseDiagnostic === 'CONFIG_VALID' ? (
        <p className="text-xs leading-relaxed text-stone-600" role="status">
          Konfigurasi koneksi database valid untuk format backup. Koneksi aktual dan kesiapan pg_dump belum dibuktikan oleh pemeriksaan ini.
        </p>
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
              <span className="text-xs text-stone-600">{overview.database.latencyMs} ms</span>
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
            <HealthBadge status={
              overview.storage.status === 'UNKNOWN' ? 'NOT_CHECKED' :
              overview.storage.status === 'DISCONNECTED' ? 'UNAVAILABLE' : overview.storage.status
            } />
            {overview.storage.latencyMs !== null ? (
              <span className="text-xs text-stone-600">{overview.storage.latencyMs} ms</span>
            ) : null}
          </div>
        </SummaryCard>

        <SummaryCard
          label="Backup Terakhir Berhasil"
          tooltip="Job backup terakhir berstatus COMPLETED. Integritas arsip ditampilkan terpisah dari kesiapan pemulihan."
          icon={<DatabaseBackup className="h-4 w-4" aria-hidden="true" />}
          note={
            overview.lastSuccessful
              ? `Durasi ${formatDuration(overview.lastSuccessful.durationMs)}`
              : 'Belum ada backup yang selesai.'
          }
        >
          {overview.lastSuccessful ? (
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => onViewJob(overview.lastSuccessful!.id)}
                className="max-w-full truncate text-left text-sm font-bold text-[var(--hafta-ink)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
              >
                {overview.lastSuccessful.reference}
              </button>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-stone-600">
                  {TYPE_LABEL[overview.lastSuccessful.type] ?? overview.lastSuccessful.type}
                </span>
                <IntegrityBadge status={overview.lastSuccessful.verificationStatus} />
              </div>
              <p className="text-[11px] text-stone-600">{formatDateTime(overview.lastSuccessful.completedAt)}</p>
            </div>
          ) : (
            <p className="text-sm font-semibold text-stone-600">Belum tersedia</p>
          )}
        </SummaryCard>

        <SummaryCard
          label="Jadwal Backup Berikutnya"
          tooltip="Waktu yang tercatat untuk jadwal aktif berikutnya. Eksekusi bergantung pada scheduler dan worker."
          icon={<CalendarClock className="h-4 w-4" aria-hidden="true" />}
          note={
            overview.nextScheduled
              ? overview.nextScheduled.name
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
                <span className="text-xs text-stone-600">
                  {TYPE_LABEL[overview.nextScheduled.type] ?? overview.nextScheduled.type}
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-semibold text-stone-600">Tidak ada jadwal aktif</p>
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
            overview.storage.objectCount === null
              ? 'Pengukuran belum tersedia.'
              : overview.storage.truncated
              ? 'Angka aktual dibatasi 5.000 objek pada pemeriksaan ini.'
              : `${formatNumber(overview.storage.objectCount)} objek backup.`
          }
        >
          <p className="text-lg font-bold text-[var(--hafta-ink)]">
            {overview.storage.totalBytes === null ? 'Belum tersedia' : (
              <>{overview.storage.truncated ? '≥ ' : ''}{formatBytes(overview.storage.totalBytes)}</>
            )}
          </p>
          <p className="text-[11px] text-stone-600">
            {overview.storage.checkedAt
              ? `Diperiksa ${formatDateTime(overview.storage.checkedAt)}`
              : 'Belum diperiksa'}
          </p>
        </SummaryCard>

        <SummaryCard
          label="Keberhasilan 30 hari"
          tooltip="Persentase job backup selesai dari seluruh job terminal dalam 30 hari terakhir. Tidak menunjukkan keberhasilan restore."
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
          note={`${formatNumber(overview.metrics.failedLast7Days)} job gagal dalam 7 hari terakhir.`}
        >
          <p className="text-lg font-bold text-[var(--hafta-ink)]">
            {overview.metrics.successRate === null ? 'Belum tersedia' : `${overview.metrics.successRate.toFixed(1)}%`}
          </p>
        </SummaryCard>
      </section>

      <section aria-label="Kesiapan pemulihan berdasarkan cakupan" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {recoveryScopes.map((type) => {
          const point = overview.latestRecoverableByType[type];
          const readiness = overview.readinessByType[type];
          const source = overview.recoverySourceByType[type];
          return (
            <article key={type} className="min-w-0 rounded-2xl border border-[var(--hafta-line)] bg-card p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {type === 'DATABASE' ? <Database className="size-4 shrink-0 text-stone-600" aria-hidden="true" /> : type === 'DOCUMENTS' ? <Cloud className="size-4 shrink-0 text-stone-600" aria-hidden="true" /> : <DatabaseBackup className="size-4 shrink-0 text-stone-600" aria-hidden="true" />}
                  <h3 className="truncate text-sm font-bold text-[var(--hafta-ink)]">{TYPE_LABEL[type]}</h3>
                </div>
                <ReadinessBadge status={readiness.status} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div className="min-w-0">
                  <dt className="text-[10px] text-muted-foreground">Titik terakhir</dt>
                  <dd className="mt-0.5 break-words font-semibold text-[var(--hafta-ink)]">{point?.reference ?? 'Belum tersedia'}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] text-muted-foreground">Usia titik</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-[var(--hafta-ink)]">
                    {point?.recoveryPointAt ? formatRelative(point.recoveryPointAt, overview.generatedAtMs) : 'Belum tersedia'}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] text-muted-foreground">Integritas arsip</dt>
                  <dd className="mt-0.5">{point ? <IntegrityBadge status={point.verificationStatus} /> : <StatusBadge tone="neutral" icon="help">Belum tersedia</StatusBadge>}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] text-muted-foreground">Titik pemulihan</dt>
                  <dd className="mt-0.5 font-medium tabular-nums text-[var(--hafta-ink)]">{formatDateTime(point?.recoveryPointAt)}</dd>
                </div>
              </dl>
              <p className="mt-2 border-t border-[var(--hafta-line)] pt-2 text-[11px] leading-relaxed text-muted-foreground">
                {source && source.code !== 'AVAILABLE'
                  ? RECOVERY_SOURCE_LABEL[source.code]
                  : readiness.reasons[0] ?? 'Belum ada temuan tambahan.'}
              </p>
            </article>
          );
        })}
      </section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-3xl border border-[var(--hafta-line)] bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Backup terbaru</h2>
              <p className="mt-0.5 text-xs text-stone-600">Backup terakhir yang selesai.</p>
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
            <ul className="mt-3 divide-y divide-[var(--hafta-line)]">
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
                    <p className="mt-0.5 text-[11px] text-stone-600">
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
            <div className="mt-4 flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--hafta-line)] bg-[var(--hafta-surface-soft)] p-5 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-card text-stone-600 ring-1 ring-border">
                <DatabaseBackup className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="mt-2 text-sm font-bold text-[var(--hafta-ink)]">Belum ada backup</p>
              <p className="mt-1 max-w-xs text-xs text-stone-600">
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
          <div className="rounded-3xl border border-[var(--hafta-line)] bg-card p-4">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-stone-600">
              <Timer className="h-3.5 w-3.5" aria-hidden="true" /> Kesehatan operasional
            </h3>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1 text-stone-600">
                  Heartbeat worker
                  <InfoTooltip label="Penjelasan heartbeat worker" content="Sinyal berkala dari proses yang mengambil dan menjalankan job backup." />
                </dt>
                <dd>
                  <HealthBadge status={overview.worker.healthy ? 'RUNNING' : overview.worker.lastHeartbeatAt ? 'HEARTBEAT_STALE' : 'HEARTBEAT_MISSING'} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-1 text-stone-600">
                  Heartbeat scheduler
                  <InfoTooltip label="Penjelasan heartbeat scheduler" content="Sinyal dari pemeriksaan jadwal yang selesai. Worker memiliki sinyal tersendiri." />
                </dt>
                <dd>
                  <HealthBadge status={overview.scheduler.healthy ? 'RUNNING' : overview.scheduler.lastHeartbeatAt ? 'HEARTBEAT_STALE' : 'HEARTBEAT_MISSING'} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-stone-600">Tingkat keberhasilan 30 hari</dt>
                <dd className="font-bold text-[var(--hafta-ink)]">
                  {overview.metrics.successRate === null
                    ? 'Tidak tersedia'
                    : `${overview.metrics.successRate.toFixed(1)}%`}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-stone-600">Durasi rata-rata</dt>
                <dd className="font-bold text-[var(--hafta-ink)]">
                  {formatDuration(overview.metrics.averageDurationMs)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-stone-600">Gagal 7 hari</dt>
                <dd className="font-bold text-[var(--hafta-ink)]">{formatNumber(overview.metrics.failedLast7Days)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] text-stone-600">
              Heartbeat: worker{' '}
              {overview.worker.lastHeartbeatAt ? formatDateTime(overview.worker.lastHeartbeatAt) : 'belum ada'};
              scheduler{' '}
              {overview.scheduler.lastHeartbeatAt ? formatDateTime(overview.scheduler.lastHeartbeatAt) : 'belum ada'}.
            </p>
          </div>

          <div className="rounded-3xl border border-[var(--hafta-line)] bg-card p-4 text-[11px] leading-relaxed text-stone-600">
            <p className="flex items-center gap-2 text-xs font-bold text-[var(--hafta-ink)]">
              <Info className="h-3.5 w-3.5" aria-hidden="true" /> Target pemulihan
              <InfoTooltip
                label="Penjelasan target pemulihan"
                content="RPO adalah batas kehilangan data yang ditoleransi; RTO adalah target waktu pemulihan layanan. Keduanya target, bukan hasil pengukuran."
              />
            </p>
            <p className="mt-2">
              RPO database {overview.rpoHours} jam · RTO {overview.rtoHours} jam.
            </p>
            <p className="mt-2">Zona waktu jadwal: {overview.timezone}.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
