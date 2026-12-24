'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Eye,
  Loader2,
  Power,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { DashboardPageHeader } from '@/components/dashboard/dashboard-page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DatePicker } from '@/components/ui/date-picker';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import { isoToJakartaWallClock } from '@/lib/maintenance-time';
import { saveMaintenanceSettings } from '@/server/actions/maintenance';
import type { MaintenanceFlags } from '@/lib/maintenance';

export function MaintenanceConsole({ initial }: { initial: MaintenanceFlags }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [title, setTitle] = useState(initial.title);
  const [message, setMessage] = useState(initial.message);
  // Nilai DatePicker selalu wall-clock Asia/Jakarta; konversi ke ISO UTC
  // dilakukan server agar tidak bergeser oleh zona waktu browser.
  const [until, setUntil] = useState(isoToJakartaWallClock(initial.until));
  const [confirmOpen, setConfirmOpen] = useState(false);

  const willEnable = enabled;

  function submit() {
    startTransition(async () => {
      const result = await saveMaintenanceSettings({
        enabled: enabled ? 'true' : 'false',
        title,
        message,
        until,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast(
        'success',
        enabled
          ? 'Mode pemeliharaan diaktifkan. Pengguna lain akan diarahkan ke halaman maintenance.'
          : 'Mode pemeliharaan dimatikan. Situs kembali dapat diakses publik.',
      );
      setConfirmOpen(false);
      router.refresh();
    });
  }

  function requestSave() {
    if (enabled !== initial.enabled) {
      setConfirmOpen(true);
      return;
    }
    submit();
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardPageHeader
        title="Pemeliharaan Situs"
        description="Tutup akses situs untuk pasien dan pengguna lain saat pemeliharaan. Hanya Super Admin yang tetap dapat mengakses dashboard."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Pemeliharaan' }]}
        icon={<Wrench className="h-6 w-6" />}
        action={
          <Button
            variant="secondary"
            nativeButton={false}
            render={<a href="/maintenance" target="_blank" rel="noopener noreferrer" />}
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            Pratinjau halaman
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        }
      />

      <div
        className={cn(
          'flex items-start gap-3 rounded-2xl border p-4',
          enabled
            ? 'border-[var(--hafta-200)] bg-[var(--hafta-50)] text-foreground'
            : 'border-[var(--hafta-grn-100)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)]',
        )}
        role="status"
      >
        {enabled ? (
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--hafta-org-500)]" aria-hidden="true" />
        ) : (
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--hafta-grn-600)]" aria-hidden="true" />
        )}
        <div>
          <p className="flex items-center gap-1 text-sm font-bold">
            {enabled ? 'Mode pemeliharaan aktif' : 'Situs beroperasi normal'}
            <InfoTooltip
              label="Penjelasan status pemeliharaan"
              content={
                enabled
                  ? 'Situs sedang ditutup untuk pengguna selain Super Admin. Data dan sesi login tidak dihapus.'
                  : 'Situs dapat diakses semua pengguna sesuai izin masing-masing.'
              }
            />
          </p>
          <p className="mt-1 text-xs leading-relaxed">
            {enabled
              ? 'Pasien, terapis, admin, dan staf akan melihat halaman pemeliharaan. Data dan sesi login tidak dihapus.'
              : 'Semua pengguna dapat mengakses situs sesuai izin mereka. Aktifkan hanya saat benar-benar diperlukan.'}
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="gap-5 [--card-spacing:--spacing(4)] sm:[--card-spacing:--spacing(5)]">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              requestSave();
            }}
            className="space-y-5 px-(--card-spacing)"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border pb-4">
              <div>
                <h2 className="flex items-center gap-1 text-sm font-bold text-foreground">
                  Kontrol akses
                  <InfoTooltip
                    label="Penjelasan kontrol akses"
                    content="Membatasi akses pengguna selama situs berada dalam mode pemeliharaan."
                  />
                </h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Berlaku untuk seluruh halaman publik dan dashboard.
                </p>
              </div>
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                disabled={pending}
                aria-label="Aktifkan mode pemeliharaan"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="maintenance-title">Judul halaman</Label>
              <Input
                id="maintenance-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Contoh: Sistem dalam pemeliharaan"
                maxLength={120}
                required
                disabled={pending}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="maintenance-message">Pesan untuk pengguna</Label>
              <Textarea
                id="maintenance-message"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="Pesan yang tampil di halaman mode perawatan untuk pengguna"
                maxLength={600}
                rows={5}
                required
                disabled={pending}
              />
              <p className="text-[11px] text-muted-foreground">
                {message.length}/600 karakter. Jangan memuat data pasien.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="maintenance-until-trigger">Perkiraan selesai (opsional)</Label>
                <InfoTooltip
                  label="Penjelasan perkiraan selesai"
                  content="Waktu ketika mode pemeliharaan dijadwalkan berakhir secara otomatis, sesuai konfigurasi sistem (WIB)."
                />
              </div>
              {/* Seluruh area kontrol (teks, placeholder, area kosong, ikon) membuka picker. */}
              <DatePicker
                id="maintenance-until"
                triggerId="maintenance-until-trigger"
                value={until}
                onChange={(next) => setUntil(next)}
                withTime
                disabled={pending}
                placeholder="Pilih tanggal dan waktu"
              />
              <p className="text-[11px] text-muted-foreground">
                Setelah waktu ini, situs otomatis terbuka kembali tanpa perlu mematikan manual. Hitung mundur juga
                tampil di halaman pemeliharaan.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
              <Button type="submit" disabled={pending}>
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Power className="h-4 w-4" aria-hidden="true" />
                )}
                {pending ? 'Menyimpan…' : 'Simpan pengaturan'}
              </Button>
              <p className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                Perubahan berlaku maksimal 5 detik setelah disimpan.
              </p>
            </div>
          </form>
        </Card>

        <aside className="space-y-3">
          <Card className="[--card-spacing:--spacing(4)]">
            <h3 className="px-(--card-spacing) text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Yang tetap bisa diakses
            </h3>
            <ul className="mt-2 space-y-2 px-(--card-spacing) text-xs text-muted-foreground">
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--hafta-grn-600)]" aria-hidden="true" />
                Halaman pemeliharaan
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--hafta-grn-600)]" aria-hidden="true" />
                Login Super Admin
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--hafta-grn-600)]" aria-hidden="true" />
                Dashboard Super Admin
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--hafta-grn-600)]" aria-hidden="true" />
                API autentikasi &amp; aset statis
              </li>
            </ul>
          </Card>

          <Card className="[--card-spacing:--spacing(4)]">
            <h3 className="px-(--card-spacing) text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Yang diblokir
            </h3>
            <ul className="mt-2 space-y-2 px-(--card-spacing) text-xs text-muted-foreground">
              <li>Landing page &amp; halaman publik</li>
              <li>Dashboard pasien, terapis, admin, dan staf</li>
              <li>Pendaftaran akun baru</li>
              <li>API dashboard &amp; unduhan dokumen</li>
            </ul>
          </Card>

          <Card className="border-[var(--hafta-200)] bg-[var(--hafta-50)] [--card-spacing:--spacing(4)]">
            <p className="px-(--card-spacing) text-[11px] leading-relaxed text-[var(--hafta-800)]">
              <span className="font-bold">Catatan operasional</span>
              <span className="mt-1 block">
                Sesi pengguna yang sedang aktif tidak dicabut. Setelah maintenance berakhir mereka dapat melanjutkan
                tanpa login ulang. Gunakan logout paksa hanya bila ada insiden keamanan.
              </span>
            </p>
          </Card>
        </aside>
      </div>

      <ConfirmDialog
        isOpen={confirmOpen}
        title={willEnable ? 'Aktifkan mode pemeliharaan?' : 'Matikan mode pemeliharaan?'}
        description={
          willEnable
            ? 'Seluruh pengguna selain Super Admin akan langsung melihat halaman pemeliharaan. Pastikan Anda sudah menyimpan pekerjaan penting.'
            : 'Situs akan segera dapat diakses kembali oleh semua pengguna sesuai izin mereka.'
        }
        confirmLabel={willEnable ? 'Ya, aktifkan' : 'Ya, matikan'}
        cancelLabel="Batal"
        variant={willEnable ? 'destructive' : 'default'}
        pending={pending}
        onConfirm={submit}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
