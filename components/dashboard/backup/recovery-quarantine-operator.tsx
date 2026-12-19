'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { OtpInput } from '@/components/ui/otp-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type RecoveryQuarantineView = {
  status: 'ACTIVE' | 'UNAVAILABLE' | 'DISABLED';
  operationReference: string;
  restoreId: string;
  backupReference: string;
  databaseIdentity: string;
  r2Identity: string;
  phase: string;
  releaseState: 'PENDING' | 'COMPLETED' | null;
  writerContainmentReference: string | null;
  validatedAt: string | null;
  recoveryPointAt?: string | null;
  recoveryPurpose?: 'PLANNED_CUTOVER' | 'EMERGENCY_DISASTER_RECOVERY' | null;
  rpoExceptionRequired?: boolean;
};

const errors: Record<string, string> = {
  RECOVERY_VALIDATION_OPERATIONAL_STATE_FAILED: 'Masih ada proses, jadwal, sesi, atau freeze yang menghalangi validasi.',
  RECOVERY_VALIDATION_DOCUMENT_CHECKSUM_MISMATCH: 'Checksum atau ukuran dokumen tidak cocok dengan metadata snapshot.',
  RECOVERY_VALIDATION_DOCUMENT_MIME_MISMATCH: 'Content-Type objek berbeda dari metadata dokumen.',
  RECOVERY_VALIDATION_OBJECT_REFERENCE_MISMATCH: 'Ada objek hilang atau objek tanpa metadata dokumen.',
  RECOVERY_RELEASE_READINESS_NOT_VERIFIED: 'Bukti validasi tidak lengkap atau tidak terikat pada snapshot dan target ini. Jalankan validasi operator lagi jika release belum dimulai.',
  RECOVERY_RELEASE_OPERATIONAL_STATE_NOT_SAFE: 'Ada job, lease, jadwal, grant, atau side effect yang belum aman.',
  RECOVERY_RELEASE_AUTHENTICATION_REPLAY_OR_STALE: 'Sesi atau OTP sudah digunakan atau tidak lagi berlaku. Masuk ulang dan gunakan OTP baru.',
  RECOVERY_RELEASE_TARGET_MISMATCH: 'Identitas target runtime tidak sama dengan target quarantine.',
  RECOVERY_RELEASE_QUARANTINE_NOT_READY: 'Marker file dan database tidak berada pada tahap release yang dapat dilanjutkan.',
};

async function readError(response: Response) {
  const body = await response.json().catch(() => null) as { code?: string } | null;
  return (body?.code && errors[body.code]) || 'Operasi ditolak oleh safety guard. Periksa tahap, identitas target, dan audit status.';
}

export function RecoveryQuarantineOperator({ state }: { state: RecoveryQuarantineView | null }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [writerReference, setWriterReference] = useState(state?.writerContainmentReference ?? '');
  const [writerConfirmed, setWriterConfirmed] = useState(false);
  const [applicationConfirmed, setApplicationConfirmed] = useState(false);
  const [acceptEmergencyRpoException, setAcceptEmergencyRpoException] = useState(false);
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [ready, setReady] = useState(Boolean(state?.writerContainmentReference && state.validatedAt));

  if (!state || state.status === 'DISABLED') return null;
  const canValidate = state.status === 'ACTIVE' && state.releaseState === null && writerConfirmed &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{7,119}$/.test(writerReference.trim());
  const validatedAt = state.validatedAt ? Date.parse(state.validatedAt) : Number.NaN;
  const readinessValid = Number.isFinite(validatedAt);
  const canRelease = ready && readinessValid && writerConfirmed && applicationConfirmed &&
    reason.trim().length >= 20 && password.length > 0 && /^\d{6}$/.test(code);
  const formatDate = (value: string | null) => value ? new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : 'belum tersedia';

  async function validateOperator() {
    setMessage(null);
    startTransition(async () => {
      const response = await fetch('/api/backup/recovery-quarantine/validate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ writerContainmentConfirmed: true, writerContainmentReference: writerReference.trim() }),
      });
      if (!response.ok) {
        setMessage(await readError(response));
        return;
      }
      setReady(true);
      router.refresh();
    });
  }

  async function releaseQuarantine(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state) return;
    setMessage(null);
    const submittedPassword = password;
    const submittedCode = code;
    setPassword('');
    setCode('');
    startTransition(async () => {
      const response = await fetch('/api/backup/recovery-quarantine/release', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationReference: state.operationReference, restoreId: state.restoreId,
          backupReference: state.backupReference, databaseIdentity: state.databaseIdentity,
          r2Identity: state.r2Identity, writerContainmentReference: writerReference.trim(),
          writerContainmentConfirmed: true, applicationChecksConfirmed: true,
          acceptEmergencyRpoException,
          reason: reason.trim(), password: submittedPassword, code: submittedCode,
        }),
      });
      if (!response.ok) {
        setMessage(await readError(response));
        return;
      }
      setReady(false);
      setReason('');
      setWriterConfirmed(false);
      setApplicationConfirmed(false);
      router.refresh();
    });
  }

  return (
    <section className="space-y-4 rounded-3xl border border-warning/50 bg-card p-4 sm:p-5" aria-labelledby="recovery-quarantine-title">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-warning/10 p-2 text-warning"><ShieldCheck className="size-5" aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <h2 id="recovery-quarantine-title" className="text-sm font-bold text-[var(--hafta-ink)]">Validasi operator pemulihan</h2>
          <p className="mt-1 text-xs text-muted-foreground">Quarantine tetap menahan trafik umum. Halaman dan unduhan pasien hanya dapat dibuka dengan sesi Super Admin serta otorisasi dokumen normal.</p>
        </div>
      </div>

      <dl className="grid gap-2 rounded-2xl bg-[var(--hafta-surface-soft)] p-3 text-xs sm:grid-cols-2">
        <div><dt className="text-muted-foreground">Operasi</dt><dd className="break-all font-semibold">{state.operationReference}</dd></div>
        <div><dt className="text-muted-foreground">Backup / restore</dt><dd className="break-all font-semibold">{state.backupReference} / {state.restoreId}</dd></div>
        <div><dt className="text-muted-foreground">Target database</dt><dd className="break-all font-mono">{state.databaseIdentity}</dd></div>
        <div><dt className="text-muted-foreground">Target R2</dt><dd className="break-all font-mono">{state.r2Identity}</dd></div>
        <div><dt className="text-muted-foreground">Tahap / state release</dt><dd className="font-semibold">{state.phase} / {state.releaseState ?? 'belum dimulai'}</dd></div>
        <div><dt className="text-muted-foreground">Validasi terakhir</dt><dd className="font-semibold">{formatDate(state.validatedAt)}</dd></div>
        <div><dt className="text-muted-foreground">Recovery point / RPO</dt><dd className="font-semibold">{formatDate(state.recoveryPointAt ?? null)} / {state.recoveryPurpose ?? 'metadata tidak tersedia'}</dd></div>
      </dl>

      {state.status === 'UNAVAILABLE' ? (
        <Alert variant="warning"><AlertTriangle className="size-4" /><AlertTitle>Quarantine belum konsisten</AlertTitle>
          <AlertDescription>Kontrol tetap tertutup. Cocokkan marker file dan database sebelum meneruskan release.</AlertDescription>
        </Alert>
      ) : null}

      {state.releaseState !== 'PENDING' && state.status === 'ACTIVE' ? (
        <div className="space-y-3 rounded-2xl border border-border p-3">
          <div>
            <Label htmlFor="writer-reference">Referensi inventory writer</Label>
            <Input id="writer-reference" value={writerReference} onChange={(event) => setWriterReference(event.target.value)} maxLength={120} autoComplete="off" />
          </div>
          <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-muted-foreground">
            <Checkbox checked={writerConfirmed} onCheckedChange={(checked) => setWriterConfirmed(checked === true)} aria-label="Konfirmasi containment writer" />
            <span>Saya telah menghentikan runtime dan worker lama, menguras transaksi, serta mengendalikan akses writer eksternal sesuai inventory referensi. Ini adalah attestation operator; aplikasi tidak dapat memverifikasi direct SQL/provider writers sendiri.</span>
          </label>
          {!ready || !readinessValid ? (
            <Button type="button" disabled={!canValidate || busy} onClick={validateOperator}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />} {ready ? 'Validasi read-only ulang' : 'Jalankan validasi read-only'}
            </Button>
          ) : (
            <Alert variant="success"><CheckCircle2 className="size-4" /><AlertTitle>Validasi tersimpan</AlertTitle>
              <AlertDescription>Snapshot, target, job/lease, MFA session, dan seluruh bytes dokumen sudah diperiksa. Buka <Link className="font-semibold underline" href="/dashboard/patients">daftar pasien</Link> dan uji preview/unduh serta ownership sebelum release.</AlertDescription>
            </Alert>
          )}
        </div>
      ) : null}

      {ready || state.releaseState === 'PENDING' ? (
        <form onSubmit={releaseQuarantine} className="space-y-3 rounded-2xl border border-warning/40 p-3">
          {state.rpoExceptionRequired ? <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-muted-foreground">
            <Checkbox checked={acceptEmergencyRpoException} onCheckedChange={(checked) => setAcceptEmergencyRpoException(checked === true)} aria-label="Terima exception RPO pemulihan darurat" />
            <span>Recovery point telah melewati RPO. Saya mengotorisasi exception darurat yang diaudit dan terikat pada backup, target, operasi, serta masa berlaku terbatas.</span>
          </label> : null}
          <div>
            <Label htmlFor="quarantine-release-reason">Alasan release</Label>
            <Textarea id="quarantine-release-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={4} maxLength={1000} placeholder="Catat hasil validasi dan alasan membuka akses normal." />
          </div>
          <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-muted-foreground">
            <Checkbox checked={applicationConfirmed} onCheckedChange={(checked) => setApplicationConfirmed(checked === true)} aria-label="Konfirmasi pemeriksaan aplikasi" />
            <span>Saya telah login ulang dengan MFA dan memeriksa dashboard, data klinis, preview/unduh dokumen, serta penolakan akses dokumen tanpa otorisasi.</span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-muted-foreground">
            <Checkbox checked={writerConfirmed} onCheckedChange={(checked) => setWriterConfirmed(checked === true)} aria-label="Konfirmasi containment writer untuk release" />
            <span>Saya mengonfirmasi ulang bahwa inventory writer masih terkendali untuk release ini. Konfirmasi ini tidak menggantikan pemeriksaan provider atau database-level fencing.</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="quarantine-release-password">Kata sandi Super Admin</Label>
              <Input id="quarantine-release-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></div>
            <OtpInput id="quarantine-release-otp" label="Masukkan kode OTP" value={code} onChange={setCode} />
          </div>
          <Button type="submit" disabled={!canRelease || busy} variant="destructive">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />} Lepas quarantine terotorisasi
          </Button>
        </form>
      ) : null}
      {message ? <Alert variant="destructive"><AlertTriangle className="size-4" /><AlertTitle>Operasi belum selesai</AlertTitle><AlertDescription>{message}</AlertDescription></Alert> : null}
    </section>
  );
}
