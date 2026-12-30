'use client';

import { useEffect, useState } from 'react';
import { Copy, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { ScrollArea } from '@/components/ui/scroll-area';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { getBackupDetailAction } from '@/server/actions/backup';
import { BackupTypeIcon, IntegrityBadge, JobStatusBadge, OPERATION_LABEL, TRIGGER_LABEL, TYPE_LABEL } from './backup-status-badge';
import { formatBytes, formatDateTime, formatDateTimeWithSeconds, formatDuration, formatNumber } from './backup-format';

type DetailResult = Awaited<ReturnType<typeof getBackupDetailAction>>;
type DetailData = Extract<DetailResult, { ok: true }>['data'];
type State = { jobId: string; status: 'ready'; data: DetailData } | { jobId: string; status: 'error'; error: string };

export function BackupDetailsDialog({
  jobId,
  open,
  onOpenChange,
}: {
  jobId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const { showToast } = useToast();

  useEffect(() => {
    if (!open || !jobId) return;
    let cancelled = false;
    getBackupDetailAction(jobId)
      .then((result) => {
        if (cancelled) return;
        setState(
          result.ok ? { jobId, status: 'ready', data: result.data } : { jobId, status: 'error', error: result.error },
        );
      })
      .catch(() => {
        if (!cancelled) setState({ jobId, status: 'error', error: 'Detail tidak dapat dimuat.' });
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, open]);

  const current = state && state.jobId === jobId ? state : null;
  const loading = open && Boolean(jobId) && !current;
  const detail = current?.status === 'ready' ? current.data : null;
  const error = current?.status === 'error' ? current.error : null;
  const job = detail?.job;

  async function copyReference(reference: string) {
    try {
      await navigator.clipboard.writeText(reference);
      showToast('success', 'Referensi backup disalin.');
    } catch {
      showToast('error', 'Referensi belum dapat disalin.');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-3xl flex-col overflow-hidden rounded-3xl p-4 sm:p-5">
        <DialogHeader className="shrink-0 pr-8 text-left">
          <div className="flex items-center gap-2">
            <DialogTitle className="text-base font-bold text-[var(--hafta-ink)]">
              Detail Backup {job?.reference ?? ''}
            </DialogTitle>
            {job ? (
              <Button type="button" variant="ghost" size="icon" aria-label="Salin referensi backup"
                onClick={() => void copyReference(job.reference)}>
                <Copy className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
          <DialogDescription className="text-xs">Metadata, integritas, dan riwayat pekerjaan.</DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 max-h-[72dvh]" viewportClassName="pr-3"
          viewportProps={{ 'aria-label': 'Konten detail backup' }}>
        {loading ? (
          <div role="status" className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Memuat detail…
          </div>
        ) : error ? (
          <div role="alert" className="rounded-2xl border border-[var(--hafta-red-200)] bg-[var(--hafta-red-50)] p-4 text-xs text-[var(--hafta-red-800)]">
            {error}
          </div>
        ) : job && detail ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <JobStatusBadge status={job.status} />
              <IntegrityBadge status={job.verificationStatus} />
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--hafta-surface-soft)] px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                <BackupTypeIcon type={job.type} className="h-3.5 w-3.5" />
                {TYPE_LABEL[job.type] ?? job.type}
              </span>
              <span className="rounded-full bg-[var(--hafta-surface-soft)] px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {OPERATION_LABEL[job.operation] ?? job.operation}
              </span>
            </div>

            {job.errorMessage ? (
              <div className="rounded-2xl border border-[var(--hafta-red-200)] bg-[var(--hafta-red-50)] p-3 text-xs leading-relaxed text-red-800">
                <p className="font-bold">Ringkasan kegagalan</p>
                <p className="mt-1">{job.errorMessage}</p>
                {job.errorCode ? <p className="mt-1 font-mono text-[10px]">Kode: {job.errorCode}</p> : null}
              </div>
            ) : null}

            <section>
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Informasi backup</h3>
              <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                {[
                  ['Dibuat', formatDateTime(job.requestedAt)],
                  ['Recovery point', formatDateTime(job.recoveryPointAt)],
                  ['Selesai', formatDateTime(job.completedAt)],
                  ['Durasi', formatDuration(job.durationMs)],
                  ['Ukuran terenkripsi', formatBytes(job.fileSizeBytes)],
                  ['Dibuat oleh', job.requestedByName ?? 'Sistem'],
                  ['Pemicu', TRIGGER_LABEL[job.trigger] ?? job.trigger],
                  ['Lingkungan sumber', ({ development: 'Pengembangan', staging: 'Staging', production: 'Produksi' } as Record<string, string>)[job.sourceEnvironment ?? ''] ?? 'Belum diketahui'],
                  ['Versi format', job.formatVersion ?? 'Tidak tersedia'],
                  [
                    'Enkripsi',
                    `${job.encryptionAlgorithm ?? 'Tidak tersedia'} (${job.encryptionKeyId ?? 'key tidak tercatat'})`,
                  ],
                  ...(job.type === 'DOCUMENTS' ? [] : [
                    ['Kompresi', job.compression ?? 'Tidak tersedia'],
                    ['PostgreSQL', job.postgresVersion ?? 'Tidak tersedia'],
                    ['Klien pg_dump', typeof job.metadata?.pgDumpClient === 'string' ? job.metadata.pgDumpClient : 'Tidak tersedia'],
                    ['Migrasi aplikasi', job.migrationVersion ?? 'Tidak tersedia'],
                  ]),
                  ['Aplikasi', job.applicationVersion ?? 'Tidak tersedia'],
                  ['Commit', job.gitCommitSha ?? 'Tidak tersedia'],
                  ['Retry', `${job.retryCount}/${job.maxRetries}`],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0 border-b border-[var(--hafta-line)] py-2 last:border-0">
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 break-words font-medium text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-2xl bg-[var(--hafta-surface-soft)] p-3">
                <h3 className="text-xs font-bold text-[var(--hafta-ink)]">Cakupan database</h3>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {job.databaseTableCount === null ? 'Tidak tersedia' : `${formatNumber(job.databaseTableCount)} tabel`}{' '}
                  •{' '}
                  {job.databaseObjectCount === null
                    ? 'objek tidak tersedia'
                    : `${formatNumber(job.databaseObjectCount)} objek arsip`}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {job.type === 'DATABASE' || job.type === 'FULL_SYSTEM'
                    ? 'Schema, tabel, data, sequence, function, trigger, view, materialized view, constraint, index, policy, extension. Role/cluster settings tidak termasuk.'
                    : 'Database tidak termasuk pada backup dokumen.'}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">Consistency: {job.consistencyStatus}</p>
              </div>
              <div className="rounded-2xl bg-[var(--hafta-surface-soft)] p-3">
                <h3 className="text-xs font-bold text-[var(--hafta-ink)]">Cakupan dokumen</h3>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {job.documentObjectCount === null
                    ? 'Tidak termasuk'
                    : `${formatNumber(job.documentObjectCount)} objek • ${formatBytes(job.documentTotalBytes)}`}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {job.consistencyStatus === 'VERIFIED'
                    ? 'Referensi dokumen cocok.'
                    : 'Konsistensi referensial belum terverifikasi.'}
                </p>
              </div>
            </section>

            <section>
              <h3 className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Integritas & lokasi
                <InfoTooltip label="Penjelasan integritas backup" content="Verifikasi memeriksa checksum dan keaslian manifest. Uji pemulihan memeriksa apakah backup dapat diterapkan pada target terisolasi." />
              </h3>
              <dl className="mt-2 space-y-1.5 text-xs">
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">{job.type === 'DOCUMENTS' ? 'Checksum inventaris dokumen (SHA-256)' : 'Checksum arsip (SHA-256)'}</dt>
                  <dd className="break-all font-mono text-[10px] text-muted-foreground">
                    {job.checksumSha256 ?? 'Tidak tersedia'}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">Checksum manifest</dt>
                  <dd className="break-all font-mono text-[10px] text-muted-foreground">
                    {job.manifestChecksumSha256 ?? 'Tidak tersedia'}
                  </dd>
                </div>
                {job.type !== 'DOCUMENTS' ? (
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-muted-foreground">Objek arsip database</dt>
                    <dd className="break-all font-mono text-[10px] text-muted-foreground">{job.archiveObjectKey ?? 'Tidak tersedia'}</dd>
                  </div>
                ) : null}
                {detail.documentPrefix ? (
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="text-muted-foreground">Lokasi artefak dokumen</dt>
                    <dd className="break-all font-mono text-[10px] text-muted-foreground">{detail.documentPrefix}</dd>
                  </div>
                ) : null}
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">Objek manifest</dt>
                  <dd className="break-all font-mono text-[10px] text-muted-foreground">
                    {job.manifestObjectKey ?? 'Tidak tersedia'}
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-muted-foreground">Verifikasi terakhir</dt>
                  <dd className="text-muted-foreground">{formatDateTime(job.verificationCheckedAt)}</dd>
                </div>
              </dl>
            </section>

            <section>
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Lifecycle job</h3>
              {detail.events.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">Belum ada event.</p>
              ) : (
                <ol className="mt-2 space-y-2 border-l border-border pl-3">
                  {detail.events.map((event) => (
                    <li key={event.id} className="relative">
                      <span className="absolute -left-[17px] top-1.5 h-2 w-2 rounded-full bg-[var(--hafta-300)]" />
                      <p className="text-xs font-semibold text-foreground">
                        <JobStatusBadge status={event.status} historical /> {event.stage ? ` · ${event.stage}` : ''}
                      </p>
                      {event.message ? <p className="text-[11px] text-muted-foreground">{event.message}</p> : null}
                      <p className="text-[10px] text-muted-foreground">{formatDateTimeWithSeconds(event.createdAt)}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section>
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Riwayat verifikasi</h3>
              {detail.verifications.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">Belum ada verifikasi.</p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {detail.verifications.map((verification) => (
                    <li
                      key={verification.id}
                      className="rounded-xl border border-border bg-[var(--hafta-surface-soft)] p-2.5 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <IntegrityBadge status={verification.status} />
                        <span className="text-muted-foreground">{formatDateTime(verification.checkedAt)}</span>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-muted-foreground">{verification.method}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Recovery</h3>
              {detail.restores.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">Belum ada permintaan recovery untuk backup ini.</p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-[11px]">
                  {detail.restores.map((restore) => (
                    <li key={restore.id} className="rounded-xl border border-border p-2.5">
                      <p className="font-semibold text-foreground">
                        {restore.reference} • {restore.kind} • {restore.status}
                      </p>
                      <p className="text-muted-foreground">{formatDateTime(restore.requestedAt)}</p>
                      {restore.errorMessage ? (
                        <p className="text-[var(--hafta-red-700)]">{restore.errorMessage}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-[11px] text-muted-foreground">
                Eligibility:{' '}
                {job.operation === 'BACKUP' && job.status === 'COMPLETED' && job.verificationStatus === 'VERIFIED' && job.manifestObjectKey && !job.deletedAt
                  ? 'Dapat dipertimbangkan untuk test restore terisolasi.'
                  : 'Belum memenuhi syarat recovery (harus COMPLETED dan VERIFIED).'}
              </p>
            </section>
          </div>
        ) : null}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
