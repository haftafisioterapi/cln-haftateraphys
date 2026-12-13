'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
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
import { decideRestoreAction, requestRestoreAction } from '@/server/actions/backup';
import type { BackupJobView, BackupOverview, BackupRestoreView } from '@/server/queries/backup';
import { formatDateTime, formatRelative } from './backup-format';
import { IntegrityBadge, ReadinessBadge, StatusBadge, TYPE_LABEL, type StatusTone } from './backup-status-badge';
import type { BackupPermissions } from './types';
import { Button } from '@/components/ui/button';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Label } from '@/components/ui/label';

const RESTORE_STATUS: Record<string, { label: string; tone: StatusTone }> = {
  REQUESTED: { label: 'Diajukan', tone: 'warning' },
  APPROVED: { label: 'Disetujui', tone: 'info' },
  REJECTED: { label: 'Ditolak', tone: 'neutral' },
  RUNNING: { label: 'Berjalan', tone: 'info' },
  COMPLETED: { label: 'Selesai', tone: 'success' },
  FAILED: { label: 'Gagal', tone: 'danger' },
  CANCELLED: { label: 'Dibatalkan', tone: 'neutral' },
};

function RestoreStatusBadge({ status }: { status: string }) {
  const config = RESTORE_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <StatusBadge tone={config.tone}>{config.label}</StatusBadge>;
}

export function BackupRecoveryPanel({
  overview,
  restores,
  verifiedBackups,
  permissions,
  testRestoreEnabled,
  currentUserId,
}: {
  overview: BackupOverview;
  restores: BackupRestoreView[];
  verifiedBackups: BackupJobView[];
  permissions: BackupPermissions;
  testRestoreEnabled: boolean;
  currentUserId: string;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [testBackupId, setTestBackupId] = useState('');
  const [testReason, setTestReason] = useState('');
  const [productionBackupId, setProductionBackupId] = useState('');
  const [productionReason, setProductionReason] = useState('');
  const [decision, setDecision] = useState<{ restore: BackupRestoreView; kind: 'APPROVE' | 'REJECT' } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');

  const testOptions = useMemo(
    () =>
      verifiedBackups
        .filter((job) => job.type !== 'DOCUMENTS')
        .map((job) => ({
          value: job.id,
          label: `${job.reference} • ${TYPE_LABEL[job.type] ?? job.type} • ${formatDateTime(job.completedAt)}`,
        })),
    [verifiedBackups],
  );
  const productionOptions = useMemo(
    () =>
      verifiedBackups.map((job) => ({
        value: job.id,
        label: `${job.reference} • ${TYPE_LABEL[job.type] ?? job.type} • ${formatDateTime(job.completedAt)}`,
      })),
    [verifiedBackups],
  );

  function submitTestRestore() {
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
      showToast('success', decision.kind === 'APPROVE' ? 'Recovery disetujui.' : 'Recovery ditolak.');
      setDecision(null);
      setDecisionReason('');
      router.refresh();
    });
  }

  const testRestores = restores.filter((restore) => restore.kind === 'TEST');
  const productionRestores = restores.filter((restore) => restore.kind === 'PRODUCTION');
  const pendingApprovals = productionRestores.filter(
    (restore) => restore.status === 'REQUESTED' && restore.requestedByName !== null,
  );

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
            ? `${formatDateTime(overview.testRestore.lastCompletedAt)} (${formatRelative(overview.testRestore.lastCompletedAt, overview.generatedAtMs)})`
            : 'belum pernah'}
          . Status: {overview.testRestore.lastStatus ?? 'tidak tersedia'}.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-3xl border border-border bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
            <DatabaseZap className="h-4 w-4" aria-hidden="true" /> Test restore terisolasi
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Restore ke database Neon terpisah. Tidak mengirim email/WhatsApp, tidak menjalankan webhook, dan tidak
            menyentuh production. Aplikasi memverifikasi tabel kritis, constraint, sequence, dan jumlah user.
          </p>

          {!testRestoreEnabled ? (
            <div className="mt-3 flex items-start gap-2 rounded-2xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] p-3 text-[11px] leading-relaxed text-[var(--hafta-700)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>
                Uji pemulihan belum diaktifkan. Diperlukan target database terisolasi.
              </p>
            </div>
          ) : null}

          {permissions.restoreTest ? (
            <div className="mt-3 space-y-2">
              <div className="space-y-1">
                <Label htmlFor="test-restore-backup">Backup terverifikasi</Label>
                <AppSelect
                  id="test-restore-backup"
                  value={testBackupId}
                  onChange={setTestBackupId}
                  options={testOptions}
                  placeholder={testOptions.length === 0 ? 'Belum ada backup database terverifikasi' : 'Pilih backup'}
                  disabled={!testRestoreEnabled || testOptions.length === 0 || pending}
                  emptyMessage="Belum ada backup database atau sistem lengkap yang terverifikasi."
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="test-restore-reason" className="text-[11px] font-semibold text-muted-foreground">
                  Alasan / tujuan drill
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
                onClick={submitTestRestore}
                disabled={!testRestoreEnabled || pending || !testBackupId || testReason.trim().length < 10}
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
                  disabled={pending || productionOptions.length === 0}
                />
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
                disabled={pending || !productionBackupId || productionReason.trim().length < 10}
                variant="outline"
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Ajukan pemulihan
              </Button>
              <p className="text-[10px] text-muted-foreground">
                Approval wajib dari Superadmin lain. Bila hanya ada satu Superadmin, minta compensating control dan
                emergency procedure tertulis; sistem tidak menghapus syarat approval secara diam-diam.
              </p>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Anda tidak memiliki izin mengajukan production recovery.
            </p>
          )}
        </section>
      </div>

      <section className="rounded-3xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Riwayat recovery</h2>
          <p className="text-[11px] text-muted-foreground">
            {pendingApprovals.length} menunggu approval • {testRestores.length} test restore
          </p>
        </div>

        {restores.length === 0 ? (
          <div className="mt-3 flex min-h-36 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-[var(--hafta-surface-soft)] p-5 text-center">
            <p className="text-sm font-bold text-[var(--hafta-ink)]">Belum ada recovery</p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Mulai dengan test restore terisolasi setelah ada backup terverifikasi.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--hafta-line)]">
            {restores.map((restore) => {
              const canApprove =
                permissions.restoreApprove &&
                restore.kind === 'PRODUCTION' &&
                restore.status === 'REQUESTED' &&
                restore.requestedById !== currentUserId;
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
                      {restore.requestReason ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">{restore.requestReason}</p>
                      ) : null}
                      {restore.errorMessage ? (
                        <p className="mt-1 text-[11px] text-[var(--hafta-red-700)]">{restore.errorMessage}</p>
                      ) : null}
                      {restore.resultSummary ? (
                        <p className="mt-1 text-[11px] text-[var(--hafta-grn-700)]">
                          Verifikasi target selesai. Hasil teknis tersimpan pada detail job.
                        </p>
                      ) : null}
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        Target: {restore.targetIdentifier ?? 'Sesuai runbook'} • Diperbarui{' '}
                        {formatDateTime(restore.completedAt ?? restore.approvedAt ?? restore.requestedAt)}
                      </p>
                    </div>
                    {canApprove ? (
                      <div className="flex shrink-0 gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          className="border-[var(--hafta-grn-300)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)] hover:bg-[var(--hafta-grn-100)]"
                          onClick={() => setDecision({ restore, kind: 'APPROVE' })}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                        </Button>
                        <Button
                          type="button"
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
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog open={Boolean(decision)} onOpenChange={(open) => (!open ? setDecision(null) : null)}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[var(--hafta-ink)]">
              {decision?.kind === 'APPROVE' ? 'Setujui production recovery?' : 'Tolak permintaan recovery?'}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Approval tidak mengeksekusi restore. Eksekusi tetap memerlukan runbook, maintenance window, safety backup,
              re-authentication, dan verifikasi target terisolasi.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor="decision-reason" className="text-[11px] font-semibold text-muted-foreground">
              Catatan (wajib untuk penolakan)
            </label>
            <Textarea
              id="decision-reason"
              value={decisionReason}
              onChange={(event) => setDecisionReason(event.target.value)}
              rows={3}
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
              disabled={pending || (decision?.kind === 'REJECT' && decisionReason.trim().length < 5)}
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {decision?.kind === 'APPROVE' ? 'Setujui' : 'Tolak'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
