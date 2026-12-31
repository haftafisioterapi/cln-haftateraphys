'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import {
  AlertTriangle,
  Database,
  DatabaseBackup,
  FileArchive,
  HardDrive,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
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
import { getBackupEstimateAction, requestBackupAction } from '@/server/actions/backup';
import type { BackupConfigStatus } from '@/lib/backup/config';
import { cn } from '@/lib/utils';
import { formatBytes } from './backup-format';
import { Button } from '@/components/ui/button';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { TYPE_LABEL } from './backup-status-badge';

export type CreateBackupConfig = Pick<
  BackupConfigStatus,
  'backupStorageConfigured' | 'encryptionConfigured' | 'currentEncryptionKeyId'
>;

type BackupType = 'DATABASE' | 'DOCUMENTS' | 'FULL_SYSTEM';

const OPTIONS: {
  type: BackupType;
  label: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    type: 'DATABASE',
    label: 'Database',
    description: 'Schema, tabel, data, sequence, function, trigger, view, policy, dan extension.',
    icon: <Database className="h-5 w-5" aria-hidden="true" />,
  },
  {
    type: 'DOCUMENTS',
    label: 'Dokumen',
    description: 'Objek dokumen pasien pada bucket privat, dengan checksum per objek.',
    icon: <FileArchive className="h-5 w-5" aria-hidden="true" />,
  },
  {
    type: 'FULL_SYSTEM',
    label: TYPE_LABEL.FULL_SYSTEM,
    description: 'Database + dokumen + manifest, versi aplikasi, migrasi, dan dependency recovery.',
    icon: <DatabaseBackup className="h-5 w-5" aria-hidden="true" />,
  },
];

type Estimate = {
  available: boolean;
  databaseBytes: number | null;
  documentBytes: number | null;
  documentObjects: number | null;
  truncated: boolean;
} | null;

export function CreateBackupDialog({
  open,
  onOpenChange,
  config,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Hanya field yang dipakai dialog; mengurangi data infra yang dikirim ke client. */
  config: CreateBackupConfig;
  onCreated: () => void;
}) {
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [type, setType] = useState<BackupType>('DATABASE');
  const [notes, setNotes] = useState('');
  const [estimateState, setEstimateState] = useState<{
    type: BackupType;
    data: Estimate;
  } | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const submitting = useRef(false);
  const [previousOpen, setPreviousOpen] = useState(open);
  if (previousOpen !== open) {
    setPreviousOpen(open);
    if (open) {
      setNotes('');
      setType('DATABASE');
      setEstimateState(null);
    }
  }
  const estimating = open && estimateState?.type !== type;
  const estimate = estimateState?.type === type ? estimateState.data : null;

  function handleOpenChange(next: boolean) {
    if (submitting.current) return;
    if (!next) idempotencyKey.current = null;
    onOpenChange(next);
  }

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getBackupEstimateAction(type)
      .then((result) => {
        if (cancelled) return;
        setEstimateState({ type, data: result.ok ? result.data : null });
      })
      .catch(() => {
        if (!cancelled) setEstimateState({ type, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [open, type]);

  const configBlocked = !config.backupStorageConfigured || !config.encryptionConfigured;

  function submit() {
    if (submitting.current) return;
    submitting.current = true;
    const requestKey = (idempotencyKey.current ??= crypto.randomUUID());
    startTransition(async () => {
      try {
        const result = await requestBackupAction({ type, notes, idempotencyKey: requestKey });
        if (!result.ok) {
          showToast('error', result.error);
          return;
        }
        showToast('success', `Backup ${result.data.reference} masuk antrean. Pantau di Riwayat Backup.`);
        idempotencyKey.current = null;
        onOpenChange(false);
        onCreated();
      } catch {
        showToast('error', 'Hasil permintaan belum diketahui. Coba lagi untuk memeriksa antrean.');
      } finally {
        submitting.current = false;
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-3xl p-4 sm:p-5">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-[var(--hafta-ink)]">Buat Backup</DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            Job berjalan di background setelah worker mengambilnya dari antrean. Worker dijadwalkan
            setiap 15 menit, tetapi waktu tunggu bisa lebih lama. Anda boleh menutup browser.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <fieldset>
            <legend className="text-xs font-bold text-muted-foreground">Jenis backup</legend>
            <div className="mt-2 grid gap-2">
              {OPTIONS.map((option) => {
                const selected = type === option.type;
                return (
                  <button
                    key={option.type}
                    type="button"
                    onClick={() => setType(option.type)}
                    aria-pressed={selected}
                    className={cn(
                      'flex items-start gap-3 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring',
                      selected
                        ? 'border-[var(--hafta-300)] bg-[var(--hafta-org-50)]'
                        : 'border-border bg-card hover:bg-[var(--hafta-surface-soft)]',
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                        selected
                          ? 'bg-card text-[var(--hafta-400)]'
                          : 'bg-[var(--hafta-surface-soft)] text-muted-foreground',
                      )}
                    >
                      {option.icon}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
                        {option.label}
                        {selected ? (
                          <span className="rounded-full bg-[var(--hafta-300)] px-2 py-0.5 text-[10px] font-bold text-[var(--hafta-ink)]">
                            Dipilih
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                        {option.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="grid gap-3 rounded-2xl border border-border bg-[var(--hafta-surface-soft)] p-3 sm:grid-cols-2">
            <div>
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <HardDrive className="h-3.5 w-3.5" aria-hidden="true" /> Estimasi ukuran
              </p>
              {estimating ? (
                <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Menghitung data aktual…
                </p>
              ) : estimate?.available ? (
                <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {estimate.databaseBytes !== null ? <p>Database: {formatBytes(estimate.databaseBytes)}</p> : null}
                  {estimate.documentBytes !== null ? (
                    <p>
                      Dokumen: {formatBytes(estimate.documentBytes)} ({estimate.documentObjects ?? 0} objek)
                    </p>
                  ) : null}
                  {estimate.truncated ? <p className="text-amber-700">Estimasi dokumen dibatasi 5.000 objek.</p> : null}
                </div>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">Estimasi belum tersedia.</p>
              )}
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Enkripsi & tujuan
                <InfoTooltip label="Penjelasan konfigurasi backup" content="Worker mengenkripsi arsip sebelum mengunggahnya ke bucket backup privat. ID kunci menunjukkan kunci yang digunakan saat pemulihan." />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">AES-256-GCM • bucket backup privat</p>
              <p className="text-[11px] text-muted-foreground">
                Key id: {config.currentEncryptionKeyId ?? 'belum dikonfigurasi'}
              </p>
            </div>
          </div>

          {configBlocked ? (
            <div className="flex items-start gap-2 rounded-2xl border border-[var(--hafta-200)] bg-[var(--hafta-50)] p-3 text-[11px] leading-relaxed text-[var(--hafta-700)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>
                Backup dapat disimpan di antrean. Worker memerlukan bucket backup dan kunci enkripsi
                untuk menyelesaikannya.
              </p>
            </div>
          ) : null}

          <div className="space-y-2">
            <label htmlFor="backup-notes" className="text-xs font-bold text-muted-foreground">
              Catatan (opsional)
            </label>
            <Textarea
              id="backup-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Contoh: sebelum migrasi skema"
              disabled={pending}
              className="w-full rounded-xl text-sm"
            />
            <p className="text-[11px] text-muted-foreground">Jangan menuliskan data pasien pada catatan.</p>
          </div>
        </div>

        <DialogFooter className="gap-2 border-t border-border pt-3">
          <Button type="button" onClick={() => handleOpenChange(false)} disabled={pending} variant="outline">
            Batal
          </Button>
          <Button type="button" onClick={submit} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {pending ? 'Mengantrekan…' : 'Konfirmasi backup'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
