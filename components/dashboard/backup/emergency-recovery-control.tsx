'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, CheckCircle2, Circle, Copy, LoaderCircle } from 'lucide-react';
import { AppSelect } from '@/components/ui/app-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { OtpInput } from '@/components/ui/otp-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import type { BackupRestoreView } from '@/server/queries/backup';

type ActionReply = { status?: string; grant?: string; expiresAt?: string | null; drillId?: string; reference?: string; code?: string; diagnosticReference?: string };

const errorCopy: Record<string, string> = {
  EMERGENCY_GRANT_EXPIRED: 'Otorisasi telah kedaluwarsa. Minta otorisasi baru; safety backup terverifikasi akan digunakan kembali.',
  EMERGENCY_GRANT_INVALID: 'Otorisasi tidak cocok dengan permintaan atau sesi ini. Jangan mengulang antrean; muat ulang status terlebih dahulu.',
  EMERGENCY_GRANT_OR_EVIDENCE_INVALID: 'Bukti atau binding berubah. Tidak ada antrean baru; periksa status permintaan, freeze, dan safety backup.',
  EMERGENCY_TARGET_UNAVAILABLE: 'Target recovery tidak tersedia atau tidak lolos pemeriksaan isolasi.',
  EMERGENCY_TARGET_MISMATCH: 'Target yang dipilih tidak cocok dengan target sandbox yang telah diizinkan.',
  EMERGENCY_BACKUP_NOT_VERIFIABLE: 'Manifest atau snapshot backup belum dapat diverifikasi.',
  EMERGENCY_UNAVAILABLE: 'Layanan tidak dapat menyelesaikan tahap ini. Periksa diagnostic reference dan status sebelum mencoba ulang.',
};

export function createEmergencyIncidentReference(date: Date, identifier: string) {
  return `DRILL-${date.toISOString().slice(0, 10).replaceAll('-', '')}-${identifier.slice(0, 8).toUpperCase()}`;
}

export function EmergencyRecoveryControl({
  enabled,
  frozen,
  stateUnavailable,
  overrideActive,
  generation,
  freezeRequestId,
  freezeIncident,
  activeSuperAdmins,
  canonicalTarget,
  ownerAuthorizationConfigured,
  safetyBackups,
  productionRequests,
  testRestores,
}: {
  enabled: boolean;
  frozen: boolean;
  stateUnavailable: boolean;
  overrideActive: boolean;
  generation: number | null;
  freezeRequestId: string | null;
  freezeIncident: string | null;
  activeSuperAdmins: number;
  canonicalTarget: string | null;
  ownerAuthorizationConfigured: boolean;
  safetyBackups: { restoreId: string; reference: string; status: string; verificationStatus: string }[];
  productionRequests: BackupRestoreView[];
  testRestores: BackupRestoreView[];
}) {
  const { showToast } = useToast();
  const router = useRouter();
  const [requestId, setRequestId] = useState('');
  const [reason, setReason] = useState('');
  const [acceptRpoException, setAcceptRpoException] = useState(false);
  const [rollbackPlan, setRollbackPlan] = useState('');
  const [releaseReason, setReleaseReason] = useState('');
  const [dataLoss, setDataLoss] = useState('0');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [outcomeEvidence, setOutcomeEvidence] = useState('');
  const [grant, setGrant] = useState('');
  const [grantExpiresAt, setGrantExpiresAt] = useState<string | null>(null);
  const [clock, setClock] = useState(0);
  const [drillId, setDrillId] = useState('');
  const [reference, setReference] = useState('');
  const [incidentCopied, setIncidentCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'ACTIVATE_FREEZE' | 'RELEASE_FREEZE' | 'ISSUE' | 'QUEUE_DRILL' | 'CONSUME' | 'CLOSE' | null>(null);
  // Once frozen, the database binding is authoritative and cannot be
  // overridden by stale/local selection state.
  const latestPersistedEmergency = productionRequests.find((item) =>
    ['CANCELLED', 'FAILED'].includes(item.status) &&
    ['ABORTED', 'ROLLED_BACK'].includes(String(item.resultSummary?.outcome)),
  );
  const selectedRequestId = frozen && freezeRequestId
    ? freezeRequestId
    : requestId || freezeRequestId || latestPersistedEmergency?.id || '';
  const request = productionRequests.find((item) => item.id === selectedRequestId);
  const incident = freezeIncident ?? (request ? createEmergencyIncidentReference(new Date(request.requestedAt), request.id) : '');
  const safety = safetyBackups.find((item) => item.restoreId === selectedRequestId);
  const drill = testRestores.find((item) => item.id === drillId || item.resultSummary?.emergencyRequestId === selectedRequestId);
  const drillCompleted = drill?.status === 'COMPLETED';
  const emergencyAuthorized = request?.status === 'APPROVED' && request.resultSummary?.authorizationMode === 'SINGLE_ADMIN_EMERGENCY';
  const emergencyValidated = request?.resultSummary?.authorizationMode === 'SINGLE_ADMIN_EMERGENCY';
  const terminalOutcome = ['CANCELLED', 'FAILED'].includes(request?.status ?? '') &&
    ['ABORTED', 'ROLLED_BACK'].includes(String(request?.resultSummary?.outcome ?? ''));
  const persistedLifecycle = emergencyAuthorized || terminalOutcome;
  const persistedReason = typeof request?.resultSummary?.reason === 'string'
    ? request.resultSummary.reason : request?.requestReason ?? '';
  const persistedRollbackPlan = typeof request?.resultSummary?.rollbackPlan === 'string'
    ? request.resultSummary.rollbackPlan : '';
  const effectiveReason = persistedLifecycle ? persistedReason : reason;
  const effectiveRollbackPlan = persistedLifecycle ? persistedRollbackPlan : rollbackPlan;
  const effectiveDataLoss = typeof request?.resultSummary?.estimatedDataLossMinutes === 'number'
    ? String(request.resultSummary.estimatedDataLossMinutes) : dataLoss;
  const grantExpired = grantExpiresAt !== null && Date.parse(grantExpiresAt) <= clock;
  const remainingSeconds = grantExpiresAt ? Math.max(0, Math.ceil((Date.parse(grantExpiresAt) - clock) / 1000)) : null;
  useEffect(() => {
    if (!grantExpiresAt) return;
    const refreshClock = () => setClock(Date.now());
    refreshClock();
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (Date.parse(grantExpiresAt) <= now) {
        setGrant('');
        setGrantExpiresAt(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [grantExpiresAt]);
  const boundReady = enabled && frozen && !stateUnavailable && activeSuperAdmins === 1 && Boolean(canonicalTarget) &&
    Boolean(request && request.backupVerification === 'VERIFIED') &&
    /^[A-Za-z0-9-]{8,80}$/.test(incident);
  const formReady = boundReady && effectiveReason.trim().length >= 20 && effectiveRollbackPlan.trim().length >= 20 &&
    Number.isInteger(Number(effectiveDataLoss)) && Number(effectiveDataLoss) >= 0 && Number(effectiveDataLoss) <= 5_256_000;
  const ready = formReady && request?.status === 'REQUESTED';
  const closeReady = boundReady && formReady && emergencyAuthorized;
  const safetyVerified = safety?.status === 'COMPLETED' && safety.verificationStatus === 'VERIFIED';
  const activateReady = enabled && !frozen && !stateUnavailable && activeSuperAdmins === 1 && Boolean(canonicalTarget) &&
    Boolean(request?.status === 'REQUESTED') && /^[A-Za-z0-9-]{8,80}$/.test(incident) && reason.trim().length >= 20;
  const releaseReady = enabled && frozen && !stateUnavailable && activeSuperAdmins === 1 &&
    Boolean(request && (request.status === 'CANCELLED' || request.status === 'FAILED') &&
      ['ABORTED', 'ROLLED_BACK'].includes(String(request.resultSummary?.outcome))) &&
    Boolean(freezeRequestId === selectedRequestId) && releaseReason.trim().length >= 20;

  async function invoke(action: 'ACTIVATE_FREEZE' | 'RELEASE_FREEZE' | 'ISSUE' | 'QUEUE_DRILL' | 'CONSUME' | 'CLOSE') {
    if (!request || !canonicalTarget || busy) return;
    setBusy(true);
    setBusyAction(action);
    try {
      if (action === 'ACTIVATE_FREEZE' || action === 'RELEASE_FREEZE') {
        const response = await fetch('/api/backup/recovery-freeze', {
          method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', cache: 'no-store',
          body: JSON.stringify({ action: action === 'ACTIVATE_FREEZE' ? 'ACTIVATE' : 'RELEASE',
            requestId: request.id, incident: incident.trim(),
            reason: action === 'ACTIVATE_FREEZE' ? reason.trim() : releaseReason.trim(), password, code,
            ...(action === 'ACTIVATE_FREEZE' ? { acceptRpoException } : {}) }),
        });
        const result = await response.json() as ActionReply;
        if (!response.ok) throw new Error(result.code ?? 'RECOVERY_FREEZE_UNAVAILABLE');
        showToast('success', action === 'ACTIVATE_FREEZE'
          ? 'Write Freeze terpusat aktif. Pastikan writer sudah didrain sebelum operasi emergency.'
          : 'Write Freeze dilepas setelah request emergency ditutup tanpa cutover.');
        router.refresh();
        return;
      }
      const body: Record<string, unknown> = {
        action,
        restoreId: request.id,
        backup: request.backupReference,
        target: canonicalTarget,
        rollbackPlan: effectiveRollbackPlan.trim(),
        reason: effectiveReason.trim(),
        estimatedDataLossMinutes: Number(effectiveDataLoss),
        incident: incident.trim(),
      };
      if (action === 'ISSUE' || action === 'CLOSE') {
        body.password = password;
        body.code = code;
      } else {
        body.grant = grant;
        if (action === 'CONSUME') body.drillId = drill?.id ?? drillId;
      }
      if (action === 'CLOSE') {
        body.outcome = 'ABORTED';
        body.outcomeEvidence = outcomeEvidence.trim();
      }
      const response = await fetch('/api/backup/emergency', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify(body),
      });
      const result = await response.json() as ActionReply;
      if (!response.ok) throw new Error(result.diagnosticReference
        ? `${result.code ?? 'EMERGENCY_UNAVAILABLE'}:${result.diagnosticReference}`
        : result.code ?? 'EMERGENCY_UNAVAILABLE');
      if (result.grant) {
        const expiresAt = result.expiresAt;
        if (!expiresAt || !Number.isFinite(Date.parse(expiresAt))) {
          throw new Error('EMERGENCY_GRANT_EXPIRY_UNAVAILABLE');
        }
        setGrant(result.grant);
        setGrantExpiresAt(expiresAt);
      }
      if (result.drillId) setDrillId(result.drillId);
      if (result.reference) setReference(result.reference);
      showToast('success', result.status === 'SAFETY_BACKUP_QUEUED'
        ? 'Safety backup diantrekan; tunggu status VERIFIED sebelum uji.'
        : result.status === 'EMERGENCY_GRANT_RENEWED'
          ? 'Otorisasi diperbarui. Safety backup yang sudah terverifikasi tetap digunakan.'
        : result.status === 'EMERGENCY_DRILL_QUEUED'
          ? `Test Restore ${result.reference} diantrekan ke target sandbox.`
          : result.status === 'MANUAL_OUTCOME_RECORDED'
            ? 'Permintaan emergency ditutup tanpa cutover.'
            : 'Tahap otorisasi emergency dicatat.');
      router.refresh();
    } catch (error) {
      const code = error instanceof Error ? error.message : 'EMERGENCY_UNAVAILABLE';
      const responseCode = code.split(':')[0] ?? code;
      const diagnostic = code.includes(':') ? code.slice(code.indexOf(':') + 1) : '';
      showToast('error', `${errorCopy[responseCode] ?? `Operasi ditolak (${responseCode}). Periksa kelayakan dan audit sebelum mencoba ulang.`}${diagnostic ? ` Diagnostic: ${diagnostic}` : ''}`);
    } finally {
      setPassword('');
      setCode('');
      setBusyAction(null);
      setBusy(false);
    }
  }

  async function copyIncidentReference() {
    if (!incident) return;
    try {
      await navigator.clipboard.writeText(incident);
      setIncidentCopied(true);
      showToast('success', 'Incident reference disalin.');
      window.setTimeout(() => setIncidentCopied(false), 2000);
    } catch {
      showToast('error', 'Incident reference tidak dapat disalin dari browser ini.');
    }
  }

  return (
    <section className="overflow-hidden rounded-3xl border border-amber-300 bg-card p-4">
      <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Single Admin Emergency Recovery</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Jalur ini hanya tersedia saat kebijakan emergency aktif, Write Freeze aktif, target terkonfigurasi, dan tepat satu Super Admin aktif. Test Restore hanya menulis ke target terisolasi; tidak melakukan cutover.
      </p>
      <p className="mt-2 text-xs text-muted-foreground" role="status">
        Freeze pusat: {stateUnavailable ? 'STATE UNAVAILABLE — fail closed' : frozen ? `ACTIVE · generation ${generation}` : 'DISABLED'}.
        {overrideActive ? ' Environment safety override aktif; override tidak dapat melepas freeze pusat.' : ''}
      </p>
      {!enabled || stateUnavailable || !canonicalTarget || activeSuperAdmins !== 1 ? (
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-950" role="status">
          Tidak eligible: kebijakan {enabled ? 'aktif' : 'nonaktif'}, owner authorization {ownerAuthorizationConfigured ? 'tersedia' : 'tidak tersedia'}, state pusat {stateUnavailable ? 'tidak tersedia' : 'tersedia'}, Super Admin aktif {activeSuperAdmins}, target {canonicalTarget ? 'terkonfigurasi' : 'belum tersedia'}.
        </p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {frozen && freezeRequestId ? (
            <p className="rounded-xl bg-[var(--hafta-surface-soft)] p-3 text-xs sm:col-span-2" role="status">
              Permintaan terikat pada Write Freeze: {request?.reference ?? 'memuat permintaan'} · {request?.backupReference ?? 'recovery point'}.
            </p>
          ) : (
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="emergency-request">Permintaan insiden</Label>
              <AppSelect id="emergency-request" value={selectedRequestId} onChange={setRequestId}
                options={productionRequests.filter((item) =>
                  (item.status === 'REQUESTED' && item.backupVerification === 'VERIFIED') ||
                  (['CANCELLED', 'FAILED'].includes(item.status) && ['ABORTED', 'ROLLED_BACK'].includes(String(item.resultSummary?.outcome))),
                ).map((item) => ({ value: item.id, label: `${item.reference} · ${item.backupReference}${['CANCELLED', 'FAILED'].includes(item.status) ? ' · ditutup' : ''}` }))}
                placeholder="Pilih permintaan yang belum dijalankan" />
            </div>
          )}
          {request ? <p className="text-xs text-muted-foreground sm:col-span-2">
            Safety backup: {safety ? `${safety.reference} · ${safety.status} / ${safety.verificationStatus}` : 'belum dibuat'}.
            {' '}{safetyVerified ? 'Siap digunakan oleh Test Restore.' : 'Test Restore menunggu status COMPLETED/VERIFIED.'}
          </p> : null}
          {!frozen ? <>
            <div className="space-y-1"><Label htmlFor="emergency-freeze-password">Konfirmasi password</Label><Input id="emergency-freeze-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></div>
            <OtpInput id="emergency-freeze-otp" label="Masukkan kode OTP terbaru" value={code} onChange={setCode} />
          </> : null}
          {!frozen ? <Button type="button" disabled={!activateReady || busy || !password || code.length !== 6}
            onClick={() => void invoke('ACTIVATE_FREEZE')} className="sm:col-span-2">
            Aktifkan Write Freeze terpusat
          </Button> : null}
          <div className="space-y-1">
              <Label htmlFor="emergency-incident">Incident reference</Label>
            <div className="flex gap-2">
              <Input id="emergency-incident" value={incident} readOnly maxLength={80} aria-describedby="emergency-incident-help" />
              <Button type="button" variant="outline" size="icon" aria-label="Salin incident reference" onClick={() => void copyIncidentReference()} disabled={!incident}>
                {incidentCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              </Button>
            </div>
            <p id="emergency-incident-help" className="text-xs text-muted-foreground">Dibuat otomatis dan terikat pada permintaan; tidak dapat diubah.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="emergency-loss">Estimasi kehilangan data (menit)</Label>
            <NumberInput id="emergency-loss" min={0} max={5_256_000} value={effectiveDataLoss}
              readOnly={persistedLifecycle} onChange={(event) => setDataLoss(event.target.value.replace(/\D/g, '').slice(0, 7))} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="emergency-reason">Alasan insiden{persistedLifecycle ? '' : ' (minimal 20 karakter)'}</Label>
            <Textarea id="emergency-reason" value={persistedLifecycle ? persistedReason : reason}
              readOnly={persistedLifecycle} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={4} className="min-h-32" />
          </div>
          {!frozen ? <label className="flex items-start gap-2 text-xs text-muted-foreground sm:col-span-2">
            <input type="checkbox" checked={acceptRpoException} onChange={(event) => setAcceptRpoException(event.target.checked)} />
            Saya mengotorisasi pengecualian RPO untuk pemulihan darurat jika recovery point lebih lama dari target. Keputusan dan umur backup akan diaudit.
          </label> : null}
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="emergency-rollback">Rencana rollback{persistedLifecycle ? '' : ' (minimal 20 karakter)'}</Label>
            <Textarea id="emergency-rollback" value={persistedLifecycle ? persistedRollbackPlan : rollbackPlan}
              readOnly={persistedLifecycle} onChange={(event) => setRollbackPlan(event.target.value)} maxLength={1000} rows={4} className="min-h-32" />
          </div>
          {reference || drill ? <p className="text-xs sm:col-span-2" role="status">Test Restore: {drill?.reference ?? reference}{drill ? ` · ${drill.status}` : drillId ? ` · ${drillId} (menunggu sinkronisasi)` : ''}</p> : null}
          {request?.status === 'APPROVED' ? (
            <div className="grid w-full gap-2 sm:col-span-2 sm:grid-cols-2">
              <p className="text-xs text-muted-foreground sm:col-span-2" role="status">Permintaan telah disetujui. Test Restore tidak dapat diantrekan kembali; penutupan hanya mencatat ABORTED tanpa cutover.</p>
              <div className="space-y-1"><Label htmlFor="emergency-close-password">Konfirmasi password</Label><Input id="emergency-close-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></div>
              <OtpInput id="emergency-close-otp" label="Masukkan kode OTP" value={code} onChange={setCode} />
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="emergency-outcome-evidence">Referensi bukti penutupan</Label><Input id="emergency-outcome-evidence" value={outcomeEvidence} onChange={(event) => setOutcomeEvidence(event.target.value)} minLength={8} maxLength={80} /></div>
              <Button type="button" variant="outline" disabled={!closeReady || busy || !password || code.length !== 6 || !/^[A-Za-z0-9-]{8,80}$/.test(outcomeEvidence.trim())} onClick={() => void invoke('CLOSE')} className="sm:col-span-2">Tutup sebagai ABORTED — tanpa cutover</Button>
            </div>
          ) : request && terminalOutcome && frozen ? (
            <div className="grid w-full gap-2 sm:col-span-2 sm:grid-cols-2">
              <p className="text-xs text-muted-foreground sm:col-span-2" role="status">Insiden ditutup: {String(request.resultSummary?.outcome)}. Write Freeze tetap aktif sampai dilepas secara terautentikasi.</p>
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="emergency-release-reason">Alasan pelepasan Write Freeze</Label><Textarea id="emergency-release-reason" value={releaseReason} onChange={(event) => setReleaseReason(event.target.value)} minLength={20} maxLength={1000} rows={4} className="min-h-32" /></div>
              <div className="space-y-1"><Label htmlFor="emergency-release-password">Konfirmasi password</Label><Input id="emergency-release-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></div>
              <OtpInput id="emergency-release-otp" label="Masukkan kode OTP" value={code} onChange={setCode} />
              <Button type="button" variant="outline" disabled={!releaseReady || busy || !password || code.length !== 6} onClick={() => void invoke('RELEASE_FREEZE')} className="sm:col-span-2">Lepas Write Freeze</Button>
            </div>
          ) : request && request.status === 'REQUESTED' && (!grant || grantExpired) ? (
            <>
              <div className="space-y-1"><Label htmlFor="emergency-password">Konfirmasi password</Label><Input id="emergency-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></div>
              <div className="space-y-1"><OtpInput id="emergency-totp" label="Masukkan kode OTP" value={code} onChange={setCode} /><p id="emergency-otp-help" className="text-xs text-muted-foreground">Kode 6 digit terbaru dari authenticator.</p></div>
              <Button type="button" disabled={!ready || busy || !password || code.length !== 6} onClick={() => void invoke('ISSUE')} className="sm:col-span-2">{busy ? 'Memproses…' : 'Otorisasi emergency'}</Button>
            </>
          ) : request && request.status === 'REQUESTED' && grant && !grantExpired ? (
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <p className="w-full text-xs text-muted-foreground" role="status">Grant berlaku sampai {grantExpiresAt ? new Date(grantExpiresAt).toLocaleString('id-ID') : 'waktu tidak tersedia'}{remainingSeconds !== null ? ` · sisa ${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}` : ''}.</p>
              <Button type="button" disabled={!ready || !safetyVerified || busy || Boolean(drill || drillId)} onClick={() => void invoke('QUEUE_DRILL')}>Antrekan Test Restore terisolasi</Button>
              <Button type="button" variant="outline" disabled={!ready || busy || !drillCompleted} onClick={() => void invoke('CONSUME')}>Validasi hasil dan catat otorisasi</Button>
              <p className="text-[11px] text-muted-foreground">Jangan membagikan password atau OTP. {safetyVerified ? 'Safety backup sudah COMPLETED/VERIFIED; Test Restore dapat diantrekan.' : safety ? `Safety backup ${safety.reference}: ${safety.status} / ${safety.verificationStatus}; antrean menunggu VERIFIED.` : 'Safety backup belum dibuat; antrean menunggu backup terverifikasi.'} Hasil drill harus selesai sebelum validasi atau penutupan.</p>
            </div>
          ) : request && terminalOutcome ? (
            <p className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-950 sm:col-span-2" role="status">
              Insiden ditutup: {String(request.resultSummary?.outcome)}. Write Freeze telah dilepas.
            </p>
          ) : null}
          <ol aria-label="Tahapan pemulihan" className="grid w-full gap-2 rounded-2xl bg-[var(--hafta-surface-soft)] p-3 text-xs sm:col-span-2 sm:grid-cols-2">
            {[
              ['Permintaan tercatat', Boolean(request)],
              ['Write Freeze aktif', frozen && freezeRequestId === selectedRequestId],
              ['Safety backup terverifikasi', safetyVerified],
              ['Test Restore selesai', Boolean(drillCompleted)],
              ['Validasi emergency tercatat', emergencyValidated],
              ['Insiden ditutup', terminalOutcome],
              ['Write Freeze dilepas', terminalOutcome && !frozen],
          ].map(([label, complete], index) => {
            const activeIndex = busyAction === 'ACTIVATE_FREEZE' || busyAction === 'RELEASE_FREEZE' ? 1
              : busyAction === 'ISSUE' ? 2 : busyAction === 'QUEUE_DRILL' ? 3 : busyAction === 'CONSUME' || busyAction === 'CLOSE' ? 4 : -1;
            const active = busy && index === activeIndex;
            return <li key={String(label)} className="flex items-center gap-2">
              {complete ? <CheckCircle2 aria-hidden="true" className="size-4 text-emerald-600" /> : active ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-amber-600" /> : <Circle aria-hidden="true" className="size-4 text-muted-foreground" />}
              <span>{String(label)} · {complete ? 'Selesai' : active ? 'Sedang diproses' : 'Menunggu'}</span>
            </li>;
          })}
          </ol>
        </div>
      )}
    </section>
  );
}
