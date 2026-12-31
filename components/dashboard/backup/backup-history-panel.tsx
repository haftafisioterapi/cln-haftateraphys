'use client';

import { useRef, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Download,
  Eye,
  Filter,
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
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DatePicker } from '@/components/ui/date-picker';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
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
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { validateBackupHistoryDates } from '@/lib/validators/backup';
import { PaginationBar } from '@/components/ui/pagination-bar';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { BackupTypeIcon, JobStatusBadge, IntegrityBadge, INTEGRITY_STATUS_LABEL, JOB_STATUS_LABEL, OPERATION_LABEL, TRIGGER_LABEL, TYPE_LABEL } from './backup-status-badge';
import { formatBytes, formatDateTime, formatDuration } from './backup-format';
import type { BackupHistoryView, BackupPermissions } from './types';
import {
  cancelBackupAction,
  deleteBackupAction,
  downloadBackupAction,
  retryBackupAction,
  verifyBackupAction,
} from '@/server/actions/backup';

function filterOptions(allLabel: string, labels: Record<string, string>) {
  return [{ value: '', label: allLabel }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))];
}

const STATUS_OPTIONS = filterOptions('Semua status', JOB_STATUS_LABEL);
const TYPE_OPTIONS = [
  { value: '', label: 'Semua tipe' },
  ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label, icon: <BackupTypeIcon type={value} /> })),
];
const TRIGGER_OPTIONS = filterOptions('Semua pemicu', TRIGGER_LABEL);
const INTEGRITY_OPTIONS = filterOptions('Semua integritas', INTEGRITY_STATUS_LABEL);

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

type HistoryJob = BackupHistoryView['items'][number];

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
  const [filterPending, startFilterTransition] = useTransition();
  const appliedSearch = searchParams.get('q') ?? '';
  const [previousSearch, setPreviousSearch] = useState(appliedSearch);
  const [search, setSearch] = useState(appliedSearch);
  if (previousSearch !== appliedSearch) {
    setPreviousSearch(appliedSearch);
    setSearch(appliedSearch);
  }
  const [cancelTarget, setCancelTarget] = useState<HistoryJob | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HistoryJob | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const retryInFlightRef = useRef(new Set<string>());

  const dates = validateBackupHistoryDates(searchParams.get('from') ?? '', searchParams.get('to') ?? '');
  const selects = [
    { name: 'type', label: 'Tipe backup', options: TYPE_OPTIONS },
    { name: 'status', label: 'Status backup', options: STATUS_OPTIONS },
    { name: 'integrity', label: 'Integritas', options: INTEGRITY_OPTIONS },
    { name: 'trigger', label: 'Pemicu', options: TRIGGER_OPTIONS },
    { name: 'sort', label: 'Urutkan', options: SORT_OPTIONS },
  ] as const;
  const advancedSelects = selects.filter(({ name }) => name === 'integrity' || name === 'trigger' || name === 'sort');
  const advancedCount = advancedSelects.reduce((count, { name }) => count + Number(Boolean(searchParams.get(name))), 0)
    + Number(Boolean(searchParams.get('from'))) + Number(Boolean(searchParams.get('to')));
  const activeFilters = [
    searchParams.get('type') ? `Tipe: ${TYPE_LABEL[searchParams.get('type') ?? ''] ?? searchParams.get('type')}` : null,
    searchParams.get('status') ? `Status: ${JOB_STATUS_LABEL[searchParams.get('status') ?? ''] ?? searchParams.get('status')}` : null,
    searchParams.get('integrity') ? `Integritas: ${INTEGRITY_STATUS_LABEL[searchParams.get('integrity') ?? ''] ?? searchParams.get('integrity')}` : null,
    searchParams.get('trigger') ? `Pemicu: ${TRIGGER_LABEL[searchParams.get('trigger') ?? ''] ?? searchParams.get('trigger')}` : null,
    searchParams.get('from') ? `Dari: ${searchParams.get('from')}` : null,
    searchParams.get('to') ? `Sampai: ${searchParams.get('to')}` : null,
    searchParams.get('sort') ? `Urutan: ${SORT_OPTIONS.find((option) => option.value === searchParams.get('sort'))?.label ?? searchParams.get('sort')}` : null,
    appliedSearch ? `Cari: ${appliedSearch}` : null,
  ].filter((value): value is string => Boolean(value));
  const pageParams = new URLSearchParams(searchParams.toString());
  pageParams.set('tab', 'history');
  pageParams.delete('page');
  pageParams.delete('perPage');
  const pageHref = `${pathname}?${pageParams.toString()}`;
  const hasFilters = [...pageParams.keys()].some((key) => key !== 'tab');
  const resetDisabled = filterPending || (!hasFilters && !search);

  function navigate(params: URLSearchParams) {
    if (params.toString() === searchParams.toString()) return;
    startFilterTransition(() => router.push(`${pathname}?${params.toString()}`, { scroll: false }));
  }

  function updateFilter(name: string, value: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', 'history');
    if (dates.invalid) {
      params.delete('from');
      params.delete('to');
    }
    if (value) params.set(name, value);
    else params.delete(name);
    params.delete('page');
    navigate(params);
  }

  function resetFilters() {
    setSearch('');
    const params = new URLSearchParams({ tab: 'history' });
    const pageSize = searchParams.get('perPage');
    if (pageSize) params.set('perPage', pageSize);
    navigate(params);
  }

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    if (!filterPending) updateFilter('q', search.trim());
  }

  function refresh() {
    startFilterTransition(() => router.refresh());
  }

  function handleVerify(job: HistoryJob) {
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

  function handleRetry(job: HistoryJob) {
    if (retryInFlightRef.current.has(job.id)) return;
    retryInFlightRef.current.add(job.id);
    setBusyAction(job.id);
    startTransition(async () => {
      try {
        const result = await retryBackupAction({ jobId: job.id, idempotencyKey: crypto.randomUUID() });
        if (!result.ok) {
          showToast('error', result.error);
          return;
        }
        if (result.data.alreadyQueued) {
          showToast('info', `Retry ${result.data.reference} sudah berada dalam antrean; tidak ada job baru dibuat.`);
        } else if (!result.data.created) {
          showToast('info', `Permintaan retry ${result.data.reference} sudah tercatat; tidak ada job baru dibuat.`);
        } else {
          showToast('success', `Backup ${result.data.reference} diantrekan ulang.`);
        }
        refresh();
      } catch {
        showToast('error', 'Retry tidak dapat dikonfirmasi. Muat ulang riwayat sebelum mencoba kembali.');
      } finally {
        retryInFlightRef.current.delete(job.id);
        setBusyAction((current) => current === job.id ? null : current);
      }
    });
  }

  function handleDownload(job: HistoryJob) {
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
      showToast('success', result.data.status === 'CANCELLED' ? 'Backup dibatalkan.' : 'Pembatalan diminta.');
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
      <form
        onSubmit={submitSearch}
        aria-label="Filter riwayat backup"
        className="grid min-w-0 gap-3 rounded-2xl border border-[var(--hafta-line)] bg-card p-3 sm:p-4"
      >
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(12rem,1fr)_minmax(9rem,0.65fr)_minmax(9rem,0.65fr)_auto]">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="backup-search">Cari backup</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="backup-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Referensi backup"
                className="pl-9"
                disabled={filterPending}
                maxLength={100}
              />
            </div>
          </div>
          {selects.filter(({ name }) => name === 'type' || name === 'status').map(({ name, label, options }) => (
            <div key={name} className="min-w-0 space-y-1.5">
              <Label htmlFor={`backup-filter-${name}`}>{label}</Label>
              <AppSelect
                id={`backup-filter-${name}`}
                value={searchParams.get(name) ?? ''}
                options={options}
                placeholder={options[0].label}
                onChange={(value) => updateFilter(name, value)}
                disabled={filterPending}
              />
            </div>
          ))}
          <div className="flex items-end gap-2">
            <Button type="submit" variant="outline" disabled={filterPending}>Cari</Button>
            <Popover>
              <PopoverTrigger render={<Button type="button" variant="outline" disabled={filterPending} aria-label="Filter lanjutan riwayat backup" />}>
                <Filter aria-hidden="true" /> Lanjutan{advancedCount > 0 ? ` (${advancedCount})` : ''}
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(34rem,calc(100vw-1.5rem))] space-y-3 p-3 sm:p-4">
                <div>
                  <p className="text-sm font-bold text-[var(--hafta-ink)]">Filter lanjutan</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Pilih integritas, pemicu, periode, atau urutan.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {advancedSelects.map(({ name, label, options }) => (
                    <div key={name} className="min-w-0 space-y-1.5">
                      <Label htmlFor={`backup-filter-${name}`}>{label}</Label>
                      <AppSelect
                        id={`backup-filter-${name}`}
                        value={searchParams.get(name) ?? ''}
                        options={options}
                        placeholder={options[0].label}
                        onChange={(value) => updateFilter(name, value)}
                        disabled={filterPending}
                      />
                    </div>
                  ))}
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="backup-from">Tanggal mulai</Label>
                    <DatePicker triggerId="backup-from" value={dates.from} maxDate={dates.to || undefined}
                      placeholder="Pilih tanggal" onChange={(value) => updateFilter('from', value)} disabled={filterPending} />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="backup-to">Tanggal akhir</Label>
                    <DatePicker triggerId="backup-to" value={dates.to} minDate={dates.from || undefined}
                      placeholder="Pilih tanggal" onChange={(value) => updateFilter('to', value)} disabled={filterPending} />
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>
        {dates.invalid ? (
          <p role="alert" className="text-sm text-[var(--hafta-red-700)]">
            Rentang tanggal tidak valid. Pilih kembali tanggal mulai dan akhir.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {activeFilters.length > 0 ? (
            <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-muted-foreground" aria-live="polite">
              Filter aktif: {activeFilters.join(' · ')}
            </p>
          ) : <span className="text-[11px] text-muted-foreground">Tidak ada filter lanjutan.</span>}
          <Button type="button" variant="ghost" onClick={resetFilters} disabled={resetDisabled}>
            Reset filter
          </Button>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm text-stone-600">
          {filterPending ? 'Memuat riwayat…' : `Menampilkan ${history.items.length} dari ${history.total} backup.`}
        </p>
        <Button type="button" variant="outline" onClick={refresh} disabled={filterPending}>
          <RefreshCw className={filterPending ? 'animate-spin' : undefined} aria-hidden="true" /> Muat ulang
        </Button>
      </div>

      <div aria-busy={filterPending}>
      {history.items.length === 0 ? (
        <div className="flex min-h-56 flex-col items-center justify-center rounded-3xl border border-dashed border-border bg-card p-5 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--hafta-surface-soft)] text-muted-foreground">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">
            {hasFilters ? 'Tidak ada backup yang sesuai' : 'Belum ada riwayat backup'}
          </p>
          <p className="mt-1 max-w-sm text-sm text-stone-600">
            {hasFilters ? 'Ubah atau reset filter untuk melihat hasil lain.' : 'Backup yang diantrekan akan muncul di sini.'}
          </p>
        </div>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border border-[var(--hafta-line)] bg-card md:block">
            <Table aria-label="Riwayat backup" className="min-w-[52rem]">
              <TableHeader className="bg-[var(--hafta-surface-soft)]">
                <TableRow className="border-[var(--hafta-line)] hover:bg-transparent">
                  {['Backup', 'Tipe', 'Dibuat', 'Recovery point', 'Ukuran / Durasi', 'Integritas', 'Status'].map((label) => (
                    <TableHead key={label} scope="col" className="px-3 font-semibold text-stone-700">{label}</TableHead>
                  ))}
                  <TableHead scope="col" className="px-2 text-right font-semibold text-stone-700">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.items.map((job) => (
                  <TableRow key={job.id} className="border-[var(--hafta-line)] hover:bg-[var(--hafta-surface-soft)]">
                    <TableCell className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => onViewJob(job.id)}
                        className="whitespace-nowrap font-mono text-xs font-semibold text-foreground underline-offset-4 hover:underline focus-visible:underline"
                      >
                        {job.reference}
                      </button>
                      <p className="mt-1 max-w-44 break-words text-xs text-stone-600">{job.requestedByName ?? 'Sistem'}</p>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-xs">
                      {TYPE_LABEL[job.type] ?? job.type}
                      <p className="mt-1 text-stone-600">
                        {TRIGGER_LABEL[job.trigger] ?? job.trigger}
                        {job.operation !== 'BACKUP' ? ` · ${OPERATION_LABEL[job.operation] ?? job.operation}` : ''}
                      </p>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-xs tabular-nums">{formatDateTime(job.createdAt)}</TableCell>
                    <TableCell className="px-3 py-3 text-xs tabular-nums">
                      <HistoryMetadata value={formatDateTime(job.recoveryPointAt)} />
                    </TableCell>
                    <TableCell className="px-3 py-3 text-xs tabular-nums">
                      <HistoryMetadata value={formatBytes(job.fileSizeBytes)} />
                      <div className="mt-1 text-stone-600"><HistoryMetadata value={formatDuration(job.durationMs)} /></div>
                    </TableCell>
                    <TableCell className="px-3 py-3"><IntegrityBadge status={job.verificationStatus} /></TableCell>
                    <TableCell className="px-3 py-3">
                      <JobStatusBadge status={job.status} />
                      {job.stage && ACTIVE_STATUSES.has(job.status) ? (
                        <p className="mt-1 max-w-32 text-xs leading-snug text-stone-600">{job.stage}</p>
                      ) : null}
                    </TableCell>
                    <TableCell className="px-2 text-right">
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
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="space-y-2 md:hidden">
            {history.items.map((job) => (
              <li key={job.id} className="rounded-2xl border border-[var(--hafta-line)] bg-card p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onViewJob(job.id)}
                    className="min-w-0 break-all text-left font-mono text-sm font-semibold text-foreground underline-offset-4 hover:underline focus-visible:underline"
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
                  <JobStatusBadge status={job.status} />
                  <IntegrityBadge status={job.verificationStatus} />
                  <span className="rounded-full border border-[var(--hafta-line)] px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                    {TYPE_LABEL[job.type] ?? job.type}
                  </span>
                </div>
                {job.stage && ACTIVE_STATUSES.has(job.status) ? (
                  <p className="mt-1 text-[10px] text-stone-600">{job.stage}</p>
                ) : null}
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <dt className="text-stone-600">Dibuat</dt>
                    <dd className="font-medium text-stone-600">{formatDateTime(job.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-600">Recovery point</dt>
                    <dd className="font-medium text-stone-600"><HistoryMetadata value={formatDateTime(job.recoveryPointAt)} /></dd>
                  </div>
                  <div>
                    <dt className="text-stone-600">Ukuran</dt>
                    <dd className="font-medium text-stone-600"><HistoryMetadata value={formatBytes(job.fileSizeBytes)} /></dd>
                  </div>
                  <div>
                    <dt className="text-stone-600">Durasi</dt>
                    <dd className="font-medium text-stone-600"><HistoryMetadata value={formatDuration(job.durationMs)} /></dd>
                  </div>
                  <div>
                    <dt className="text-stone-600">Trigger</dt>
                    <dd className="font-medium text-stone-600">{TRIGGER_LABEL[job.trigger] ?? job.trigger}</dd>
                  </div>
                  <div>
                    <dt className="text-stone-600">Oleh</dt>
                    <dd className="break-words font-medium text-foreground">{job.requestedByName ?? 'Sistem'}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          <PaginationBar
            page={history.page}
            pageCount={history.totalPages}
            hrefTemplate={`${pageHref}&perPage=${history.perPage}&page={page}`}
            pageSize={history.perPage}
            pageSizeOptions={[10, 20, 50, 100]}
            className="[--border:var(--hafta-line)]"
            pageSizeHrefTemplate={`${pageHref}&perPage={size}`}
          />
        </>
      )}
      </div>

      <ConfirmDialog
        isOpen={Boolean(cancelTarget)}
        title="Batalkan backup?"
        description={
          cancelTarget
            ? cancelTarget.status === 'QUEUED'
              ? `Backup ${cancelTarget.reference} akan dibatalkan dari antrean.`
              : `Worker akan menghentikan backup ${cancelTarget.reference} pada checkpoint berikutnya. Backup ini tidak dapat digunakan untuk pemulihan.`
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
            <label htmlFor="delete-confirmation" className="text-xs font-semibold text-muted-foreground">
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
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDelete}
              disabled={pending || deleteConfirmation !== deleteTarget?.reference}
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Hapus permanen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HistoryMetadata({ value }: { value: string }) {
  if (value !== 'Tidak tersedia') return value;
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">Tidak tersedia</span>
    </>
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
  job: HistoryJob;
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
  const canDownload = permissions.download && completed && verified && job.hasArchive;
  const canVerify = permissions.verify && completed && job.hasManifest;
  const canRetry = permissions.retry && job.operation === 'BACKUP' && ['FAILED', 'CANCELLED'].includes(job.status);
  const canCancelNow = permissions.cancel && job.canCancel;
  const canDelete = permissions.delete && !ACTIVE_STATUSES.has(job.status);

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon" />}
              aria-label={`Aksi untuk ${job.reference}`}
              disabled={busy}
            />
          }
        >
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <MoreHorizontal aria-hidden="true" />}
        </TooltipTrigger>
        <TooltipContent>Aksi backup</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onView}>
          <Eye className="h-4 w-4" /> Lihat detail
        </DropdownMenuItem>
        {canVerify ? (
          <DropdownMenuItem onClick={onVerify}>
            <ShieldCheck className="h-4 w-4" /> Verifikasi integritas
          </DropdownMenuItem>
        ) : null}
        {canDownload ? (
          <DropdownMenuItem onClick={onDownload}>
            <Download className="h-4 w-4" /> Unduh terenkripsi
          </DropdownMenuItem>
        ) : null}
        {canRetry ? (
          <DropdownMenuItem onClick={onRetry} disabled={busy} aria-busy={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-4 w-4" aria-hidden="true" />}
            {busy ? 'Mengantrekan retry…' : 'Ulangi backup'}
          </DropdownMenuItem>
        ) : null}
        {canCancelNow ? (
          <DropdownMenuItem onClick={onCancel} variant="destructive">
            <XCircle className="h-4 w-4" /> Batalkan
          </DropdownMenuItem>
        ) : null}
        {canDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onDelete} variant="destructive">
              <Trash2 className="h-4 w-4" /> Hapus backup
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
