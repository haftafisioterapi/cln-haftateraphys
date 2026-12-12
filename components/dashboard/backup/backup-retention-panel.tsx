'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useToast } from '@/components/ui/toast';
import type { BackupRetentionPolicy, RetentionApplyResult } from '@/lib/backup/retention';
import { RETENTION_LIMITS } from '@/lib/validators/backup';
import { runRetentionAction, saveRetentionPolicyAction } from '@/server/actions/backup';

const FIELDS = [
  ['dailyDays', 'Harian (hari)', 'Lama penyimpanan harian backup yang selesai.'],
  ['weeklyWeeks', 'Mingguan (minggu)', 'Jendela simpan untuk backup mingguan.'],
  ['monthlyMonths', 'Bulanan (bulan)', 'Jendela simpan untuk backup bulanan.'],
  [
    'minimumVerifiedCopies',
    'Minimum salinan terverifikasi',
    'Jumlah backup terverifikasi terbaru yang dilindungi untuk setiap tipe backup.',
  ],
  ['failedArtifactDays', 'Artefak gagal (hari)', 'Lama penyimpanan artefak dari job gagal atau dibatalkan.'],
] as const;

function toDraft(policy: BackupRetentionPolicy) {
  return Object.fromEntries(FIELDS.map(([key]) => [key, String(policy[key])]));
}

export function BackupRetentionPanel({ policy, canManage }: { policy: BackupRetentionPolicy; canManage: boolean }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(policy);
  const [draft, setDraft] = useState(() => toDraft(policy));
  const [confirmationKind, setConfirmationKind] = useState<'policy' | 'delete' | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [preview, setPreview] = useState<RetentionApplyResult['preview']>();
  const dirty = FIELDS.some(([key]) => String(saved[key]) !== draft[key]);
  const savingPolicy = confirmationKind === 'policy';
  const confirmationWord = savingPolicy ? 'RETENSI' : 'HAPUS';

  function openConfirmation(kind: 'policy' | 'delete') {
    setConfirmation('');
    setConfirmationKind(kind);
  }

  function confirm(event: React.FormEvent) {
    event.preventDefault();
    if (pending || confirmation.trim().toUpperCase() !== confirmationWord) return;
    startTransition(async () => {
      try {
        if (savingPolicy) {
          const result = await saveRetentionPolicyAction({ ...draft, confirmation });
          if (!result.ok) return showToast('error', result.error);
          setSaved(result.data.policy);
          setDraft(toDraft(result.data.policy));
          showToast('success', 'Kebijakan retensi disimpan.');
        } else {
          const result = await runRetentionAction({ dryRun: false, confirmation });
          if (!result.ok) return showToast('error', result.error);
          showToast('success', `Job retensi ${result.data.reference} masuk antrean worker.`);
          router.refresh();
        }
        setPreview(undefined);
        setConfirmationKind(null);
      } catch {
        showToast('error', 'Hasil permintaan retensi gagal dikonfirmasi.');
      }
    });
  }

  function dryRun() {
    setPreview(undefined);
    startTransition(async () => {
      try {
        const result = await runRetentionAction({ dryRun: true });
        if (!result.ok) return showToast('error', result.error);
        setPreview(result.data.preview);
      } catch {
        showToast('error', 'Pratinjau retensi gagal dimuat.');
      }
    });
  }

  return (
    <>
      <Card id="pengaturan-backup" className="scroll-mt-28">
        <CardHeader>
          <CardTitle>Kebijakan retensi backup</CardTitle>
          <CardDescription>
            Atur masa simpan dan jumlah salinan terverifikasi yang dilindungi per tipe backup.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              openConfirmation('policy');
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {FIELDS.map(([key, label, hint]) => (
                <div key={key} className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1">
                    <Label htmlFor={`retention-${key}`}>{label}</Label>
                    <InfoTooltip label={`Penjelasan ${label.toLowerCase()}`} content={hint} />
                  </div>
                  <Input
                    id={`retention-${key}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={RETENTION_LIMITS[key]}
                    step={1}
                    required
                    value={draft[key]}
                    onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                    disabled={!canManage || pending}
                  />
                </div>
              ))}
            </div>
            {canManage ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={!dirty || pending}>
                  Simpan kebijakan
                </Button>
                <p role="status" className="text-xs text-muted-foreground">
                  {dirty ? 'Ada perubahan yang belum disimpan.' : 'Kebijakan tersimpan.'}
                </p>
              </div>
            ) : null}
          </form>
        </CardContent>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Pembersihan artefak backup</CardTitle>
            <CardDescription>
              Pratinjau dan pembersihan memakai kebijakan tersimpan. Legal hold, pemulihan aktif, dan salinan minimum
              tetap dilindungi.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" onClick={dryRun} disabled={pending}>
                Pratinjau retensi
              </Button>
              <InfoTooltip
                label="Penjelasan pratinjau retensi"
                content="Dry-run mengevaluasi catatan backup dengan kebijakan tersimpan tanpa menghapus objek."
              />
              <Button type="button" variant="destructive" onClick={() => openConfirmation('delete')} disabled={pending}>
                <Trash2 aria-hidden="true" /> Jalankan retensi
              </Button>
            </div>
            {pending && !confirmationKind ? (
              <p role="status" className="text-sm text-muted-foreground">
                Memeriksa kandidat retensi…
              </p>
            ) : null}
            {preview ? (
              <div className="space-y-2 text-sm">
                <p role="status">
                  {preview.eligible.length} kandidat pembersihan · {preview.protected.length} dipertahankan
                </p>
                <p className="text-xs text-muted-foreground">
                  {preview.limited ? 'Pemeriksaan dibatasi hingga 2.000 catatan terbaru. ' : ''}
                  Worker memeriksa ulang kondisi saat retensi dijalankan.
                </p>
                <ScrollArea
                  className="max-h-60 rounded-xl border"
                  viewportClassName="max-h-60"
                  viewportProps={{ 'aria-label': 'Hasil pratinjau retensi' }}
                >
                  <div className="space-y-3 p-3">
                    {(
                      [
                        ['Kandidat pembersihan', preview.eligible],
                        ['Dipertahankan', preview.protected],
                      ] as const
                    ).map(([label, items]) => (
                      <section key={label}>
                        <h3 className="font-semibold">{label}</h3>
                        {items.length ? (
                          <ul className="divide-y">
                            {items.map(({ reference, reason }) => (
                              <li key={reference} className="py-2 text-xs">
                                <span className="font-medium">{reference}</span> · {reason}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-muted-foreground">Tidak ada catatan.</p>
                        )}
                      </section>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Dialog
        open={confirmationKind !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirmationKind(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{savingPolicy ? 'Simpan perubahan kebijakan?' : 'Jalankan retensi backup?'}</DialogTitle>
            <DialogDescription>
              {savingPolicy
                ? 'Kebijakan ini akan dipakai untuk pemeriksaan dan pembersihan berikutnya.'
                : 'Worker akan menghapus artefak yang memenuhi kebijakan tersimpan. Penghapusan dicatat di log audit.'}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={confirm}>
            <div className="space-y-1.5">
              <Label htmlFor="retention-confirmation">Ketik {confirmationWord} untuk konfirmasi</Label>
              <Input
                id="retention-confirmation"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                disabled={pending}
                autoComplete="off"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirmationKind(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                variant={savingPolicy ? 'default' : 'destructive'}
                disabled={pending || confirmation.trim().toUpperCase() !== confirmationWord}
              >
                {pending ? 'Memproses…' : savingPolicy ? 'Simpan kebijakan' : 'Jalankan retensi'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
