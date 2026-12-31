'use client';

import { useMemo, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock3, DatabaseZap, History, Info, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AppSelect, type AppSelectGroup, type AppSelectOption } from '@/components/ui/app-select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { decideRestoreAction, requestRestoreAction, revokeRestoreApprovalAction } from '@/server/actions/backup';
import type { TestRestoreAvailability } from '@/lib/backup/config';
import { RECOVERY_SOURCE_LABEL, TEST_RESTORE_TARGET_LABEL } from '@/lib/backup/readiness';
import type { BackupJobView, BackupOverview, BackupRestoreView, getBackupRestoreHistory } from '@/server/queries/backup';
import { formatDateTime, formatDuration, formatNumber, formatBytes, formatRelative } from './backup-format';
import { BackupTypeIcon, IntegrityBadge, INTEGRITY_STATUS_LABEL, ReadinessBadge, StatusBadge, TRIGGER_LABEL, TYPE_LABEL, type StatusTone } from './backup-status-badge';
import type { BackupPermissions } from './types';
import { Button } from '@/components/ui/button';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { OtpInput } from '@/components/ui/otp-input';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { PaginationBar } from '@/components/ui/pagination-bar';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmergencyRecoveryControl } from './emergency-recovery-control';
import { RecoveryQuarantineOperator } from './recovery-quarantine-operator';

const RESTORE_STATUS: Record<string, { label: string; tone: StatusTone }> = {
  REQUESTED: { label: 'Diajukan', tone: 'warning' },
  APPROVED: { label: 'Disetujui', tone: 'info' },
  REJECTED: { label: 'Ditolak', tone: 'neutral' },
  RUNNING: { label: 'Berjalan', tone: 'info' },
  COMPLETED: { label: 'Selesai', tone: 'success' },
  FAILED: { label: 'Gagal', tone: 'danger' },
  CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
  REVOKED: { label: 'Persetujuan dicabut', tone: 'neutral' },
};

function RestoreStatusBadge({ status }: { status: string }) {
  const config = RESTORE_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <StatusBadge tone={config.tone}>{config.label}</StatusBadge>;
}

const BACKUP_GROUP_ORDER = ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const;

function createBackupGroups(jobs: BackupJobView[]): AppSelectGroup[] {
  return BACKUP_GROUP_ORDER.map((type) => {
    const options: AppSelectOption[] = [...jobs.filter((job) => job.type === type)]
      .sort((a, b) => new Date(b.recoveryPointAt ?? b.requestedAt).getTime() - new Date(a.recoveryPointAt ?? a.requestedAt).getTime())
      .map((job) => ({
        value: job.id,
        label: job.reference,
        selectedLabel: job.reference,
        description: `Titik pemulihan ${formatDateTime(job.recoveryPointAt)} · ${TRIGGER_LABEL[job.trigger] ?? job.trigger}`,
        metadata: `${formatBytes(job.fileSizeBytes)} · Integritas ${INTEGRITY_STATUS_LABEL[job.verificationStatus] ?? job.verificationStatus}`,
        icon: <BackupTypeIcon type={job.type} />,
      }));
    return { label: TYPE_LABEL[type] ?? type, icon: <BackupTypeIcon type={type} />, options };
  }).filter((group) => group.options.length > 0);
}

function snapshotConsistencyLabel(job: BackupJobView) {
  if (job.type === 'DOCUMENTS') return 'tidak berlaku untuk backup dokumen';
  return job.consistencyStatus === 'VERIFIED'
    ? 'konsistensi terverifikasi'
    : `belum dibuktikan (${job.consistencyStatus})`;
}

function SelectedBackupSummary({ job }: { job: BackupJobView }) {
  return (
    <section aria-label={`Ringkasan backup ${job.reference}`} className="rounded-2xl border border-border bg-[var(--hafta-surface-soft)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-xs font-bold text-[var(--hafta-ink)]"><BackupTypeIcon type={job.type} /><span className="break-all">{job.reference}</span></p>
        <IntegrityBadge status={job.verificationStatus} />
      </div>
      <dl className="mt-2 grid gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground sm:grid-cols-2">
        <div><dt className="inline font-semibold text-foreground">Cakupan: </dt><dd className="inline">{TYPE_LABEL[job.type] ?? job.type}</dd></div>
        <div><dt className="inline font-semibold text-foreground">Pemicu: </dt><dd className="inline">{TRIGGER_LABEL[job.trigger] ?? job.trigger}</dd></div>
        <div><dt className="inline font-semibold text-foreground">Titik pemulihan: </dt><dd className="inline">{formatDateTime(job.recoveryPointAt)}</dd></div>
        <div><dt className="inline font-semibold text-foreground">Ukuran arsip: </dt><dd className="inline">{formatBytes(job.fileSizeBytes)}</dd></div>
        <div><dt className="inline font-semibold text-foreground">Snapshot: </dt><dd className="inline">{snapshotConsistencyLabel(job)}</dd></div>
        {job.databaseTableCount !== null ? <div><dt className="inline font-semibold text-foreground">Tabel database: </dt><dd className="inline">{formatNumber(job.databaseTableCount)}</dd></div> : null}
        {job.documentObjectCount !== null ? <div><dt className="inline font-semibold text-foreground">Dokumen: </dt><dd className="inline">{formatNumber(job.documentObjectCount)} objek · {formatBytes(job.documentTotalBytes)}</dd></div> : null}
      </dl>
    </section>
  );
}

export function BackupRecoveryPanel({
  overview,
  restores,
  recoveryHistory,
  verifiedBackups,
  permissions,
  productionRecoveryAvailable,
  testRestoreAvailability,
  currentUserId,
  emergencyControl,
  recoveryQuarantine,
}: {
  overview: BackupOverview;
  restores: BackupRestoreView[];
  recoveryHistory: Awaited<ReturnType<typeof getBackupRestoreHistory>>;
  verifiedBackups: BackupJobView[];
  permissions: BackupPermissions;
  productionRecoveryAvailable: boolean;
  testRestoreAvailability: TestRestoreAvailability;
  currentUserId: string;
  emergencyControl: {
    enabled: boolean; frozen: boolean; stateUnavailable: boolean; overrideActive: boolean;
    generation: number | null; freezeRequestId: string | null; freezeIncident: string | null; activeSuperAdmins: number; canonicalTarget: string | null;
    ownerAuthorizationConfigured: boolean;
    safetyBackups: { restoreId: string; reference: string; status: string; verificationStatus: string }[];
  };
  recoveryQuarantine: import('./types').BackupRecoveryConsoleProps['recoveryQuarantine'];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [testBackupId, setTestBackupId] = useState('');
  const [testReason, setTestReason] = useState('');
  const [confirmTestRestore, setConfirmTestRestore] = useState(false);
  const [productionBackupId, setProductionBackupId] = useState('');
  const [productionReason, setProductionReason] = useState('');
  const validProductionTarget = Boolean(emergencyControl.canonicalTarget && /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/.test(emergencyControl.canonicalTarget));
  const [decision, setDecision] = useState<{ restore: BackupRestoreView; kind: 'APPROVE' | 'REJECT' | 'CANCEL' } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [revocation, setRevocation] = useState<BackupRestoreView | null>(null);
  const [revocationReason, setRevocationReason] = useState('');
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthCode, setReauthCode] = useState('');
  const [recoverySearch, setRecoverySearch] = useState(recoveryHistory.search);
  const [previousRecoverySearch, setPreviousRecoverySearch] = useState(recoveryHistory.search);
  if (previousRecoverySearch !== recoveryHistory.search) {
    setPreviousRecoverySearch(recoveryHistory.search);
    setRecoverySearch(recoveryHistory.search);
  }
  const recoveryPage = recoveryHistory.page;
  const [selectedRecoveryId, setSelectedRecoveryId] = useState<string | null>(null);
  const [recoveryDetailTab, setRecoveryDetailTab] = useState('summary');
  const testRestoreConfigured = Object.values(testRestoreAvailability).some((status) => status === 'READY');
  const testRestoreEnabled = !emergencyControl.frozen && testRestoreConfigured;
  const storageAvailable = overview.storage.status === 'CONNECTED' || overview.storage.status === 'DEGRADED';
  const eligibleTestBackups = useMemo(() => verifiedBackups.filter((job) =>
    storageAvailable && testRestoreAvailability[job.type] === 'READY' && job.testRestoreSourceCode === 'AVAILABLE'),
  [verifiedBackups, testRestoreAvailability, storageAvailable]);
  const testBackupGroups = useMemo(() => createBackupGroups(eligibleTestBackups), [eligibleTestBackups]);
  const productionBackupGroups = useMemo(() => createBackupGroups(verifiedBackups), [verifiedBackups]);
  const testOptions = testBackupGroups.flatMap((group) => group.options);
  const productionOptions = productionBackupGroups.flatMap((group) => group.options);
  const selectedTestBackup = eligibleTestBackups.find((job) => job.id === testBackupId);
  const selectedProductionBackup = verifiedBackups.find((job) => job.id === productionBackupId);

  function submitTestRestore() {
    if (!testOptions.some((option) => option.value === testBackupId)) return;
    startTransition(async () => {
      const result = await requestRestoreAction({
        backupJobId: testBackupId,
        kind: 'TEST',
        reason: testReason,
        idempotencyKey: crypto.randomUUID(),
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', `Test restore ${result.data.reference} diantrekan ke worker terisolasi.`);
      setConfirmTestRestore(false);
      setTestReason('');
      router.refresh();
    });
  }

  function submitProductionRequest() {
    startTransition(async () => {
      const result = await requestRestoreAction({
        backupJobId: productionBackupId,
        kind: 'PRODUCTION',
        reason: productionReason,
        idempotencyKey: crypto.randomUUID(),
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast(
        'success',
        `Permintaan ${result.data.reference} dicatat. Production recovery tidak akan dieksekusi otomatis.`,
      );
      setProductionReason('');
      router.refresh();
    });
  }

  function submitDecision() {
    if (!decision) return;
    startTransition(async () => {
      const result = await decideRestoreAction({
        restoreId: decision.restore.id,
        decision: decision.kind,
        reason: decisionReason,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', decision.kind === 'APPROVE' ? 'Pemulihan disetujui.' : decision.kind === 'CANCEL' ? 'Permintaan pemulihan ditarik.' : 'Permintaan pemulihan ditolak.');
      setDecision(null);
      setDecisionReason('');
      router.refresh();
    });
  }

  function submitRevocation() {
    if (!revocation) return;
    const submittedCode = reauthCode;
    setReauthCode('');
    startTransition(async () => {
      const result = await revokeRestoreApprovalAction({
        restoreId: revocation.id,
        reason: revocationReason,
        password: reauthPassword,
        code: submittedCode,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', 'Persetujuan dicabut. Tidak ada pemulihan yang dimulai.');
      setRevocation(null);
      setRevocationReason('');
      setReauthPassword('');
      setReauthCode('');
      router.refresh();
    });
  }

  const testRestores = restores.filter((restore) => restore.kind === 'TEST');
  const productionRestores = restores.filter((restore) => restore.kind === 'PRODUCTION');
  const pendingApprovals = productionRestores.filter(
    (restore) => restore.status === 'REQUESTED' && restore.requestedByName !== null,
  );
  const filteredRestores = recoveryHistory.items;
  const recoveryPageCount = recoveryHistory.pageCount;
  const pagedRestores = recoveryHistory.items;
  const selectedRecovery = restores.find((restore) => restore.id === selectedRecoveryId) ?? null;
  const selectedRecoverySource = selectedRecovery
    ? verifiedBackups.find((backup) => backup.id === selectedRecovery.backupJobId) ?? null
    : null;

  function updateRecoveryFilters(updates: Record<string, string>) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', 'recovery');
    for (const [key, value] of Object.entries(updates)) value ? params.set(key, value) : params.delete(key);
    params.delete('rpage');
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  function changeRecoveryPage(page: number) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', 'recovery');
    params.set('rpage', String(page));
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <Tabs defaultValue="readiness" className="space-y-4">
        <TabsList aria-label="Bagian pemulihan" className="grid h-auto w-full grid-cols-2 gap-1 rounded-2xl p-1 sm:grid-cols-4">
          <TabsTrigger value="readiness" className="min-h-10 gap-1.5 whitespace-normal rounded-xl px-2 text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />Kesiapan</TabsTrigger>
          <TabsTrigger value="test" className="min-h-10 gap-1.5 whitespace-normal rounded-xl px-2 text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><ClipboardCheck className="h-4 w-4 shrink-0" aria-hidden="true" />Uji pemulihan</TabsTrigger>
          <TabsTrigger value="production" className="min-h-10 gap-1.5 whitespace-normal rounded-xl px-2 text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><DatabaseZap className="h-4 w-4 shrink-0" aria-hidden="true" />Pemulihan produksi</TabsTrigger>
          <TabsTrigger value="history" className="min-h-10 gap-1.5 whitespace-normal rounded-xl px-2 text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><History className="h-4 w-4 shrink-0" aria-hidden="true" />Riwayat pemulihan</TabsTrigger>
        </TabsList>
        <TabsContent value="readiness" className="mt-0">
      <section className="rounded-3xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Kesiapan pemulihan
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Berdasarkan backup terverifikasi, uji pemulihan, heartbeat worker dan scheduler, serta akses penyimpanan dan kunci.
            </p>
          </div>
          <ReadinessBadge status={overview.readiness.status} />
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {(['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const).map((type) => (
            <article key={type} className="rounded-2xl border border-border bg-[var(--hafta-surface-soft)] p-3">
              {(() => {
                const backup = overview.latestRecoverableByType[type];
                const latestRestore = restores
                  .filter((restore) => restore.backupType === type)
                  .sort((a, b) => new Date(b.completedAt ?? b.requestedAt).getTime() - new Date(a.completedAt ?? a.requestedAt).getTime())[0];
                return (
                  <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--hafta-ink)]"><BackupTypeIcon type={type} />{TYPE_LABEL[type]}</h3>
                <ReadinessBadge status={overview.readinessByType[type].status} />
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {backup
                  ? `Titik pemulihan ${formatDateTime(backup.recoveryPointAt)} · ${formatRelative(backup.recoveryPointAt, overview.generatedAtMs)}`
                  : 'Belum ada titik pemulihan yang dapat digunakan.'}
              </p>
              <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                <Clock3 className="h-3 w-3 shrink-0" aria-hidden="true" />
                {type === 'DATABASE'
                  ? backup && overview.readinessByType[type].ageHours !== null
                    ? `RPO database ${overview.config.rpoHours} jam · ${overview.readinessByType[type].ageHours < 0 ? 'waktu titik pemulihan tidak valid' : overview.readinessByType[type].ageHours <= overview.config.rpoHours ? 'memenuhi target' : 'target terlampaui'}`
                    : `RPO database ${overview.config.rpoHours} jam · belum ada titik yang dapat dinilai`
                  : 'Tidak ada target RPO khusus untuk cakupan ini'}
              </p>
              {backup ? (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span className="font-mono">{backup.reference}</span>
                  <IntegrityBadge status={backup.verificationStatus} />
                  <span className="inline-flex items-center gap-1">Snapshot: {snapshotConsistencyLabel(backup)}</span>
                </div>
              ) : null}
              {backup ? <p className="mt-1 text-[10px] text-muted-foreground">Diverifikasi {formatDateTime(backup.verifiedAt)}</p> : null}
              <p className="mt-1 text-[10px] text-muted-foreground">
                Uji pemulihan: {latestRestore ? `${RESTORE_STATUS[latestRestore.status]?.label ?? latestRestore.status} · ${formatDateTime(latestRestore.completedAt ?? latestRestore.requestedAt)}` : 'belum ada bukti untuk cakupan ini'}
              </p>
              {overview.readinessByType[type].reasons.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
                  {overview.readinessByType[type].reasons.map((reason) => <li key={reason} className="flex gap-1.5"><Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{reason}</li>)}
                </ul>
              ) : null}
                  </>
                );
              })()}
            </article>
          ))}
        </div>
        {overview.readiness.reasons.length > 0 ? <ul className="mt-3 grid gap-1.5 text-[11px] leading-relaxed text-muted-foreground sm:grid-cols-2">
          {[...new Set(overview.readiness.reasons)].map((reason) => <li key={reason} className="flex gap-1.5 rounded-xl bg-[var(--hafta-surface-soft)] px-2.5 py-2"><Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{reason}</li>)}
        </ul> : null}
        <p className="mt-2 text-[11px] text-muted-foreground">
          Test restore terakhir:{' '}
          {overview.testRestore.lastCompletedAt
            ? formatDateTime(overview.testRestore.lastCompletedAt)
            : 'belum pernah'}
          . Status: {overview.testRestore.lastStatus ? RESTORE_STATUS[overview.testRestore.lastStatus]?.label : 'tidak tersedia'}.
        </p>
      </section>
        </TabsContent>

        <TabsContent value="test" className="mt-0">
        <section className="rounded-3xl border border-border bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
            <DatabaseZap className="h-4 w-4" aria-hidden="true" /> Uji pemulihan terisolasi
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Uji database memakai target Neon terisolasi. Uji dokumen memeriksa checksum setelah menulis ke bucket R2 privat.
            Uji sistem lengkap memerlukan kedua target.
          </p>

          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            {(['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const).map((type) => (
              <li key={type} className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{TYPE_LABEL[type]} · {TEST_RESTORE_TARGET_LABEL[testRestoreAvailability[type]]}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            {overview.config.encryptionStatus === 'AVAILABLE'
              ? `Kunci aktif tersedia · ${overview.config.currentEncryptionKeyId}`
              : RECOVERY_SOURCE_LABEL[overview.config.encryptionStatus]}
          </p>
          {!storageAvailable ? (
            <p className="mt-2 text-xs text-muted-foreground">{RECOVERY_SOURCE_LABEL.BACKUP_STORAGE_UNAVAILABLE}</p>
          ) : null}
          {!permissions.restoreTest ? (
            <p className="mt-3 text-[11px] text-muted-foreground">Anda tidak memiliki izin uji pemulihan.</p>
          ) : !testRestoreEnabled || !storageAvailable || !overview.config.encryptionConfigured ? (
            <div role="status" className="mt-3 rounded-2xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] p-3 text-xs leading-relaxed text-[var(--hafta-800)]">
              {emergencyControl.frozen
                ? 'Uji pemulihan ditahan karena Write Freeze aktif.'
                : !testRestoreConfigured
                  ? 'Uji pemulihan belum tersedia karena target terisolasi yang diperlukan belum siap.'
                  : !storageAvailable
                    ? 'Uji pemulihan menunggu koneksi penyimpanan backup.'
                    : 'Uji pemulihan menunggu konfigurasi kunci enkripsi.'}
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              <div className="space-y-1">
                <Label htmlFor="test-restore-backup">Backup terverifikasi</Label>
                <AppSelect
                  id="test-restore-backup"
                  value={testBackupId}
                  onChange={setTestBackupId}
                  groups={testBackupGroups}
                  searchable
                  searchPlaceholder="Cari referensi, tipe, atau pemicu"
                  placeholder={testOptions.length === 0 ? 'Belum ada backup yang memenuhi syarat' : 'Pilih backup terverifikasi'}
                  disabled={!testRestoreEnabled || eligibleTestBackups.length === 0 || pending}
                  emptyMessage="Belum ada backup terverifikasi untuk target uji yang tersedia."
                />
                {verifiedBackups.length >= 50 ? <p className="text-[10px] text-muted-foreground">Daftar mengambil 50 backup terverifikasi terbaru dari sumber yang tersedia.</p> : null}
              </div>
              {selectedTestBackup ? <SelectedBackupSummary job={selectedTestBackup} /> : null}
              <div className="space-y-1">
                <label htmlFor="test-restore-reason" className="text-[11px] font-semibold text-muted-foreground">
                  Alasan uji (minimal 10 karakter)
                </label>
                <Textarea
                  id="test-restore-reason"
                  value={testReason}
                  onChange={(event) => setTestReason(event.target.value)}
                  rows={3}
                  maxLength={500}
                  className="rounded-xl text-sm"
                  placeholder="Contoh: drill recovery bulanan, verifikasi migrasi terakhir"
                />
              </div>
              <Button
                type="button"
                onClick={() => setConfirmTestRestore(true)}
                disabled={!testRestoreEnabled || pending || !testOptions.some((option) => option.value === testBackupId) || testReason.trim().length < 10}
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <DatabaseZap className="h-4 w-4" />}
                Mulai test restore
              </Button>
            </div>
          )}
        </section>
        </TabsContent>

        <TabsContent value="production" className="mt-0 space-y-4">
        <section className="rounded-3xl border border-[var(--hafta-200)]/80 bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
            <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" /> Pemulihan produksi
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Ajukan dan tinjau permintaan pemulihan di sini. Pengalihan layanan dilakukan sesuai runbook, dengan jadwal pemeliharaan, backup pengaman, dan verifikasi target.
          </p>

          {(() => {
            const targetReady = validProductionTarget && productionRecoveryAvailable && !emergencyControl.frozen;
            const reviewReady = Boolean(selectedProductionBackup && productionReason.trim().length >= 10);
            const requestReady = Boolean(targetReady && reviewReady && permissions.restoreRequest && !pending);
            const steps = [
              { label: 'Pilih titik pemulihan', ready: Boolean(selectedProductionBackup), icon: DatabaseZap },
              { label: 'Tinjau cakupan dan dampak', ready: reviewReady, icon: ClipboardCheck },
              { label: 'Pastikan target siap', ready: reviewReady && targetReady, icon: ShieldCheck },
              { label: 'Ajukan permintaan', ready: requestReady, icon: History },
            ];
            const activeIndex = steps.findIndex((step) => !step.ready);
            return <ol className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="Tahapan permintaan pemulihan produksi">
              {steps.map(({ label, ready, icon: Icon }, index) => (
                <li key={label} aria-current={index === activeIndex ? 'step' : undefined} className={cn('flex items-center gap-2 rounded-xl border p-2.5 text-[11px] font-medium', ready ? 'border-[var(--hafta-grn-200)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)]' : 'border-border bg-[var(--hafta-surface-soft)] text-muted-foreground')}>
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-current bg-card" aria-hidden="true"><Icon className="h-3.5 w-3.5" /></span>
                  <span><span className="block text-[9px] uppercase tracking-wide">Tahap {index + 1} · {ready ? 'terpenuhi' : 'menunggu'}</span>{label}</span>
                </li>
              ))}
            </ol>;
          })()}

          {permissions.restoreRequest ? (
            <div className="mt-3 space-y-2">
              <div className="space-y-1">
                <div className="flex items-center gap-1">
                  <Label htmlFor="production-restore-backup">Titik pemulihan</Label>
                  <InfoTooltip label="Penjelasan titik pemulihan" content="Pilih backup terverifikasi yang memuat keadaan data pada waktu yang ingin dipulihkan." />
                </div>
                <AppSelect
                  id="production-restore-backup"
                  value={productionBackupId}
                  onChange={setProductionBackupId}
                  groups={productionBackupGroups}
                  searchable
                  searchPlaceholder="Cari referensi, tipe, atau pemicu"
                  placeholder={verifiedBackups.length === 0 ? 'Belum ada backup terverifikasi' : productionOptions.length === 0 ? 'Tidak ada backup yang cocok' : 'Pilih backup'}
                  disabled={pending || emergencyControl.frozen || productionOptions.length === 0}
                  emptyMessage="Tidak ada backup terverifikasi yang cocok dengan pencarian."
                />
                {verifiedBackups.length >= 50 ? <p className="text-[10px] text-muted-foreground">Daftar mengambil 50 backup terverifikasi terbaru dari sumber yang tersedia.</p> : null}
              </div>
              {selectedProductionBackup ? <SelectedBackupSummary job={selectedProductionBackup} /> : null}
              <div role="status" className={cn('rounded-2xl border p-3', validProductionTarget && productionRecoveryAvailable && !emergencyControl.frozen ? 'border-[var(--hafta-grn-200)] bg-[var(--hafta-grn-50)]' : 'border-[var(--hafta-200)] bg-[var(--hafta-50)]')}>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--hafta-ink)]"><ShieldCheck className="h-4 w-4" aria-hidden="true" />Target pemulihan</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {emergencyControl.frozen ? 'Tidak siap: Write Freeze aktif.' : !validProductionTarget ? 'Target belum tersedia atau identitasnya tidak valid dari konfigurasi server.' : !productionRecoveryAvailable ? 'Target tersedia, tetapi pengajuan biasa sedang dijeda oleh kebijakan.' : 'Target terkonfigurasi dan tervalidasi oleh server.'}
                </p>
              </div>
              <div className="space-y-1">
                <label htmlFor="production-restore-reason" className="text-[11px] font-semibold text-muted-foreground">
                  Dampak & alasan
                </label>
                <Textarea
                  id="production-restore-reason"
                  value={productionReason}
                  onChange={(event) => setProductionReason(event.target.value)}
                  rows={3}
                  maxLength={500}
                  className="rounded-xl text-sm"
                  placeholder="Jelaskan periode data terdampak dan alasan recovery"
                />
              </div>
              <Button
                type="button"
                onClick={submitProductionRequest}
                disabled={!productionRecoveryAvailable || emergencyControl.frozen || pending || !productionBackupId || !validProductionTarget || productionReason.trim().length < 10}
                variant="outline"
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Ajukan pemulihan
              </Button>
              <p className="text-[10px] text-muted-foreground">
                {productionRecoveryAvailable
                  ? 'Permintaan biasa menunggu persetujuan Super Admin lain.'
                  : 'Pengajuan dan persetujuan biasa dijeda karena kebijakan saat ini tidak didukung.'}{' '}
                Pengajuan hanya mencatat permintaan; eksekusi produksi tidak dimulai otomatis.
              </p>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Anda tidak memiliki izin mengajukan production recovery.
            </p>
          )}
        </section>
        <details className="rounded-2xl border border-border bg-card p-4">
          <summary className="cursor-pointer text-sm font-semibold text-[var(--hafta-ink)]">Pemulihan darurat Super Admin
            <span className="ml-2 text-xs font-normal text-muted-foreground">{emergencyControl.frozen ? 'Freeze aktif' : emergencyControl.stateUnavailable ? 'Status tidak tersedia' : emergencyControl.enabled ? 'Aktif' : 'Nonaktif'}</span>
          </summary>
          <div className="mt-3 space-y-4">
            <EmergencyRecoveryControl {...emergencyControl} productionRequests={productionRestores} testRestores={testRestores} />
            <RecoveryQuarantineOperator state={recoveryQuarantine} />
          </div>
        </details>
        </TabsContent>

        <TabsContent value="history" className="mt-0">
      <section className="rounded-3xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Riwayat pemulihan</h2>
          <p className="text-[11px] text-muted-foreground">
            {pendingApprovals.length} menunggu approval • {testRestores.length} test restore
          </p>
        </div>

        <form className="mt-3 grid gap-2 sm:grid-cols-4" onSubmit={(event) => {
          event.preventDefault();
          updateRecoveryFilters({ rq: recoverySearch.trim() });
        }}>
          <Input aria-label="Cari riwayat recovery" placeholder="Cari referensi, backup, aktor…" maxLength={100}
            value={recoverySearch} onChange={(event) => setRecoverySearch(event.target.value)} />
          <AppSelect aria-label="Filter status recovery" value={recoveryHistory.status}
            onChange={(value) => updateRecoveryFilters({ rstatus: value === 'ALL' ? '' : value })}
            options={[{ value: 'ALL', label: 'Semua status' }, ...Object.entries(RESTORE_STATUS).map(([value, status]) => ({ value, label: status.label }))]}
            placeholder="Semua status" />
          <AppSelect aria-label="Filter jenis recovery" value={recoveryHistory.kind}
            onChange={(value) => updateRecoveryFilters({ rkind: value === 'ALL' ? '' : value })}
            options={[{ value: 'ALL', label: 'Semua jenis' }, { value: 'TEST', label: 'Test restore terisolasi' }, { value: 'PRODUCTION', label: 'Recovery produksi' }]}
            placeholder="Semua jenis" />
          <Button type="submit" disabled={pending}>Cari</Button>
        </form>

        {recoveryHistory.totalCount === 0 && !recoveryHistory.search && !recoveryHistory.status && !recoveryHistory.kind ? (
          <div className="mt-3 flex min-h-36 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-[var(--hafta-surface-soft)] p-5 text-center">
            <p className="text-sm font-bold text-[var(--hafta-ink)]">Belum ada recovery</p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Mulai dengan test restore terisolasi setelah ada backup terverifikasi.
            </p>
          </div>
        ) : filteredRestores.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
            Tidak ada recovery yang sesuai dengan pencarian dan filter.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--hafta-line)]">
            {pagedRestores.map((restore) => {
              const canApprove =
                permissions.restoreApprove &&
                restore.kind === 'PRODUCTION' &&
                restore.status === 'REQUESTED' &&
                restore.requestedById !== null &&
                restore.requestedById !== currentUserId;
              const canWithdraw = permissions.restoreRequest && restore.kind === 'PRODUCTION' &&
                restore.status === 'REQUESTED' && restore.requestedById === currentUserId;
              const canRevoke = permissions.restoreApprove && restore.kind === 'PRODUCTION' &&
                restore.status === 'APPROVED' && restore.approvedById === currentUserId &&
                restore.startedAt === null && restore.completedAt === null &&
                restore.resultSummary?.revocation === undefined;
              return (
                <li key={restore.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-mono text-[11px] font-bold text-[var(--hafta-ink)]">{restore.reference}</p>
                        <RestoreStatusBadge status={restore.status} />
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          {restore.kind === 'TEST' ? 'Uji pemulihan' : 'Produksi'}
                        </span>
                        <IntegrityBadge status={restore.backupVerification} />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Backup {restore.backupReference} · {formatDateTime(restore.completedAt ?? restore.requestedAt)}
                      </p>
                      {restore.startedAt && restore.completedAt ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">Durasi {formatDuration(new Date(restore.completedAt).getTime() - new Date(restore.startedAt).getTime())}</p>
                      ) : null}
                      {canApprove && !restore.targetIdentifier ? (
                        <p className="mt-1 text-xs text-muted-foreground">Persetujuan memerlukan identitas target yang tercatat.</p>
                      ) : null}
                      <details className="mt-2 text-[11px] text-muted-foreground">
                        <summary className="w-fit cursor-pointer font-semibold text-[var(--hafta-400)]">Rincian dan bukti</summary>
                        <div className="mt-2 space-y-1.5 rounded-xl bg-[var(--hafta-surface-soft)] p-3">
                          <p><strong>Diminta:</strong> {formatDateTime(restore.requestedAt)} · {restore.requestedByName ?? 'Sistem'}</p>
                          {restore.requestReason ? <p><strong>Alasan:</strong> {restore.requestReason}</p> : null}
                          {restore.errorMessage ? <p className="text-[var(--hafta-red-700)]"><strong>Hasil:</strong> {restore.errorMessage}</p> : null}
                          {typeof restore.resultSummary?.cancellationReason === 'string' ? <p><strong>Alasan pembatalan:</strong> {restore.resultSummary.cancellationReason}</p> : null}
                          {restore.targetIdentifier ? <p className="break-all"><strong>Target:</strong> {restore.targetIdentifier}</p> : null}
                          <p><strong>Diperbarui:</strong> {formatDateTime(restore.completedAt ?? (restore.status === 'APPROVED' ? restore.approvedAt : null) ?? restore.requestedAt)}</p>
                          {restore.resultSummary?.partial === true ? <p>Sebagian komponen diterapkan; uji keseluruhan gagal.</p> : null}
                        </div>
                      </details>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                    <Button type="button" variant="outline" size="xs" onClick={() => {
                      setSelectedRecoveryId(restore.id);
                      setRecoveryDetailTab('summary');
                    }}>Detail</Button>
                    {canWithdraw ? (
                      <Button type="button" variant="outline" size="xs" disabled={pending || emergencyControl.frozen} onClick={() => {
                        setDecisionReason('');
                        setDecision({ restore, kind: 'CANCEL' });
                      }}>
                        Tarik permintaan
                      </Button>
                    ) : null}
                    {canRevoke ? (
                      <Button type="button" variant="outline" size="xs" disabled={pending || emergencyControl.frozen} onClick={() => {
                        setRevocation(restore);
                        setRevocationReason('');
                        setReauthPassword('');
                        setReauthCode('');
                      }}>
                        Cabut persetujuan
                      </Button>
                    ) : null}
                    {canApprove ? (
                      <div className="flex shrink-0 gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          className="border-[var(--hafta-grn-300)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)] hover:bg-[var(--hafta-grn-100)]"
                          disabled={!productionRecoveryAvailable || emergencyControl.frozen || pending || !restore.targetIdentifier}
                          onClick={() => setDecision({ restore, kind: 'APPROVE' })}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                        </Button>
                        <Button
                          type="button"
                          disabled={pending || emergencyControl.frozen}
                          onClick={() => {
                            setDecision({ restore, kind: 'REJECT' });
                            setDecisionReason('');
                          }}
                          variant="outline"
                          size="xs"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Tolak
                        </Button>
                      </div>
                    ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {filteredRestores.length > 0 ? (
          <PaginationBar page={Math.min(recoveryPage, recoveryPageCount)} pageCount={recoveryPageCount}
            onPageChange={changeRecoveryPage} />
        ) : null}
      </section>
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(selectedRecovery)} onOpenChange={(open) => { if (!open) setSelectedRecoveryId(null); }}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl flex-col overflow-hidden rounded-3xl p-4 sm:p-5">
          <DialogHeader>
            <DialogTitle className="flex items-start gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[var(--hafta-50)] text-[var(--hafta-700)]"><History className="h-4 w-4" aria-hidden="true" /></span>
              <span className="min-w-0">Detail pemulihan<span className="mt-1 block break-all font-mono text-xs font-medium text-muted-foreground">{selectedRecovery?.reference}</span></span>
            </DialogTitle>
            <DialogDescription>Ringkasan, tahapan, dan audit memakai bukti yang tersimpan. Integritas backup sumber terpisah dari hasil eksekusi pemulihan.</DialogDescription>
          </DialogHeader>
          {selectedRecovery ? (
            <Tabs value={recoveryDetailTab} onValueChange={setRecoveryDetailTab} className="min-h-0 flex-1 overflow-hidden">
              <TabsList aria-label="Bagian detail pemulihan" className="grid h-auto w-full grid-cols-3 gap-1 rounded-2xl p-1">
                <TabsTrigger value="summary" className="gap-1.5 rounded-xl text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><Info className="h-3.5 w-3.5" aria-hidden="true" />Ringkasan</TabsTrigger>
                <TabsTrigger value="lifecycle" className="gap-1.5 rounded-xl text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" />Tahapan</TabsTrigger>
                <TabsTrigger value="audit" className="gap-1.5 rounded-xl text-xs data-[state=active]:bg-[var(--hafta-500)] data-[state=active]:text-white"><History className="h-3.5 w-3.5" aria-hidden="true" />Audit</TabsTrigger>
              </TabsList>
              <div className="mt-3 min-h-0 overflow-y-auto pr-1">
                <TabsContent value="summary" className="mt-0 space-y-3 text-xs">
                  <section className="rounded-2xl border border-border bg-[var(--hafta-surface-soft)] p-3">
                    <div className="flex flex-wrap items-center gap-2"><RestoreStatusBadge status={selectedRecovery.status} /><span className="rounded-full border border-border bg-card px-2 py-1 text-[10px] font-semibold">{selectedRecovery.kind === 'TEST' ? 'Uji pemulihan' : 'Produksi'}</span><span className="rounded-full border border-border bg-card px-2 py-1 text-[10px] font-semibold">{TYPE_LABEL[selectedRecovery.backupType] ?? selectedRecovery.backupType}</span></div>
                    <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                      <div><dt className="text-[10px] font-semibold text-muted-foreground">Permintaan</dt><dd>{formatDateTime(selectedRecovery.requestedAt)}</dd></div>
                      {selectedRecovery.startedAt ? <div><dt className="text-[10px] font-semibold text-muted-foreground">Mulai</dt><dd>{formatDateTime(selectedRecovery.startedAt)}</dd></div> : null}
                      {selectedRecovery.completedAt ? <div><dt className="text-[10px] font-semibold text-muted-foreground">Selesai</dt><dd>{formatDateTime(selectedRecovery.completedAt)}</dd></div> : null}
                      {selectedRecovery.startedAt && selectedRecovery.completedAt ? <div><dt className="text-[10px] font-semibold text-muted-foreground">Durasi</dt><dd>{formatDuration(new Date(selectedRecovery.completedAt).getTime() - new Date(selectedRecovery.startedAt).getTime())}</dd></div> : null}
                    </dl>
                  </section>
                  <section className="rounded-2xl border border-border p-3">
                    <h3 className="text-xs font-bold text-[var(--hafta-ink)]">Backup sumber</h3>
                    <p className="mt-1 break-all font-mono">{selectedRecovery.backupReference}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2"><span>{TYPE_LABEL[selectedRecovery.backupType] ?? selectedRecovery.backupType}</span><IntegrityBadge status={selectedRecovery.backupVerification} /></div>
                    <p className="mt-2 text-[11px] text-muted-foreground">Status di atas hanya membuktikan integritas arsip sumber; status pemulihan tetap {RESTORE_STATUS[selectedRecovery.status]?.label ?? selectedRecovery.status}.</p>
                    {selectedRecoverySource ? <div className="mt-2 border-t border-border pt-2 text-[11px] text-muted-foreground">
                      <p>Snapshot: {snapshotConsistencyLabel(selectedRecoverySource)}</p>
                      {selectedRecoverySource.databaseTableCount !== null ? <p>{formatNumber(selectedRecoverySource.databaseTableCount)} tabel database dalam bukti arsip.</p> : null}
                      {selectedRecoverySource.documentObjectCount !== null ? <p>{formatNumber(selectedRecoverySource.documentObjectCount)} dokumen · {formatBytes(selectedRecoverySource.documentTotalBytes)}.</p> : null}
                    </div> : <p className="mt-2 text-[11px] text-muted-foreground">Metadata snapshot tambahan tidak tersedia pada daftar backup yang dimuat.</p>}
                  </section>
                  <section className="rounded-2xl border border-border p-3">
                    <h3 className="text-xs font-bold text-[var(--hafta-ink)]">Target pemulihan</h3>
                    <p className="mt-1 text-[11px] text-muted-foreground">Identitas target {selectedRecovery.targetIdentifier ? 'tercatat pada permintaan' : 'tidak tersedia; mengikuti runbook jika berlaku'}.</p>
                    {selectedRecovery.targetIdentifier ? <details className="mt-2 text-[11px] text-muted-foreground"><summary className="w-fit cursor-pointer font-semibold">Rincian teknis</summary><p className="mt-1 break-all rounded-xl bg-[var(--hafta-surface-soft)] p-2">{selectedRecovery.targetIdentifier}</p></details> : null}
                  </section>
                  <section className="rounded-2xl border border-border p-3">
                    <h3 className="text-xs font-bold text-[var(--hafta-ink)]">Alasan dan dampak</h3>
                    <p className="mt-1 whitespace-pre-wrap text-[11px] text-muted-foreground">{selectedRecovery.requestReason ?? 'Alasan tidak tersimpan.'}</p>
                    {selectedRecovery.errorMessage ? <p role="alert" className="mt-2 rounded-xl border border-[var(--hafta-red-200)] bg-[var(--hafta-red-50)] p-2 text-[11px] text-[var(--hafta-red-800)]"><strong>Eksekusi pemulihan gagal:</strong> {selectedRecovery.errorMessage}</p> : null}
                    {selectedRecovery.resultSummary?.partial === true ? <p className="mt-2 rounded-xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] p-2 text-[11px] text-[var(--hafta-800)]">Sebagian komponen diproses, tetapi keseluruhan pemulihan tidak berhasil.</p> : null}
                  </section>
                </TabsContent>
                <TabsContent value="lifecycle" className="mt-0">
                  <ol className="space-y-2">
                    {[{ label: 'Permintaan dibuat', at: selectedRecovery.requestedAt, actor: selectedRecovery.requestedByName ?? 'Sistem' }, ...(selectedRecovery.approvedAt ? [{ label: 'Persetujuan tercatat', at: selectedRecovery.approvedAt, actor: selectedRecovery.approvedByName ?? 'Aktor tidak tersedia' }] : []), ...(selectedRecovery.startedAt ? [{ label: 'Eksekusi dimulai', at: selectedRecovery.startedAt, actor: null }] : []), ...(selectedRecovery.completedAt ? [{ label: RESTORE_STATUS[selectedRecovery.status]?.label ?? selectedRecovery.status, at: selectedRecovery.completedAt, actor: null }] : [])].map((event, index) => (
                      <li key={`${event.label}-${event.at}`} className="flex gap-3 rounded-xl border border-border bg-[var(--hafta-surface-soft)] p-3 text-xs">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-card text-[var(--hafta-700)]"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" /></span>
                        <span><strong>{event.label}</strong><span className="mt-0.5 block text-muted-foreground">{formatDateTime(event.at)}{event.actor ? ` · ${event.actor}` : ''}</span></span>
                        <span className="sr-only">Tahap aktual ke-{index + 1}</span>
                      </li>
                    ))}
                    {selectedRecovery.resultSummary?.cancellationReason ? <li className="rounded-xl border border-border p-3 text-xs"><strong>Alasan pembatalan:</strong> {String(selectedRecovery.resultSummary.cancellationReason)}</li> : null}
                    {selectedRecovery.resultSummary?.revocation && typeof selectedRecovery.resultSummary.revocation === 'object' ? <li className="rounded-xl border border-border p-3 text-xs"><strong>Alasan pencabutan:</strong> {String((selectedRecovery.resultSummary.revocation as { reason?: string }).reason ?? 'Tidak tersedia')}</li> : null}
                  </ol>
                </TabsContent>
                <TabsContent value="audit" className="mt-0 space-y-2 text-xs">
                  <section className="rounded-2xl border border-border p-3"><h3 className="font-bold">Permintaan</h3><p className="mt-1 text-muted-foreground">{selectedRecovery.requestedByName ?? 'Sistem'} · {formatDateTime(selectedRecovery.requestedAt)}</p><p className="mt-1 break-all text-[10px] text-muted-foreground">Aktor: {selectedRecovery.requestedById ?? 'tidak tersedia'}</p></section>
                  {selectedRecovery.approvedAt ? <section className="rounded-2xl border border-border p-3"><h3 className="font-bold">Persetujuan</h3><p className="mt-1 text-muted-foreground">{selectedRecovery.approvedByName ?? 'Aktor tidak tersedia'} · {formatDateTime(selectedRecovery.approvedAt)}</p>{selectedRecovery.approvedById ? <p className="mt-1 break-all text-[10px] text-muted-foreground">Aktor: {selectedRecovery.approvedById}</p> : null}</section> : null}
                  <section className="rounded-2xl border border-border p-3"><h3 className="font-bold">Hasil tersimpan</h3><p className="mt-1 text-muted-foreground"><RestoreStatusBadge status={selectedRecovery.status} /></p>{selectedRecovery.requestReason ? <p className="mt-2 text-muted-foreground">Alasan: {selectedRecovery.requestReason}</p> : null}</section>
                  {typeof selectedRecovery.resultSummary?.closedBy === 'string' ? <section className="rounded-2xl border border-border p-3"><h3 className="font-bold">Penutupan</h3><p className="mt-1 break-all text-muted-foreground">{selectedRecovery.resultSummary.closedBy}{selectedRecovery.completedAt ? ` · ${formatDateTime(selectedRecovery.completedAt)}` : ''}</p></section> : null}
                  {typeof selectedRecovery.resultSummary?.evidenceReference === 'string' ? <p className="rounded-xl bg-[var(--hafta-surface-soft)] p-3">Referensi bukti: {selectedRecovery.resultSummary.evidenceReference}</p> : null}
                </TabsContent>
              </div>
            </Tabs>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={confirmTestRestore}
        onOpenChange={(open) => { if (!open && !pending) setConfirmTestRestore(false); }}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle>Mulai uji pemulihan terisolasi?</DialogTitle>
            <DialogDescription>
              {testOptions.find((option) => option.value === testBackupId)?.label}
              {' '}· Database dipulihkan ke target uji dan dokumen ditulis ke prefix drill baru, sesuai tipe backup.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmTestRestore(false)} disabled={pending}>
              Batal
            </Button>
            <Button type="button" onClick={submitTestRestore} disabled={pending || !testOptions.some((option) => option.value === testBackupId)}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Antrekan uji pemulihan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(decision)} onOpenChange={(open) => (!open ? setDecision(null) : null)}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[var(--hafta-ink)]">
              {decision?.kind === 'APPROVE' ? 'Setujui pemulihan produksi?' : decision?.kind === 'CANCEL' ? 'Tarik permintaan pemulihan?' : 'Tolak permintaan pemulihan?'}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {decision?.kind === 'CANCEL'
                ? `Permintaan ${decision.restore.reference} akan dibatalkan dan riwayatnya tetap tersimpan.`
                : 'Eksekusi pemulihan mengikuti runbook, jadwal pemeliharaan, dan verifikasi target.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor="decision-reason" className="text-[11px] font-semibold text-muted-foreground">
              {decision?.kind === 'CANCEL' ? 'Alasan pembatalan (minimal 10 karakter)' : decision?.kind === 'REJECT' ? 'Alasan penolakan (minimal 5 karakter)' : 'Catatan (opsional)'}
            </label>
            <Textarea
              id="decision-reason"
              value={decisionReason}
              onChange={(event) => setDecisionReason(event.target.value)}
              rows={3}
              maxLength={500}
              className="rounded-xl text-sm"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" onClick={() => setDecision(null)} variant="outline">
              Batal
            </Button>
            <Button
              type="button"
              variant={decision?.kind === 'APPROVE' ? 'default' : 'destructive'}
              onClick={submitDecision}
              disabled={pending || decisionReason.trim().length < (decision?.kind === 'CANCEL' ? 10 : decision?.kind === 'REJECT' ? 5 : 0)}
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {decision?.kind === 'APPROVE' ? 'Setujui' : decision?.kind === 'CANCEL' ? 'Tarik permintaan' : 'Tolak'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revocation)} onOpenChange={(open) => {
        if (!open && !pending) {
          setRevocation(null);
          setRevocationReason('');
          setReauthPassword('');
          setReauthCode('');
        }
      }}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[var(--hafta-ink)]">Cabut persetujuan pemulihan?</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Persetujuan untuk {revocation?.reference} akan dicabut dan jejak keputusan tetap disimpan. Tindakan ini hanya membatalkan otorisasi; restore, backup pengaman, write freeze, dan cutover tidak dijalankan.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="revoke-reason">Alasan pencabutan (minimal 10 karakter)</Label>
              <Textarea id="revoke-reason" value={revocationReason} onChange={(event) => setRevocationReason(event.target.value)}
                rows={3} maxLength={500} className="rounded-xl text-sm" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="revoke-password">Kata sandi akun</Label>
              <Input id="revoke-password" type="password" autoComplete="current-password" value={reauthPassword}
                onChange={(event) => setReauthPassword(event.target.value)} />
            </div>
            <div className="space-y-1">
              <OtpInput id="revoke-code" label="Kode autentikator 6 digit" value={reauthCode} onChange={setReauthCode} />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setRevocation(null)} disabled={pending}>Batal</Button>
            <Button type="button" variant="destructive" onClick={submitRevocation}
              disabled={pending || revocationReason.trim().length < 10 || reauthPassword.length === 0 || !/^\d{6}$/.test(reauthCode)}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Cabut persetujuan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
