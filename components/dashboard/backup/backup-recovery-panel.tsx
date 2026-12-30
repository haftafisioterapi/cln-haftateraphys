'use client';

import { useMemo, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, DatabaseZap, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { AppSelect } from '@/components/ui/app-select';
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
import { formatDateTime, formatDuration, formatNumber, formatBytes } from './backup-format';
import { BackupTypeIcon, IntegrityBadge, ReadinessBadge, StatusBadge, TRIGGER_LABEL, TYPE_LABEL, type StatusTone } from './backup-status-badge';
import type { BackupPermissions } from './types';
import { Button } from '@/components/ui/button';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Input } from '@/components/ui/input';
import { OtpInput } from '@/components/ui/otp-input';
import { Label } from '@/components/ui/label';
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
  const [backupSearch, setBackupSearch] = useState('');
  const [backupPage, setBackupPage] = useState(1);

  const testRestoreEnabled = !emergencyControl.frozen && Object.values(testRestoreAvailability).some((status) => status !== 'DISABLED');
  const storageAvailable = overview.storage.status === 'CONNECTED' || overview.storage.status === 'DEGRADED';
  const eligibleTestBackups = useMemo(() => verifiedBackups.filter((job) =>
    storageAvailable && testRestoreAvailability[job.type] === 'READY' && job.testRestoreSourceCode === 'AVAILABLE'),
  [verifiedBackups, testRestoreAvailability, storageAvailable]);
  const filteredTestBackups = useMemo(() => {
    const query = backupSearch.trim().toLocaleLowerCase('id-ID');
    return eligibleTestBackups.filter((job) => [job.reference, TYPE_LABEL[job.type], TRIGGER_LABEL[job.trigger]]
      .some((value) => value?.toLocaleLowerCase('id-ID').includes(query)));
  }, [eligibleTestBackups, backupSearch]);
  const backupPageCount = Math.max(1, Math.ceil(filteredTestBackups.length / 10));
  const testOptions = useMemo(() => {
    const pageRows = filteredTestBackups.slice((backupPage - 1) * 10, backupPage * 10);
    const selected = filteredTestBackups.find((job) => job.id === testBackupId);
    const visibleRows = selected && !pageRows.some((job) => job.id === selected.id) ? [...pageRows, selected] : pageRows;
    return visibleRows.map((job) => ({
      value: job.id,
      label: `${job.reference} • ${TYPE_LABEL[job.type] ?? job.type} • ${TRIGGER_LABEL[job.trigger] ?? job.trigger} • ${formatDateTime(job.completedAt)}`,
      icon: <BackupTypeIcon type={job.type} />,
    }));
  }, [filteredTestBackups, backupPage, testBackupId]);
  const productionOptions = useMemo(
    () =>
      verifiedBackups.map((job) => ({
        value: job.id,
          label: `${job.reference} • ${TYPE_LABEL[job.type] ?? job.type} • ${TRIGGER_LABEL[job.trigger] ?? job.trigger} • ${formatDateTime(job.completedAt)}`,
          icon: <BackupTypeIcon type={job.type} />,
      })),
    [verifiedBackups],
  );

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
        <ul className="mt-3 space-y-2">
          {(['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const).map((type) => (
            <li key={type} className="flex flex-wrap items-center gap-2 text-xs">
              <ReadinessBadge status={overview.readinessByType[type].status} />
              <span>{TYPE_LABEL[type]}</span>
              <span className="text-muted-foreground">{overview.readinessByType[type].reasons[0]}</span>
            </li>
          ))}
        </ul>
        <ul className="mt-3 grid gap-1.5 text-[11px] leading-relaxed text-muted-foreground sm:grid-cols-2">
          {overview.readiness.reasons.map((reason) => (
            <li key={reason} className="rounded-xl bg-[var(--hafta-surface-soft)] px-2.5 py-2">
              • {reason}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Test restore terakhir:{' '}
          {overview.testRestore.lastCompletedAt
            ? formatDateTime(overview.testRestore.lastCompletedAt)
            : 'belum pernah'}
          . Status: {overview.testRestore.lastStatus ? RESTORE_STATUS[overview.testRestore.lastStatus]?.label : 'tidak tersedia'}.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-3xl border border-border bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
            <DatabaseZap className="h-4 w-4" aria-hidden="true" /> Test restore terisolasi
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Uji database memakai target Neon terisolasi. Uji dokumen memeriksa checksum setelah menulis ke bucket R2 privat.
            Uji sistem lengkap memerlukan kedua target.
          </p>

          {!testRestoreEnabled ? (
            <p className="mt-3 text-xs text-muted-foreground">{TEST_RESTORE_TARGET_LABEL.DISABLED}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {(['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const).map((type) => (
                <li key={type}>{TYPE_LABEL[type]} · {TEST_RESTORE_TARGET_LABEL[testRestoreAvailability[type]]}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {overview.config.encryptionStatus === 'AVAILABLE'
              ? `Kunci aktif tersedia · ${overview.config.currentEncryptionKeyId}`
              : RECOVERY_SOURCE_LABEL[overview.config.encryptionStatus]}
          </p>
          {!storageAvailable ? (
            <p className="mt-2 text-xs text-muted-foreground">{RECOVERY_SOURCE_LABEL.BACKUP_STORAGE_UNAVAILABLE}</p>
          ) : null}
          {testRestoreEnabled && storageAvailable && overview.config.encryptionConfigured ? (
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {verifiedBackups.flatMap(({ id, reference, type, testRestoreSourceCode }) =>
                testRestoreAvailability[type] === 'READY' && testRestoreSourceCode && testRestoreSourceCode !== 'AVAILABLE'
                  ? [<li key={id}>{reference} · {RECOVERY_SOURCE_LABEL[testRestoreSourceCode]}</li>]
                  : []).slice(0, 3)}
            </ul>
          ) : null}

          {permissions.restoreTest ? (
            <div className="mt-3 space-y-2">
              <div className="space-y-1">
                <Label htmlFor="test-restore-backup">Backup terverifikasi</Label>
                <div className="flex gap-2">
                  <Input id="test-restore-backup-search" value={backupSearch} maxLength={100}
                    onChange={(event) => { setBackupSearch(event.target.value); setBackupPage(1); }}
                    placeholder="Cari referensi, tipe, pemicu" aria-label="Cari backup terverifikasi" disabled={pending} />
                  {backupSearch ? <Button type="button" variant="outline" onClick={() => { setBackupSearch(''); setBackupPage(1); }} disabled={pending}>Reset</Button> : null}
                </div>
                <AppSelect
                  id="test-restore-backup"
                  value={testBackupId}
                  onChange={setTestBackupId}
                  options={testOptions}
                  placeholder={!testRestoreEnabled ? 'Uji pemulihan nonaktif' :
                    testOptions.length === 0 ? 'Periksa konfigurasi dan kelayakan backup' : 'Pilih backup'}
                  disabled={!testRestoreEnabled || eligibleTestBackups.length === 0 || pending}
                  emptyMessage="Tidak ada backup yang sesuai dengan pencarian dan target."
                />
                {filteredTestBackups.length > 0 ? <PaginationBar page={Math.min(backupPage, backupPageCount)} pageCount={backupPageCount}
                  onPageChange={setBackupPage} className="mt-0 border-0 px-0" /> : null}
              </div>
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
          ) : (
            <p className="mt-3 text-[11px] text-muted-foreground">Anda tidak memiliki izin test restore.</p>
          )}
        </section>

        <section className="rounded-3xl border border-[var(--hafta-200)]/80 bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
            <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" /> Pemulihan produksi
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Ajukan dan tinjau permintaan pemulihan di sini. Pengalihan layanan dilakukan sesuai runbook, dengan jadwal pemeliharaan, backup pengaman, dan verifikasi target.
          </p>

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
                  options={productionOptions}
                  placeholder={productionOptions.length === 0 ? 'Belum ada backup terverifikasi' : 'Pilih backup'}
                  disabled={pending || emergencyControl.frozen || productionOptions.length === 0}
                />
              </div>
              <div className="space-y-1">
                <Label>Target pemulihan</Label>
                <p className="rounded-xl bg-[var(--hafta-surface-soft)] px-3 py-2.5 font-mono text-xs text-foreground" aria-live="polite">
                  {emergencyControl.canonicalTarget ?? 'Target belum tersedia dari konfigurasi server'}
                </p>
                <p className="text-xs text-muted-foreground">Identitas target dibaca dari konfigurasi server tervalidasi. Connection string dan credential tidak ditampilkan.</p>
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
                Pengajuan hanya mencatat permintaan dan tidak menjalankan recovery. Untuk drill emergency sandbox, gunakan panel Single Admin Emergency Recovery di bawah setelah semua syarat kelayakan terpenuhi.
              </p>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Anda tidak memiliki izin mengajukan production recovery.
            </p>
          )}
        </section>
      </div>

      <EmergencyRecoveryControl
        {...emergencyControl}
        productionRequests={productionRestores}
        testRestores={testRestores}
      />

      <RecoveryQuarantineOperator state={recoveryQuarantine} />

      <section className="rounded-3xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Riwayat recovery</h2>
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
              const cancellationReason = restore.resultSummary?.cancellationReason;
              const components = restore.resultSummary?.components as {
                database?: { verified?: boolean; tableCount?: number; snapshotEquivalenceVerified?: boolean };
                documents?: { objectCount?: number; totalBytes?: number; complete?: boolean };
                references?: { checkedCount?: number; missingCount?: number };
              } | undefined;
              return (
                <li key={restore.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-mono text-[11px] font-bold text-[var(--hafta-ink)]">{restore.reference}</p>
                        <RestoreStatusBadge status={restore.status} />
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          {restore.kind === 'TEST' ? 'Test restore' : 'Production'}
                        </span>
                        <IntegrityBadge status={restore.backupVerification} />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Backup {restore.backupReference} • diajukan {formatDateTime(restore.requestedAt)} oleh{' '}
                        {restore.requestedByName ?? 'Sistem'}
                      </p>
                      {canApprove && !restore.targetIdentifier ? (
                        <p className="mt-1 text-xs text-muted-foreground">Persetujuan memerlukan identitas target yang tercatat.</p>
                      ) : null}
                      {restore.requestReason ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">{restore.requestReason}</p>
                      ) : null}
                      {restore.errorMessage ? (
                        <p className="mt-1 text-[11px] text-[var(--hafta-red-700)]">{restore.errorMessage}</p>
                      ) : null}
                      {typeof cancellationReason === 'string' ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">Alasan pembatalan: {cancellationReason}</p>
                      ) : null}
                      {restore.resultSummary?.revocation && typeof restore.resultSummary.revocation === 'object' ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {(() => {
                            const revocation = restore.resultSummary.revocation as { actor?: string; reason?: string; revokedAt?: string };
                            return `Persetujuan dicabut${revocation.revokedAt ? ` pada ${formatDateTime(revocation.revokedAt)}` : ''}${revocation.actor ? ` oleh ${revocation.actor}` : ''}: ${revocation.reason ?? 'alasan tidak tersedia'}`;
                          })()}
                        </p>
                      ) : null}
                      {components?.database?.verified ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Database · {formatNumber(components.database.tableCount)} tabel · {' '}
                          {components.database.snapshotEquivalenceVerified ? 'Fingerprint snapshot cocok' : 'Bukti snapshot tidak tersedia'}
                        </p>
                      ) : null}
                      {components?.documents ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Dokumen · {formatNumber(components.documents.objectCount)} objek terverifikasi · {formatBytes(components.documents.totalBytes)}
                        </p>
                      ) : null}
                      {components?.references ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Referensi diperiksa {formatNumber(components.references.checkedCount)} · Hilang {formatNumber(components.references.missingCount)}
                        </p>
                      ) : null}
                      {restore.startedAt && restore.completedAt ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Durasi {formatDuration(new Date(restore.completedAt).getTime() - new Date(restore.startedAt).getTime())}
                        </p>
                      ) : null}
                      {restore.resultSummary?.partial === true ? (
                        <p className="mt-1 text-xs text-muted-foreground">Sebagian komponen diterapkan. Uji keseluruhan gagal.</p>
                      ) : null}
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        Target: {restore.targetIdentifier ?? 'Sesuai runbook'} • Diperbarui{' '}
                        {formatDateTime(restore.status === 'REVOKED'
                          ? (restore.resultSummary?.revocation as { revokedAt?: string } | undefined)?.revokedAt ?? restore.requestedAt
                          : restore.completedAt ?? (restore.status === 'APPROVED' ? restore.approvedAt : null) ?? restore.requestedAt)}
                      </p>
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

      <Dialog open={Boolean(selectedRecovery)} onOpenChange={(open) => { if (!open) setSelectedRecoveryId(null); }}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl flex-col overflow-hidden rounded-3xl p-4 sm:p-5">
          <DialogHeader>
            <DialogTitle>Detail recovery {selectedRecovery?.reference}</DialogTitle>
            <DialogDescription>Data lifecycle dan audit berasal dari catatan recovery yang tersimpan.</DialogDescription>
          </DialogHeader>
          {selectedRecovery ? (
            <Tabs value={recoveryDetailTab} onValueChange={setRecoveryDetailTab} className="min-h-0 flex-1 overflow-hidden">
              <TabsList aria-label="Bagian detail recovery" className="grid h-auto w-full grid-cols-3">
                <TabsTrigger value="summary">Ringkasan</TabsTrigger>
                <TabsTrigger value="lifecycle">Lifecycle</TabsTrigger>
                <TabsTrigger value="audit">Audit</TabsTrigger>
              </TabsList>
              <div className="mt-3 min-h-0 overflow-y-auto pr-1">
                <TabsContent value="summary" className="mt-0 space-y-2 text-xs">
                  <p><strong>Jenis:</strong> {selectedRecovery.kind === 'TEST' ? 'Test restore terisolasi' : 'Recovery produksi'}</p>
                  <p><strong>Status:</strong> {RESTORE_STATUS[selectedRecovery.status]?.label ?? selectedRecovery.status}</p>
                  <p><strong>Backup:</strong> {selectedRecovery.backupReference} · {TYPE_LABEL[selectedRecovery.backupType] ?? selectedRecovery.backupType}</p>
                  <p><strong>Integritas artifact:</strong> {selectedRecovery.backupVerification}</p>
                  <p><strong>Target:</strong> {selectedRecovery.targetIdentifier ?? 'Sesuai runbook'}</p>
                  <p><strong>Alasan awal:</strong> {selectedRecovery.requestReason ?? 'Tidak tersedia'}</p>
                  {selectedRecovery.errorMessage ? <p className="text-[var(--hafta-red-700)]"><strong>Diagnostic:</strong> {selectedRecovery.errorMessage}</p> : null}
                </TabsContent>
                <TabsContent value="lifecycle" className="mt-0 space-y-2 text-xs">
                  <p><strong>Diajukan:</strong> {formatDateTime(selectedRecovery.requestedAt)} · {selectedRecovery.requestedByName ?? 'Sistem'}</p>
                  {selectedRecovery.approvedAt ? <p><strong>Disetujui:</strong> {formatDateTime(selectedRecovery.approvedAt)} · {selectedRecovery.approvedByName ?? 'Aktor tidak tersedia'}</p> : null}
                  {selectedRecovery.startedAt ? <p><strong>Mulai:</strong> {formatDateTime(selectedRecovery.startedAt)}</p> : null}
                  {selectedRecovery.status === 'REVOKED' ? <p><strong>Dicabut:</strong> {formatDateTime((selectedRecovery.resultSummary?.revocation as { revokedAt?: string } | undefined)?.revokedAt ?? null)}</p> : null}
                  {selectedRecovery.completedAt ? <p><strong>Terminal:</strong> {formatDateTime(selectedRecovery.completedAt)} · {RESTORE_STATUS[selectedRecovery.status]?.label ?? selectedRecovery.status}</p> : null}
                  {selectedRecovery.resultSummary?.cancellationReason ? <p><strong>Alasan pembatalan:</strong> {String(selectedRecovery.resultSummary.cancellationReason)}</p> : null}
                  {selectedRecovery.resultSummary?.revocation && typeof selectedRecovery.resultSummary.revocation === 'object' ? <p><strong>Alasan pencabutan:</strong> {String((selectedRecovery.resultSummary.revocation as { reason?: string }).reason ?? 'Tidak tersedia')}</p> : null}
                </TabsContent>
                <TabsContent value="audit" className="mt-0 space-y-2 break-all text-xs">
                  <p><strong>Actor pengaju:</strong> {selectedRecovery.requestedById ?? 'Sistem'}</p>
                  {selectedRecovery.approvedById ? <p><strong>Actor persetujuan:</strong> {selectedRecovery.approvedById}</p> : null}
                  {typeof selectedRecovery.resultSummary?.closedBy === 'string' ? <p><strong>Actor penutupan:</strong> {selectedRecovery.resultSummary.closedBy}</p> : null}
                  <p><strong>Waktu permintaan:</strong> {formatDateTime(selectedRecovery.requestedAt)}</p>
                  {selectedRecovery.approvedAt ? <p><strong>Waktu persetujuan:</strong> {formatDateTime(selectedRecovery.approvedAt)}</p> : null}
                  {selectedRecovery.status === 'REVOKED' ? <p><strong>Waktu pencabutan:</strong> {formatDateTime((selectedRecovery.resultSummary?.revocation as { revokedAt?: string } | undefined)?.revokedAt ?? null)}</p> : null}
                  {selectedRecovery.completedAt ? <p><strong>Waktu terminal:</strong> {formatDateTime(selectedRecovery.completedAt)}</p> : null}
                  {typeof selectedRecovery.resultSummary?.evidenceReference === 'string' ? <p><strong>Referensi bukti penutupan:</strong> {selectedRecovery.resultSummary.evidenceReference}</p> : null}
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
