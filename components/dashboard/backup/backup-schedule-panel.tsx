'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Loader2, Play, Plus, Settings2, Trash2 } from 'lucide-react';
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
import { deleteScheduleAction, runSchedulerAction, saveScheduleAction, toggleScheduleAction } from '@/server/actions/backup';
import type { BackupRetentionPolicy } from '@/lib/backup/retention';
import { formatDateTime } from './backup-format';
import { computeScheduleHealth } from '@/lib/backup/readiness';
import { BackupTypeIcon, HealthBadge, JobStatusBadge, StatusBadge, TYPE_LABEL } from './backup-status-badge';
import type { BackupPermissions, BackupScheduleView } from './types';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { BackupRetentionPanel } from './backup-retention-panel';

const FREQUENCY_LABEL: Record<string, string> = {
  EVERY_4_HOURS: 'Setiap 4 jam',
  EVERY_6_HOURS: 'Setiap 6 jam',
  EVERY_12_HOURS: 'Setiap 12 jam',
  DAILY: 'Setiap hari',
  WEEKLY: 'Setiap minggu',
  CUSTOM_CRON: 'Cron kustom',
};

const TYPE_OPTIONS = [
  { value: 'DATABASE', label: 'Database', icon: <BackupTypeIcon type="DATABASE" /> },
  { value: 'DOCUMENTS', label: 'Dokumen', icon: <BackupTypeIcon type="DOCUMENTS" /> },
  { value: 'FULL_SYSTEM', label: TYPE_LABEL.FULL_SYSTEM, icon: <BackupTypeIcon type="FULL_SYSTEM" /> },
];

const FREQUENCY_OPTIONS = [
  { value: 'EVERY_4_HOURS', label: 'Setiap 4 jam' },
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
  updatedAt?: string;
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
    updatedAt: schedule.updatedAt,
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
  const [savingToggle, setSavingToggle] = useState<BackupScheduleView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupScheduleView | null>(null);
  const toggleInFlight = useRef(false);
  const [confirmedToggles, setConfirmedToggles] = useState<
    Record<string, Pick<BackupScheduleView, 'enabled' | 'nextRunAt' | 'updatedAt'>>
  >({});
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
        updatedAt: form.updatedAt,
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
        if (result.code === 'SCHEDULE_CHANGED') {
          setFormOpen(false);
          router.refresh();
        }
        return;
      }
      showToast('success', 'Jadwal backup disimpan.');
      setFormOpen(false);
      router.refresh();
    });
  }

  async function confirmToggle() {
    if (!toggleTarget || toggleInFlight.current) return;
    const target = toggleTarget;
    toggleInFlight.current = true;
    setSavingToggle(target);
    setToggleTarget(null);
    try {
      const result = await toggleScheduleAction({
        id: target.id,
        enabled: !target.enabled,
        updatedAt: target.updatedAt,
        acknowledgeActivation: true,
      });
      if (!result.ok) {
        showToast('error', result.error);
        if (result.code === 'SCHEDULE_CHANGED') router.refresh();
        return;
      }
      setConfirmedToggles((current) => ({ ...current, [target.id]: result.data }));
      showToast('success', result.data.enabled ? 'Jadwal diaktifkan.' : 'Jadwal dinonaktifkan.');
      router.refresh();
    } catch {
      showToast('error', 'Status jadwal gagal dikonfirmasi. Memuat ulang jadwal.');
      router.refresh();
    } finally {
      toggleInFlight.current = false;
      setSavingToggle(null);
    }
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    startTransition(async () => {
      const result = await deleteScheduleAction({ id: target.id, updatedAt: target.updatedAt });
      if (!result.ok) {
        showToast('error', result.error);
        if (result.code === 'SCHEDULE_CHANGED') router.refresh();
        return;
      }
      setDeleteTarget(null);
      showToast('success', 'Jadwal dihapus. Riwayat backup dan audit tetap tersimpan.');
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

  return (
    <div className="space-y-4 sm:space-y-5">
      <section className="rounded-3xl border border-[var(--hafta-line)] bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-[var(--hafta-ink)]">
              <CalendarClock className="h-4 w-4" aria-hidden="true" /> Jadwal backup
            </h2>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted-foreground">
              Scheduler mengantrekan jadwal aktif pada waktunya. Worker memproses backup dari antrean.
            </p>
          </div>
          {permissions.scheduleManage ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={runScheduler} disabled={pending || !!savingToggle} variant="outline">
                <Play className="h-3.5 w-3.5" /> Jalankan scheduler
              </Button>
              <Button type="button" onClick={openCreate} disabled={pending || !!savingToggle}>
                <Plus className="h-3.5 w-3.5" /> Tambah jadwal
              </Button>
            </div>
          ) : null}
        </div>

        {schedules.length === 0 ? (
          <div className="mt-4 flex min-h-40 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-[var(--hafta-surface-soft)] p-5 text-center">
            <p className="text-sm font-bold text-[var(--hafta-ink)]">Belum ada jadwal</p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Tambahkan jadwal untuk database, dokumen, atau sistem lengkap.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--hafta-line)]">
            {schedules.map((row) => {
              const confirmed = confirmedToggles[row.id];
              const schedule = confirmed && confirmed.updatedAt >= row.updatedAt ? { ...row, ...confirmed } : row;
              const proposed = toggleTarget?.id === row.id ? toggleTarget : null;
              const saving = savingToggle?.id === row.id ? savingToggle : null;
              const changing = proposed ?? saving;
              const enabled = changing ? !changing.enabled : schedule.enabled;
              const health = computeScheduleHealth(
                schedule.nextRunAt ? new Date(schedule.nextRunAt) : null,
                new Date(schedule.checkedAt),
                schedule.enabled,
              );
              const runtimeLabel = !schedule.enabled
                ? 'Nonaktif'
                : schedule.jobStatus === 'QUEUED'
                  ? 'Dalam antrean'
                  : schedule.jobStatus
                    ? 'Sedang diproses'
                    : health === 'MISSED'
                      ? 'Jadwal terlewat'
                      : health === 'DUE'
                        ? 'Menunggu scheduler'
                        : health === 'SCHEDULED'
                          ? 'Terjadwal'
                          : 'Status belum diketahui';
              return (
                <li key={schedule.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-bold text-[var(--hafta-ink)]">{schedule.name}</p>
                        <HealthBadge status={schedule.enabled ? 'ENABLED' : 'DISABLED'} />
                        {schedule.jobStatus ? (
                          <JobStatusBadge status={schedule.jobStatus} />
                        ) : health === 'DUE' ? (
                          <StatusBadge tone="warning" icon="clock">Menunggu scheduler</StatusBadge>
                        ) : health === 'MISSED' ? (
                          <StatusBadge tone="danger" icon="alert">Jadwal terlewat</StatusBadge>
                        ) : schedule.enabled ? <HealthBadge status={health} /> : null}
                        <Badge variant="outline">{TYPE_LABEL[schedule.type] ?? schedule.type}</Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {FREQUENCY_LABEL[schedule.frequency] ?? schedule.frequency}
                        {schedule.frequency === 'WEEKLY' ? ` • ${WEEKDAYS[schedule.weekday]?.label ?? ''}` : ''}
                        {schedule.hours.length
                          ? ` • ${schedule.hours.map((hour) => HOURS[hour].label.slice(0, 5)).join(', ')} WIB`
                          : schedule.frequency !== 'CUSTOM_CRON' && ` • pukul ${HOURS[schedule.hour].label}`}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {changing
                          ? 'Menunggu perubahan'
                          : schedule.enabled && schedule.nextRunAt
                            ? `${runtimeLabel}: ${formatDateTime(schedule.nextRunAt)}`
                            : runtimeLabel}{' '}
                        • Eksekusi terakhir:{' '}
                        {schedule.lastRunAt ? formatDateTime(schedule.lastRunAt) : 'belum pernah'}
                      </p>
                      {changing ? (
                        <p role="status" className="mt-1 text-xs text-muted-foreground">
                          {proposed ? 'Menunggu konfirmasi' : 'Menyimpan perubahan…'}
                        </p>
                      ) : null}
                    </div>
                    {permissions.scheduleManage ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Switch
                          checked={enabled}
                          disabled={pending || !!savingToggle}
                          onCheckedChange={() => {
                            if (!toggleInFlight.current) setToggleTarget(schedule);
                          }}
                          aria-label={`Jadwal ${schedule.name}`}
                        />
                        <Button
                          type="button"
                          onClick={() => openEdit(schedule)}
                          disabled={pending || !!savingToggle}
                          variant="outline"
                        >
                          <Settings2 className="h-3.5 w-3.5" /> Ubah
                        </Button>
                        <Button type="button" variant="outline" aria-label={`Hapus jadwal ${schedule.name}`}
                          onClick={() => setDeleteTarget(schedule)} disabled={pending || !!savingToggle}>
                          <Trash2 className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">Hapus</span>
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

      <BackupRetentionPanel policy={retentionPolicy} canManage={permissions.retentionManage} />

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
        variant={toggleTarget?.enabled ? 'destructive' : 'default'}
        onConfirm={confirmToggle}
        onCancel={() => setToggleTarget(null)}
      />

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title="Hapus jadwal backup?"
        description={`Jadwal “${deleteTarget?.name ?? ''}” akan dihapus. Backup yang sudah dibuat dan audit history tidak akan dihapus. Jadwal dengan job aktif akan ditolak oleh server.`}
        confirmLabel="Hapus jadwal"
        cancelLabel="Batal"
        variant="destructive"
        pending={pending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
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
              <Label htmlFor="schedule-name">Nama jadwal</Label>
              <Input
                id="schedule-name"
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                required
                maxLength={80}
                disabled={pending}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="schedule-type">Tipe</Label>
                <AppSelect
                  id="schedule-type"
                  value={form.type}
                  onChange={(value) => setForm((current) => ({ ...current, type: value }))}
                  options={TYPE_OPTIONS}
                  menuClassName="[&_[role=option]>:first-child]:flex [&_[role=option]>:first-child]:items-center [&_[role=option]>:first-child]:gap-2"
                  disabled={pending}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-frequency">Frekuensi</Label>
                <AppSelect
                  id="schedule-frequency"
                  value={form.frequency}
                  onChange={(value) => setForm((current) => ({ ...current, frequency: value }))}
                  options={FREQUENCY_OPTIONS}
                  disabled={pending}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="schedule-hour">
                  {form.frequency.startsWith('EVERY_') ? 'Patokan interval (WIB)' : 'Pukul (WIB)'}
                </Label>
                <AppSelect
                  id="schedule-hour"
                  value={form.hour}
                  onChange={(value) => setForm((current) => ({ ...current, hour: value }))}
                  options={HOURS}
                  disabled={pending}
                />
              </div>
              {form.frequency === 'WEEKLY' ? (
                <div className="space-y-1">
                  <Label htmlFor="schedule-weekday">Hari</Label>
                  <AppSelect
                    id="schedule-weekday"
                    value={form.weekday}
                    onChange={(value) => setForm((current) => ({ ...current, weekday: value }))}
                    options={WEEKDAYS}
                    disabled={pending}
                  />
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-border bg-[var(--hafta-surface-soft)] p-3">
              <Label className="flex items-start gap-3 text-muted-foreground">
                <Checkbox
                  checked={form.enabled}
                  onCheckedChange={(enabled) => setForm((current) => ({ ...current, enabled }))}
                  disabled={pending}
                />
                <span>Aktifkan jadwal ini.</span>
              </Label>
              {form.enabled ? (
                <Label className="mt-4 flex items-start gap-3 leading-relaxed text-muted-foreground">
                  <Checkbox
                    checked={form.acknowledgeActivation}
                    onCheckedChange={(acknowledgeActivation) =>
                      setForm((current) => ({ ...current, acknowledgeActivation }))
                    }
                    disabled={pending}
                  />
                  <span>
                    Saya sudah meninjau konfigurasi worker, bucket, enkripsi, dan retensi sebelum mengaktifkan job
                    production.
                  </span>
                </Label>
              ) : null}
            </div>

            <DialogFooter className="gap-2 border-t border-border pt-3">
              <Button type="button" onClick={() => setFormOpen(false)} variant="outline">
                Batal
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Simpan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
