'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Loader2, Play, Plus, Settings2, ShieldAlert, Trash2 } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import {
  runRetentionAction,
  runSchedulerAction,
  saveRetentionPolicyAction,
  saveScheduleAction,
  toggleScheduleAction,
} from '@/server/actions/backup';
import type { BackupRetentionPolicy } from '@/lib/backup/retention';
import { formatDateTime, formatRelative } from './backup-format';
import { HealthBadge, TYPE_LABEL } from './backup-status-badge';
import type { BackupPermissions, BackupScheduleView } from './types';

const FREQUENCY_LABEL: Record<string, string> = {
  EVERY_6_HOURS: 'Setiap 6 jam',
  EVERY_12_HOURS: 'Setiap 12 jam',
  DAILY: 'Setiap hari',
  WEEKLY: 'Setiap minggu',
  CUSTOM_CRON: 'Cron kustom',
};

const TYPE_OPTIONS = [
  { value: 'DATABASE', label: 'Database' },
  { value: 'DOCUMENTS', label: 'Dokumen' },
  { value: 'FULL_SYSTEM', label: 'Full system' },
];

const FREQUENCY_OPTIONS = [
  { value: 'EVERY_6_HOURS', label: 'Setiap 6 jam' },
  { value: 'EVERY_12_HOURS', label: 'Setiap 12 jam' },
  { value: 'DAILY', label: 'Setiap hari' },
  { value: 'WEEKLY', label: 'Setiap minggu' },
];

const HOURS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: `${String(hour).padStart(2, '0')}:00 WIB`,
}));

const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'].map((label, value) => ({
  value: String(value),
  label,
}));

type ScheduleFormState = {
  id?: string;
  name: string;
  type: string;
  frequency: string;
  hour: string;
  weekday: string;
  retentionDays: string;
  enabled: boolean;
  acknowledgeActivation: boolean;
};

const EMPTY_FORM: ScheduleFormState = {
  name: '',
  type: 'DATABASE',
  frequency: 'EVERY_6_HOURS',
  hour: '0',
  weekday: '0',
  retentionDays: '30',
  enabled: false,
  acknowledgeActivation: false,
};

function toForm(schedule: BackupScheduleView): ScheduleFormState {
  return {
    id: schedule.id,
    name: schedule.name,
    type: schedule.type,
    frequency: schedule.frequency,
    hour: String(schedule.hour),
    weekday: String(schedule.weekday),
    retentionDays: String(schedule.retentionDays),
    enabled: schedule.enabled,
    acknowledgeActivation: false,
  };
}

export function BackupSchedulePanel({
  schedules,
  retentionPolicy,
  permissions,
}: {
  schedules: BackupScheduleView[];
  retentionPolicy: BackupRetentionPolicy;
  permissions: BackupPermissions;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ScheduleFormState>(EMPTY_FORM);
  const [toggleTarget, setToggleTarget] = useState<BackupScheduleView | null>(null);
  const [retention, setRetention] = useState({
    dailyDays: String(retentionPolicy.dailyDays),
    weeklyWeeks: String(retentionPolicy.weeklyWeeks),
    monthlyMonths: String(retentionPolicy.monthlyMonths),
    minimumVerifiedCopies: String(retentionPolicy.minimumVerifiedCopies),
    failedArtifactDays: String(retentionPolicy.failedArtifactDays),
    confirmation: '',
  });
  const [retentionDeleteOpen, setRetentionDeleteOpen] = useState(false);
  const [retentionDeleteConfirmation, setRetentionDeleteConfirmation] = useState('');

  function openCreate() {
    setForm({ ...EMPTY_FORM, acknowledgeActivation: false });
    setFormOpen(true);
  }

  function openEdit(schedule: BackupScheduleView) {
    setForm(toForm(schedule));
    setFormOpen(true);
  }

  function submitSchedule(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveScheduleAction({
        id: form.id,
        name: form.name,
        type: form.type,
        frequency: form.frequency,
        hour: Number(form.hour),
        weekday: Number(form.weekday),
        retentionDays: Number(form.retentionDays),
        enabled: form.enabled,
        acknowledgeActivation: form.acknowledgeActivation,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', 'Jadwal backup disimpan.');
      setFormOpen(false);
      router.refresh();
    });
  }

  function confirmToggle() {
    if (!toggleTarget) return;
    startTransition(async () => {
      const result = await toggleScheduleAction({
        id: toggleTarget.id,
        enabled: !toggleTarget.enabled,
        acknowledgeActivation: true,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', toggleTarget.enabled ? 'Jadwal dinonaktifkan.' : 'Jadwal diaktifkan.');
      setToggleTarget(null);
      router.refresh();
    });
  }

  function runScheduler() {
    startTransition(async () => {
      const result = await runSchedulerAction();
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast(
        'info',
        `Scheduler: ${result.data.due} jatuh tempo, ${result.data.enqueued} diantrekan, ${result.data.skipped} dilewati, ${result.data.missed} terlewat.`,
      );
      router.refresh();
    });
  }

  function saveRetention(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveRetentionPolicyAction({
        dailyDays: Number(retention.dailyDays),
        weeklyWeeks: Number(retention.weeklyWeeks),
        monthlyMonths: Number(retention.monthlyMonths),
        minimumVerifiedCopies: Number(retention.minimumVerifiedCopies),
        failedArtifactDays: Number(retention.failedArtifactDays),
        confirmation: retention.confirmation,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', 'Kebijakan retensi disimpan.');
      setRetention((current) => ({ ...current, confirmation: '' }));
      router.refresh();
    });
  }

  function dryRun() {
    startTransition(async () => {
      const result = await runRetentionAction({ dryRun: true, confirmation: '' });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('info', 'Dry-run selesai. Tidak ada objek yang dihapus.');
      router.refresh();
    });
  }

  function deleteExpired() {
    startTransition(async () => {
      const result = await runRetentionAction({
        dryRun: false,
        confirmation: retentionDeleteConfirmation,
      });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      showToast('success', `Job retensi ${result.data.reference} diantrekan ke worker.`);
      setRetentionDeleteOpen(false);
      setRetentionDeleteConfirmation('');
      router.refresh();
    });
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      <section className="rounded-3xl border border-stone-200/80 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
              <CalendarClock className="h-4 w-4" aria-hidden="true" /> Jadwal backup
            </h2>
            <p className="mt-0.5 max-w-xl text-[11px] leading-relaxed text-stone-500">
              Jadwal disimpan di database dan dieksekusi oleh scheduler/worker, bukan oleh browser. Aktifkan hanya
              setelah konfigurasi produksi ditinjau.
            </p>
          </div>
          {permissions.scheduleManage ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={runScheduler}
                disabled={pending}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 text-[11px] font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-60"
              >
                <Play className="h-3.5 w-3.5" /> Jalankan scheduler
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--hafta-ink)] px-3 text-[11px] font-bold text-white hover:bg-[#2c2a10]"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah jadwal
              </button>
            </div>
          ) : null}
        </div>

        {schedules.length === 0 ? (
          <div className="mt-4 flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-stone-200 bg-stone-50/60 p-5 text-center">
            <p className="text-sm font-bold text-[var(--hafta-ink)]">Belum ada jadwal</p>
            <p className="mt-1 max-w-sm text-xs text-stone-500">
              Tambahkan jadwal database, dokumen, atau full system. Default disarankan: database setiap 6 jam dan full
              system harian pukul 02.00 WIB.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-stone-100">
            {schedules.map((schedule) => (
              <li key={schedule.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-bold text-[var(--hafta-ink)]">{schedule.name}</p>
                      <HealthBadge status={schedule.enabled ? 'SCHEDULED' : 'DISABLED'} />
                      <span className="rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-[10px] font-semibold text-stone-600">
                        {TYPE_LABEL[schedule.type] ?? schedule.type}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-stone-500">
                      {FREQUENCY_LABEL[schedule.frequency] ?? schedule.frequency} • pukul{' '}
                      {String(schedule.hour).padStart(2, '0')}:00 WIB
                      {schedule.frequency === 'WEEKLY' ? ` • ${WEEKDAYS[schedule.weekday]?.label ?? ''}` : ''}
                    </p>
                    <p className="mt-0.5 text-[11px] text-stone-500">
                      Berikutnya:{' '}
                      {schedule.nextRunAt
                        ? `${formatDateTime(schedule.nextRunAt)} (${formatRelative(schedule.nextRunAt)})`
                        : 'Tidak dijadwalkan'}{' '}
                      • Terakhir: {schedule.lastRunAt ? formatDateTime(schedule.lastRunAt) : 'belum pernah'}
                    </p>
                  </div>
                  {permissions.scheduleManage ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={schedule.enabled}
                        aria-label={`${schedule.enabled ? 'Nonaktifkan' : 'Aktifkan'} ${schedule.name}`}
                        onClick={() => {
                          if (schedule.enabled) {
                            setToggleTarget(schedule);
                          } else {
                            setToggleTarget(schedule);
                          }
                        }}
                        className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35 ${
                          schedule.enabled ? 'bg-emerald-600' : 'bg-stone-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                            schedule.enabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(schedule)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 text-[11px] font-bold text-stone-700 hover:bg-stone-50"
                      >
                        <Settings2 className="h-3.5 w-3.5" /> Ubah
                      </button>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-3xl border border-stone-200/80 bg-white p-4">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-bold text-[var(--hafta-ink)]">Retensi artefak backup</h2>
            <p className="mt-0.5 max-w-2xl text-[11px] leading-relaxed text-stone-500">
              Retensi hanya menghapus artefak backup. Rekam medis dan dokumen asli tidak pernah dihapus. Backup
              terverifikasi terakhir, legal hold, recovery aktif, dan rantai minimum selalu dilindungi.
            </p>
          </div>
        </div>

        <form onSubmit={saveRetention} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ['dailyDays', 'Harian (hari)'],
            ['weeklyWeeks', 'Mingguan (minggu)'],
            ['monthlyMonths', 'Bulanan (bulan)'],
            ['minimumVerifiedCopies', 'Min. verified'],
            ['failedArtifactDays', 'Artefak gagal (hari)'],
          ].map(([name, label]) => (
            <div key={name} className="space-y-1">
              <label htmlFor={`retention-${name}`} className="text-[11px] font-semibold text-stone-700">
                {label}
              </label>
              <Input
                id={`retention-${name}`}
                type="number"
                min={1}
                value={retention[name as keyof typeof retention]}
                onChange={(event) => setRetention((current) => ({ ...current, [name]: event.target.value }))}
                disabled={!permissions.retentionManage || pending}
                className="h-10 rounded-xl text-sm"
              />
            </div>
          ))}
          <div className="space-y-1 sm:col-span-2 lg:col-span-3">
            <label htmlFor="retention-confirmation" className="text-[11px] font-semibold text-stone-700">
              Konfirmasi perubahan: ketik RETENSI
            </label>
            <Input
              id="retention-confirmation"
              value={retention.confirmation}
              onChange={(event) => setRetention((current) => ({ ...current, confirmation: event.target.value }))}
              disabled={!permissions.retentionManage || pending}
              autoComplete="off"
              className="h-10 rounded-xl text-sm"
            />
          </div>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={!permissions.retentionManage || pending}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[var(--hafta-ink)] px-4 text-xs font-bold text-white hover:bg-[#2c2a10] disabled:opacity-60"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Simpan kebijakan
            </button>
            <button
              type="button"
              onClick={dryRun}
              disabled={!permissions.retentionManage || pending}
              className="inline-flex h-10 items-center justify-center rounded-full border border-stone-300 bg-white px-4 text-xs font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-60"
            >
              Pratinjau (dry-run)
            </button>
            <button
              type="button"
              onClick={() => setRetentionDeleteOpen(true)}
              disabled={!permissions.retentionManage || pending}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-red-200 bg-red-50 px-4 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-60"
            >
              <Trash2 className="h-4 w-4" /> Jalankan retensi
            </button>
          </div>
        </form>
      </section>

      <ConfirmDialog
        isOpen={Boolean(toggleTarget)}
        title={toggleTarget?.enabled ? 'Nonaktifkan jadwal?' : 'Aktifkan jadwal backup?'}
        description={
          toggleTarget?.enabled
            ? 'Eksekusi otomatis berikutnya akan dihentikan. Backup manual tetap tersedia.'
            : 'Scheduler akan mengantrekan backup otomatis sesuai jadwal. Pastikan worker, bucket backup, enkripsi, dan kebijakan retensi sudah ditinjau.'
        }
        confirmLabel={toggleTarget?.enabled ? 'Ya, nonaktifkan' : 'Ya, aktifkan'}
        cancelLabel="Batal"
        pending={pending}
        variant={toggleTarget?.enabled ? 'destructive' : 'default'}
        onConfirm={confirmToggle}
        onCancel={() => setToggleTarget(null)}
      />

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[var(--hafta-ink)]">
              {form.id ? 'Ubah jadwal backup' : 'Tambah jadwal backup'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Waktu mengikuti zona Asia/Jakarta dan disimpan sebagai UTC.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitSchedule} className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="schedule-name" className="text-[11px] font-semibold text-stone-700">
                Nama jadwal
              </label>
              <Input
                id="schedule-name"
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                required
                maxLength={80}
                className="h-10 rounded-xl text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-stone-700">Tipe</span>
                <AppSelect
                  value={form.type}
                  onChange={(value) => setForm((current) => ({ ...current, type: value }))}
                  options={TYPE_OPTIONS}
                  triggerClassName="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-stone-700">Frekuensi</span>
                <AppSelect
                  value={form.frequency}
                  onChange={(value) => setForm((current) => ({ ...current, frequency: value }))}
                  options={FREQUENCY_OPTIONS}
                  triggerClassName="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-stone-700">Pukul (WIB)</span>
                <AppSelect
                  value={form.hour}
                  onChange={(value) => setForm((current) => ({ ...current, hour: value }))}
                  options={HOURS}
                  triggerClassName="h-10 rounded-xl"
                />
              </div>
              {form.frequency === 'WEEKLY' ? (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold text-stone-700">Hari</span>
                  <AppSelect
                    value={form.weekday}
                    onChange={(value) => setForm((current) => ({ ...current, weekday: value }))}
                    options={WEEKDAYS}
                    triggerClassName="h-10 rounded-xl"
                  />
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-stone-200 bg-stone-50/70 p-3">
              <label className="flex items-start gap-2 text-xs text-stone-700">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => setForm((current) => ({ ...current, enabled: event.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-[var(--hafta-300)]"
                />
                <span>Aktifkan jadwal ini.</span>
              </label>
              {form.enabled ? (
                <label className="mt-2 flex items-start gap-2 text-[11px] leading-relaxed text-amber-900">
                  <input
                    type="checkbox"
                    checked={form.acknowledgeActivation}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, acknowledgeActivation: event.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 accent-[var(--hafta-300)]"
                  />
                  <span>
                    Saya sudah meninjau konfigurasi worker, bucket, enkripsi, dan retensi sebelum mengaktifkan job
                    production.
                  </span>
                </label>
              ) : null}
            </div>

            <DialogFooter className="gap-2 border-t border-stone-100 pt-3">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="inline-flex h-10 items-center justify-center rounded-full border border-stone-300 bg-white px-4 text-xs font-bold text-stone-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={pending}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-[var(--hafta-ink)] px-5 text-xs font-bold text-white disabled:opacity-60"
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Simpan
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={retentionDeleteOpen} onOpenChange={setRetentionDeleteOpen}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-red-800">Jalankan retensi destruktif?</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Worker akan menghapus artefak backup yang melewati kebijakan. Backup terverifikasi terakhir, legal hold,
              dan recovery aktif tetap dilindungi. Tindakan diaudit.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor="retention-delete-confirmation" className="text-[11px] font-semibold text-stone-700">
              Ketik HAPUS untuk konfirmasi
            </label>
            <Input
              id="retention-delete-confirmation"
              value={retentionDeleteConfirmation}
              onChange={(event) => setRetentionDeleteConfirmation(event.target.value)}
              autoComplete="off"
              className="h-10 rounded-xl text-sm"
            />
          </div>
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => setRetentionDeleteOpen(false)}
              className="inline-flex h-10 items-center justify-center rounded-full border border-stone-300 bg-white px-4 text-xs font-bold text-stone-700"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={deleteExpired}
              disabled={pending || retentionDeleteConfirmation.trim().toUpperCase() !== 'HAPUS'}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-red-700 px-5 text-xs font-bold text-white disabled:opacity-50"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Jalankan
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
