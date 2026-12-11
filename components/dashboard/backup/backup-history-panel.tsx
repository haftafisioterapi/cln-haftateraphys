'use client';

import { useMemo, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Download,
  Eye,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppSelect } from '@/components/ui/app-select';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/pagination-bar';
import { useToast } from '@/components/ui/toast';
import { JobStatusBadge, IntegrityBadge, TRIGGER_LABEL, TYPE_LABEL } from './backup-status-badge';
import { formatBytes, formatDateTime, formatDuration } from './backup-format';
import type { BackupHistoryView, BackupPermissions } from './types';
import type { BackupJobView } from '@/server/queries/backup';
import {
  cancelBackupAction,
  deleteBackupAction,
  downloadBackupAction,
  retryBackupAction,
  verifyBackupAction,
} from '@/server/actions/backup';

const STATUS_OPTIONS = [
  { value: '', label: 'Semua status' },
  { value: 'QUEUED', label: 'Antrean' },
  { value: 'PROCESSING', label: 'Diproses' },
  { value: 'DUMPING', label: 'Membuat dump' },
  { value: 'COMPRESSING', label: 'Kompresi' },
  { value: 'ENCRYPTING', label: 'Enkripsi' },
  { value: 'UPLOADING', label: 'Unggah' },
  { value: 'VERIFYING', label: 'Verifikasi' },
  { value: 'COMPLETED', label: 'Selesai' },
  { value: 'FAILED', label: 'Gagal' },
  { value: 'CANCEL_REQUESTED', label: 'Minta batal' },
  { value: 'CANCELLED', label: 'Dibatalkan' },
];

const TYPE_OPTIONS = [
  { value: '', label: 'Semua tipe' },
  { value: 'DATABASE', label: 'Database' },
  { value: 'DOCUMENTS', label: 'Dokumen' },
  { value: 'FULL_SYSTEM', label: 'Full system' },
];

const TRIGGER_OPTIONS = [
  { value: '', label: 'Semua trigger' },
  { value: 'MANUAL', label: 'Manual' },
  { value: 'SCHEDULED', label: 'Terjadwal' },
  { value: 'SYSTEM', label: 'Sistem' },
  { value: 'RECOVERY_SAFETY', label: 'Safety backup' },
];

const INTEGRITY_OPTIONS = [
  { value: '', label: 'Semua integritas' },
  { value: 'VERIFIED', label: 'Terverifikasi' },
  { value: 'PENDING', label: 'Belum diverifikasi' },
  { value: 'VERIFYING', label: 'Memverifikasi' },
  { value: 'FAILED', label: 'Verifikasi gagal' },
  { value: 'UNKNOWN', label: 'Tidak diketahui' },
];

const SORT_OPTIONS = [
  { value: '', label: 'Terbaru' },
  { value: 'oldest', label: 'Terlama' },
  { value: 'largest', label: 'Ukuran terbesar' },
  { value: 'smallest', label: 'Ukuran terkecil' },
];

const ACTIVE_STATUSES = new Set([
  'QUEUED',
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'CANCEL_REQUESTED',
]);

function canCancel(status: string) {
  return ACTIVE_STATUSES.has(status) && status !== 'CANCEL_REQUESTED';
}

export function BackupHistoryPanel({
  history,
  permissions,
  onViewJob,
}: {
  history: BackupHistoryView;
  permissions: BackupPermissions;
  onViewJob: (jobId: string) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [search, setSearch] = useState(searchParams.get('q') ?? '');
  const [cancelTarget, setCancelTarget] = useState<BackupJobView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupJobView | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const filters = {
    type: searchParams.get('type') ?? '',
    status: searchParams.get('status') ?? '',
    trigger: searchParams.get('trigger') ?? '',
    integrity: searchParams.get('integrity') ?? '',
    from: searchParams.get('from') ?? '',
    to: searchParams.get('to') ?? '',
    sort: searchParams.get('sort') ?? '',
  };

  const hrefTemplate = useMemo(() => {
    const params = new URLSearchParams();
    params.set('tab', 'history');
    if (search) params.set('q', search);
    if (filters.type) params.set('type', filters.type);
    if (filters.status) params.set('status', filters.status);
    if (filters.trigger) params.set('trigger', filters.trigger);
    if (filters.integrity) params.set('integrity', filters.integrity);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.sort) params.set('sort', filters.sort);
    params.set('perPage', String(history.perPage));
    return `${pathname}?${params.toString()}&page={page}`;
  }, [
    filters.from,
    filters.integrity,
    filters.sort,
    filters.status,
    filters.to,
    filters.trigger,
    filters.type,
    history.perPage,
    pathname,
    search,
  ]);

  function updateFilter(name: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', 'history');
    if (value) params.set(name, value);
    else params.delete(name);
    params.delete('page');
    const q = search.trim();
    if (q) params.set('q', q);
    else params.delete('q');
    router.push(`${pathname}?${params.toString()}`);
  }

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    updateFilter('q', search.trim());
  }

  function refresh() {
    router.refresh();
  }

  function handleVerify(job: BackupJobView) {
    setBusyAction(job.id);
    startTransition(async () => {
      const result = await verifyBackupAction({ jobId: job.id, idempotencyKey: crypto.randomUUID() });
      setBusyAction(null);
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', 'Verifikasi ulang diantrekan.');
      refresh();
    });
  }

  function handleRetry(job: BackupJobView) {
    setBusyAction(job.id);
    startTransition(async () => {
      const result = await retryBackupAction({ jobId: job.id, idempotencyKey: crypto.randomUUID() });
      setBusyAction(null);
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', `Backup ${result.data.reference} diantrekan ulang.`);
      refresh();
    });
  }

  function handleDownload(job: BackupJobView) {
    setBusyAction(job.id);
    startTransition(async () => {
      const result = await downloadBackupAction({ jobId: job.id });
      setBusyAction(null);
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      window.open(result.data.url, '_blank', 'noopener,noreferrer');
      showToast('success', `Tautan unduhan berlaku ${result.data.expiresSeconds} detik.`);
    });
  }

  function handleCancel() {
    if (!cancelTarget) return;
    startTransition(async () => {
      const result = await cancelBackupAction({ jobId: cancelTarget.id });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', 'Permintaan pembatalan dikirim.');
      setCancelTarget(null);
      refresh();
    });
  }

  function handleDelete() {
    if (!deleteTarget) return;
    startTransition(async () => {
      const result = await deleteBackupAction({
        jobId: deleteTarget.id,
        confirmation: deleteConfirmation,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', 'Backup dan artefaknya dihapus.');
      setDeleteTarget(null);
      setDeleteConfirmation('');
      refresh();
    });
  }

  return (
    <div className="space-y-4">
      <form onSubmit={submitSearch} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-12">
        <div className="relative sm:col-span-2 lg:col-span-4">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari referensi backup…"
            aria-label="Cari referensi backup"
            className="h-11 w-full rounded-xl pl-9 text-sm"
          />
        </div>
        <div className="lg:col-span-2">
          <AppSelect
            value={filters.type}
            onChange={(value) => updateFilter('type', value)}
            options={TYPE_OPTIONS}
            placeholder="Tipe"
            aria-label="Filter tipe backup"
            triggerClassName="h-11 rounded-xl"
          />
        </div>
        <div className="lg:col-span-2">
          <AppSelect
            value={filters.status}
            onChange={(value) => updateFilter('status', value)}
            options={STATUS_OPTIONS}
            placeholder="Status"
            aria-label="Filter status backup"
            triggerClassName="h-11 rounded-xl"
          />
        </div>
        <div className="lg:col-span-2">
          <AppSelect
            value={filters.integrity}
            onChange={(value) => updateFilter('integrity', value)}
            options={INTEGRITY_OPTIONS}
            placeholder="Integritas"
            aria-label="Filter integritas"
            triggerClassName="h-11 rounded-xl"
          />
        </div>
        <div className="lg:col-span-2">
          <AppSelect
            value={filters.trigger}
            onChange={(value) => updateFilter('trigger', value)}
            options={TRIGGER_OPTIONS}
            placeholder="Trigger"
            aria-label="Filter trigger"
            triggerClassName="h-11 rounded-xl"
          />
        </div>
        <div className="lg:col-span-3">
          <Input
            type="date"
            value={filters.from}
            onChange={(event) => updateFilter('from', event.target.value)}
            aria-label="Dari tanggal"
            className="h-11 w-full rounded-xl text-xs"
          />
        </div>
        <div className="lg:col-span-3">
          <Input
            type="date"
            value={filters.to}
            onChange={(event) => updateFilter('to', event.target.value)}
            aria-label="Sampai tanggal"
            className="h-11 w-full rounded-xl text-xs"
          />
        </div>
        <div className="lg:col-span-2">
          <AppSelect
            value={filters.sort}
            onChange={(value) => updateFilter('sort', value)}
            options={SORT_OPTIONS}
            placeholder="Urutkan"
            aria-label="Urutkan riwayat"
            triggerClassName="h-11 rounded-xl"
          />
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-500">
          Menampilkan <span className="font-bold text-[var(--hafta-ink)]">{history.items.length}</span> dari{' '}
          <span className="font-bold text-[var(--hafta-ink)]">{history.total}</span> backup.
        </p>
        <button
          type="button"
          onClick={refresh}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 text-[11px] font-bold text-stone-700 hover:bg-stone-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Muat ulang
        </button>
      </div>

      {history.items.length === 0 ? (
        <div className="flex min-h-56 flex-col items-center justify-center rounded-3xl border border-dashed border-stone-200 bg-white p-5 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-bold text-[var(--hafta-ink)]">Belum ada backup sesuai filter</p>
          <p className="mt-1 max-w-sm text-xs text-stone-500">
            Buat backup baru atau ubah filter. Backup yang dihapus sesuai retensi tidak ditampilkan.
          </p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-3xl border border-stone-200 bg-white md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50/80 text-[11px] uppercase tracking-wide text-stone-500">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Backup ID</th>
                    <th className="px-3 py-2.5 font-semibold">Tipe</th>
                    <th className="px-3 py-2.5 font-semibold">Dibuat</th>
                    <th className="px-3 py-2.5 font-semibold">Recovery point</th>
                    <th className="px-3 py-2.5 font-semibold">Trigger</th>
                    <th className="px-3 py-2.5 font-semibold">Oleh</th>
                    <th className="px-3 py-2.5 font-semibold">Ukuran</th>
                    <th className="px-3 py-2.5 font-semibold">Durasi</th>
                    <th className="px-3 py-2.5 font-semibold">Integritas</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {history.items.map((job) => (
                    <tr key={job.id} className="align-top hover:bg-stone-50/70">
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => onViewJob(job.id)}
                          className="font-mono text-[11px] font-bold text-[var(--hafta-ink)] underline-offset-4 hover:underline"
                        >
                          {job.reference}
                        </button>
                        <p className="mt-0.5 text-[10px] text-stone-400">{job.operation}</p>
                      </td>
                      <td className="px-3 py-3">{TYPE_LABEL[job.type] ?? job.type}</td>
                      <td className="px-3 py-3 text-stone-600">{formatDateTime(job.createdAt)}</td>
                      <td className="px-3 py-3 text-stone-600">{formatDateTime(job.recoveryPointAt)}</td>
                      <td className="px-3 py-3 text-stone-600">{TRIGGER_LABEL[job.trigger] ?? job.trigger}</td>
                      <td className="px-3 py-3 text-stone-600">{job.requestedByName ?? 'Sistem'}</td>
                      <td className="px-3 py-3 text-stone-600">{formatBytes(job.fileSizeBytes)}</td>
                      <td className="px-3 py-3 text-stone-600">{formatDuration(job.durationMs)}</td>
                      <td className="px-3 py-3">
                        <IntegrityBadge status={job.verificationStatus} />
                      </td>
                      <td className="px-3 py-3">
                        <JobStatusBadge status={job.status} />
                        {job.stage && ACTIVE_STATUSES.has(job.status) ? (
                          <p className="mt-1 max-w-32 text-[10px] leading-snug text-stone-500">{job.stage}</p>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <JobActions
                          job={job}
                          permissions={permissions}
                          busy={busyAction === job.id}
                          onView={() => onViewJob(job.id)}
                          onVerify={() => handleVerify(job)}
                          onDownload={() => handleDownload(job)}
                          onRetry={() => handleRetry(job)}
                          onCancel={() => setCancelTarget(job)}
                          onDelete={() => {
                            setDeleteTarget(job);
                            setDeleteConfirmation('');
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <ul className="space-y-2 md:hidden">
            {history.items.map((job) => (
              <li key={job.id} className="rounded-3xl border border-stone-200 bg-white p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onViewJob(job.id)}
                    className="min-w-0 truncate font-mono text-[11px] font-bold text-[var(--hafta-ink)] underline-offset-4 hover:underline"
                  >
                    {job.reference}
                  </button>
                  <JobActions
                    job={job}
                    permissions={permissions}
                    busy={busyAction === job.id}
                    onView={() => onViewJob(job.id)}
                    onVerify={() => handleVerify(job)}
                    onDownload={() => handleDownload(job)}
                    onRetry={() => handleRetry(job)}
                    onCancel={() => setCancelTarget(job)}
                    onDelete={() => {
                      setDeleteTarget(job);
                      setDeleteConfirmation('');
                    }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <IntegrityBadge status={job.verificationStatus} />
                  <JobStatusBadge status={job.status} />
                  <span className="rounded-full border border-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                    {TYPE_LABEL[job.type] ?? job.type}
                  </span>
                </div>
                {job.stage && ACTIVE_STATUSES.has(job.status) ? (
                  <p className="mt-1 text-[10px] text-stone-500">{job.stage}</p>
                ) : null}
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                  <div>
                    <dt className="text-stone-500">Dibuat</dt>
                    <dd className="font-medium text-stone-700">{formatDateTime(job.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-500">Recovery point</dt>
                    <dd className="font-medium text-stone-700">{formatDateTime(job.recoveryPointAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-500">Ukuran</dt>
                    <dd className="font-medium text-stone-700">{formatBytes(job.fileSizeBytes)}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-500">Durasi</dt>
                    <dd className="font-medium text-stone-700">{formatDuration(job.durationMs)}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-500">Trigger</dt>
                    <dd className="font-medium text-stone-700">{TRIGGER_LABEL[job.trigger] ?? job.trigger}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-500">Oleh</dt>
                    <dd className="truncate font-medium text-stone-700">{job.requestedByName ?? 'Sistem'}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <PaginationBar
            page={history.page}
            pageCount={history.totalPages}
            hrefTemplate={hrefTemplate}
            pageSize={history.perPage}
            pageSizeOptions={[10, 20, 50, 100]}
            pageSizeHrefTemplate={`${pathname}?tab=history&perPage={size}`}
          />
        </>
      )}

      <ConfirmDialog
        isOpen={Boolean(cancelTarget)}
        title="Batalkan backup?"
        description={
          cancelTarget
            ? `Job ${cancelTarget.reference} akan berhenti pada checkpoint berikutnya. Artefak parsial dibersihkan dan tidak dapat dipakai untuk recovery.`
            : ''
        }
        confirmLabel="Ya, batalkan"
        cancelLabel="Tutup"
        variant="destructive"
        pending={pending}
        onConfirm={handleCancel}
        onCancel={() => setCancelTarget(null)}
      />

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => (!open ? setDeleteTarget(null) : null)}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-red-800">Hapus backup?</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Objek terenkripsi dan manifest akan dihapus permanen. Ini tidak menghapus data pasien atau rekam medis
              asli. Backup terverifikasi terakhir untuk tipe yang sama tidak dapat dihapus.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="delete-confirmation" className="text-xs font-semibold text-stone-700">
              Ketik <span className="font-mono font-bold">{deleteTarget?.reference}</span>
            </label>
            <Input
              id="delete-confirmation"
              value={deleteConfirmation}
              onChange={(event) => setDeleteConfirmation(event.target.value)}
              autoComplete="off"
              className="h-11 rounded-xl font-mono text-xs"
            />
          </div>
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="inline-flex h-10 items-center justify-center rounded-full border border-stone-300 bg-white px-4 text-xs font-bold text-stone-700"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={pending || deleteConfirmation !== deleteTarget?.reference}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-red-700 px-5 text-xs font-bold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Hapus permanen
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function JobActions({
  job,
  permissions,
  busy,
  onView,
  onVerify,
  onDownload,
  onRetry,
  onCancel,
  onDelete,
}: {
  job: BackupJobView;
  permissions: BackupPermissions;
  busy: boolean;
  onView: () => void;
  onVerify: () => void;
  onDownload: () => void;
  onRetry: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const completed = job.status === 'COMPLETED';
  const verified = job.verificationStatus === 'VERIFIED';
  const canDownload = permissions.download && completed && verified && Boolean(job.archiveObjectKey);
  const canVerify = permissions.verify && completed && !job.deletedAt;
  const canRetry = permissions.retry && ['FAILED', 'CANCELLED'].includes(job.status);
  const canCancelNow = permissions.cancel && canCancel(job.status);
  const canDelete = permissions.delete && !ACTIVE_STATUSES.has(job.status);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Aksi untuk ${job.reference}`}
        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={onView} className="gap-2 text-xs">
          <Eye className="h-4 w-4" /> Lihat detail
        </DropdownMenuItem>
        {canVerify ? (
          <DropdownMenuItem onClick={onVerify} className="gap-2 text-xs">
            <ShieldCheck className="h-4 w-4" /> Verifikasi integritas
          </DropdownMenuItem>
        ) : null}
        {canDownload ? (
          <DropdownMenuItem onClick={onDownload} className="gap-2 text-xs">
            <Download className="h-4 w-4" /> Unduh terenkripsi
          </DropdownMenuItem>
        ) : null}
        {canRetry ? (
          <DropdownMenuItem onClick={onRetry} className="gap-2 text-xs">
            <RotateCcw className="h-4 w-4" /> Ulangi backup
          </DropdownMenuItem>
        ) : null}
        {canCancelNow ? (
          <DropdownMenuItem onClick={onCancel} className="gap-2 text-xs text-amber-800">
            <XCircle className="h-4 w-4" /> Batalkan
          </DropdownMenuItem>
        ) : null}
        {canDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDelete} className="gap-2 text-xs text-red-700">
              <Trash2 className="h-4 w-4" /> Hapus backup
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
