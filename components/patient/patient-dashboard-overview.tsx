'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Accessibility,
  ArrowRight,
  BicepsFlexed,
  CalendarDays,
  CalendarPlus,
  ChartNoAxesCombined,
  CheckCircle2,
  Clock3,
  Footprints,
  HeartPulse,
  LockKeyhole,
  Stethoscope,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GlobalModal } from '@/components/ui/global-modal';
import { CountdownTimer } from '@/components/ui/countdown-timer';
import { appointmentRequestExpiresAt } from '@/server/appointment-status';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { PatientBookingPanel } from '@/components/patient/patient-booking-panel';
import { useToast } from '@/components/ui/toast';
import { cancelPatientAppointmentRequest } from '@/server/actions/appointment-requests';
import { deltaForMetric, metricTone, TONE_PILL } from '@/components/patient/medical-record-utils';
import type {
  AvailabilityDate,
  PatientAppointmentRequestView,
  PatientPortalAppointment,
} from '@/server/queries/patient-portal';
import type { TherapyProgressView } from '@/server/queries/therapy-progress';

function toDateKey(value: Date | string) {
  if (typeof value === 'string') return value.slice(0, 10);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
    value.getDate(),
  ).padStart(2, '0')}`;
}

function formatLongDate(value: Date | string) {
  const date = typeof value === 'string' ? new Date(`${value.slice(0, 10)}T00:00:00`) : value;
  return date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatDateTimeWithTime(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  const day = date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const time = date.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${day} · ${time.replace('.', ':')} WIB`;
}

function formatTime(value: string) {
  return value.slice(0, 5);
}

type ScheduleView = {
  pending: boolean;
  therapistName: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  type: string;
  request: PatientAppointmentRequestView | null;
};

const CARD = 'hafta-card';

type ChartMetricKey = 'pain' | 'rom' | 'strength';
type ProgressField = 'painScore' | 'rangeOfMotionScore' | 'strengthScore';

const PROGRESS_METRICS: {
  key: ChartMetricKey;
  label: string;
  field: ProgressField;
  color: string;
}[] = [
  { key: 'pain', label: 'Nyeri', field: 'painScore', color: 'var(--hafta-org-500)' },
  { key: 'rom', label: 'Rentang Gerak', field: 'rangeOfMotionScore', color: 'var(--hafta-grn-500)' },
  { key: 'strength', label: 'Kekuatan', field: 'strengthScore', color: 'var(--hafta-ble-500)' },
];

const CONDITION_METRICS: {
  key: 'pain' | 'rom' | 'strength' | 'function';
  label: string;
  field: keyof TherapyProgressView;
  icon: typeof HeartPulse;
}[] = [
  { key: 'pain', label: 'Tingkat Nyeri', field: 'painScore', icon: HeartPulse },
  { key: 'rom', label: 'Rentang Gerak', field: 'rangeOfMotionScore', icon: Accessibility },
  { key: 'strength', label: 'Kekuatan Otot', field: 'strengthScore', icon: BicepsFlexed },
  { key: 'function', label: 'Kemampuan Fungsional', field: 'functionScore', icon: Footprints },
];

function metricChangeLabel(
  key: string,
  current: number,
  previous: number | null,
): { text: string; tone: 'good' | 'alert' | 'muted' } | null {
  if (previous === null) return null;
  const change = deltaForMetric(key, current, previous);
  if (!change) return { text: 'Sama dengan evaluasi sebelumnya', tone: 'muted' };
  const amount = Math.abs(change.value);
  if (key === 'pain') {
    return {
      text: `${change.direction === 'down' ? 'Berkurang' : 'Bertambah'} ${amount} poin`,
      tone: change.isGood ? 'good' : 'alert',
    };
  }
  return {
    text: `${change.direction === 'up' ? 'Naik' : 'Turun'} ${amount} poin`,
    tone: change.isGood ? 'good' : 'alert',
  };
}

function ProgressTooltip({
  active,
  payload,
  metricLabel,
}: {
  active?: boolean;
  payload?: readonly { payload?: { fullDate?: string; sessionLabel?: string; value?: number } }[];
  metricLabel: string;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-[0_8px_24px_rgba(24,23,0,0.12)]">
      <p className="text-[10px] font-medium text-muted-foreground">
        {point.sessionLabel} · {point.fullDate}
      </p>
      <p className="mt-0.5 text-xs font-bold text-foreground">
        {metricLabel}: {point.value}/10
      </p>
    </div>
  );
}

export function PatientDashboardOverview({
  userName,
  appointments,
  requests,
  availability,
  records,
}: {
  userName?: string | null;
  appointments: PatientPortalAppointment[];
  requests: PatientAppointmentRequestView[];
  availability: AvailabilityDate[];
  records: TherapyProgressView[];
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [isRescheduling, setIsRescheduling] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [cancelPending, startCancelTransition] = useTransition();
  const [activeMetric, setActiveMetric] = useState<ChartMetricKey>('pain');

  const today = toDateKey(new Date());
  const pendingRequest = requests.find((request) => request.status === 'PENDING') ?? null;
  const latestExpiredRequest = requests.find((request) => request.status === 'EXPIRED') ?? null;
  const upcoming =
    appointments
      .filter(
        (appointment) =>
          ['SCHEDULED', 'CONFIRMED'].includes(appointment.status) &&
          toDateKey(appointment.scheduledDate) >= today,
      )
      .sort((a, b) =>
        `${toDateKey(a.scheduledDate)}${a.startTime}`.localeCompare(
          `${toDateKey(b.scheduledDate)}${b.startTime}`,
        ),
      )[0] ?? null;

  const hasActiveSchedule = Boolean(upcoming);
  const showBookingPanel =
    (!hasActiveSchedule && !pendingRequest) || (isRescheduling && !pendingRequest);

  const schedule: ScheduleView | null = pendingRequest
    ? {
        pending: true,
        therapistName: pendingRequest.therapistName ?? 'Fisioterapis Hafta',
        date: pendingRequest.requestedDate,
        startTime: pendingRequest.startTime,
        durationMinutes: pendingRequest.durationMinutes,
        type: pendingRequest.type,
        request: pendingRequest,
      }
    : upcoming
      ? {
          pending: false,
          therapistName: upcoming.therapistName ?? 'Fisioterapis Hafta',
          date: upcoming.scheduledDate,
          startTime: upcoming.startTime,
          durationMinutes: upcoming.durationMinutes,
          type: upcoming.type,
          request: null,
        }
      : null;

  const chronologicalRecords = useMemo(
    () =>
      [...records].sort(
        (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime(),
      ),
    [records],
  );
  const latestRecord = chronologicalRecords[chronologicalRecords.length - 1] ?? null;
  const previousRecord =
    chronologicalRecords.length > 1 ? chronologicalRecords[chronologicalRecords.length - 2] : null;

  const activeProgressMetric = PROGRESS_METRICS.find((metric) => metric.key === activeMetric)!;
  const activeLatestValue = latestRecord
    ? Number(latestRecord[activeProgressMetric.field] ?? 0)
    : null;
  const activePreviousValue = previousRecord
    ? Number(previousRecord[activeProgressMetric.field] ?? 0)
    : null;
  const activeChange =
    activeLatestValue !== null && previousRecord
      ? metricChangeLabel(activeProgressMetric.key, activeLatestValue, activePreviousValue)
      : null;

  const progressChartData = chronologicalRecords.map((record, index) => ({
    sessionLabel: `Sesi ${record.visitNumber ?? index + 1}`,
    fullDate: formatLongDate(record.recordedAt),
    value: Number(record[activeProgressMetric.field] ?? 0),
  }));

  function handleCancelPendingRequest() {
    if (!pendingRequest) return;
    startCancelTransition(async () => {
      try {
        await cancelPatientAppointmentRequest(pendingRequest.id);
        setDetailOpen(false);
        showToast('success', 'Pengajuan jadwal dibatalkan.');
        router.refresh();
      } catch (error) {
        showToast(
          'error',
          error instanceof Error ? error.message : 'Pengajuan tidak dapat dibatalkan.',
        );
      }
    });
  }

  return (
    <div className="w-full space-y-5 pb-8 sm:space-y-6">
      {/* ── 1. HEADER SAPAAN — flat, tanpa kartu ── */}
      <header className="pt-3 sm:pt-4">
        <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          <CalendarDays className="h-3 w-3" />
          {formatLongDate(today)}
        </p>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Halo, {userName?.split(' ')[0] || 'Pasien'}
        </h1>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
          Pilih jadwal terapi Anda bersama fisioterapis kami dan pantau hasil evaluasi rekam medis
          Anda.
        </p>
      </header>

      {/* ── 2. DUA KOLOM: kiri pemilihan jadwal (lebar), kanan metrik (ramping) ── */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
        <div className="min-w-0 space-y-5 lg:col-span-8">
      {/* ── 3a. JADWAL TERAPI (SMART STATE) ── */}
      <section aria-label="Jadwal terapi" data-tour="patient-schedule">
        {showBookingPanel ? (
          <>
            {latestExpiredRequest ? (
              <div className="mb-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
                <p className="text-xs font-bold text-red-800">Pengajuan sebelumnya kedaluwarsa</p>
                <p className="mt-1 text-[11px] leading-relaxed text-red-700">
                  Pengajuan pada {formatLongDate(latestExpiredRequest.requestedDate)} pukul{' '}
                  {latestExpiredRequest.startTime.slice(0, 5)} WIB tidak dikonfirmasi terapis dalam
                  24 jam sehingga otomatis dibatalkan. Silakan pilih tanggal dan jam baru di bawah,
                  lalu ajukan kembali.
                </p>
              </div>
            ) : null}
            <PatientBookingPanel
              availability={availability}
              mode={isRescheduling ? 'RESCHEDULE' : 'CREATE'}
              rescheduleAppointment={isRescheduling ? upcoming : null}
              onRescheduleCancel={() => setIsRescheduling(false)}
              onRequestSubmitted={() => setIsRescheduling(false)}
            />
          </>
        ) : schedule ? (
          <article className={cnCard('p-4 sm:p-5')}>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Jadwal Terapi Anda
                </p>
                <h2 className="mt-0.5 text-base font-bold text-foreground">
                  {schedule.pending ? 'Pengajuan Jadwal Terapi' : 'Sesi Terapi Terjadwal'}
                </h2>
              </div>
              {schedule.pending ? (
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--hafta-50)] px-2.5 py-1 text-[10px] font-semibold text-[var(--hafta-700)]">
                  <Clock3 className="h-3 w-3" />
                  Menunggu Konfirmasi Terapis
                </span>
              ) : (
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[var(--hafta-grn-50)] px-2.5 py-1 text-[10px] font-semibold text-[var(--hafta-grn-700)]">
                  <CheckCircle2 className="h-3 w-3" />
                  Terjadwal Resmi
                </span>
              )}
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
              {[
                { icon: Stethoscope, label: 'Fisioterapis', value: schedule.therapistName },
                { icon: CalendarDays, label: 'Hari & Tanggal', value: formatLongDate(schedule.date) },
                {
                  icon: Clock3,
                  label: 'Jam & Durasi',
                  value: `${formatTime(schedule.startTime)} WIB · ${schedule.durationMinutes} menit`,
                },
              ].map((item) => (
                <div key={item.label} className="hafta-tint px-3 py-2.5">
                  <dt className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    <item.icon className="h-3 w-3" />
                    {item.label}
                  </dt>
                  <dd className="mt-1 truncate text-[13px] font-bold text-foreground">{item.value}</dd>
                </div>
              ))}
            </dl>

            {schedule.pending && schedule.request ? (
              <div className="mt-3">
                <CountdownTimer
                  expiresAt={appointmentRequestExpiresAt(schedule.request.createdAt).getTime()}
                  label="Sisa waktu konfirmasi terapis"
                  tone="warning"
                  onExpire={() => router.refresh()}
                />
              </div>
            ) : null}

            <div className="mt-4 flex flex-col gap-2.5 border-t border-border/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-1.5">
                <Button
                  type="button"
                  disabled={schedule.pending}
                  onClick={() => setIsRescheduling(true)}
                  className="w-full sm:w-auto"
                >
                  {schedule.pending ? (
                    <>
                      <LockKeyhole className="h-4 w-4" />
                      Menunggu ACC Terapis
                    </>
                  ) : (
                    <>
                      <CalendarPlus className="h-4 w-4" />
                      Ubah Jadwal
                    </>
                  )}
                </Button>
                {schedule.pending ? (
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    Perubahan jadwal dapat dilakukan setelah terapis mengonfirmasi pengajuan ini.
                  </p>
                ) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDetailOpen(true)}
                className="w-full sm:w-auto"
              >
                Lihat Detail
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </article>
        ) : null}
      </section>

        </div>

        {/* ── KOLOM KANAN (ramping): metrik perhitungan evaluasi ── */}
        <aside aria-label="Metrik evaluasi" data-tour="patient-overview" className="min-w-0 space-y-4 lg:col-span-4">
          {/* Perkembangan Terapi — satu indikator per waktu */}
          <section className={cnCard('p-4 sm:p-5')}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Perkembangan Terapi
                </p>
                <h2 className="mt-1 text-sm font-bold text-foreground">
                  {activeProgressMetric.label}
                </h2>
              </div>
              {activeLatestValue !== null ? (
                <div className="shrink-0 text-right">
                  <p className="text-2xl font-extrabold leading-none tracking-tight text-foreground">
                    {activeLatestValue}
                    <span className="text-xs font-semibold text-muted-foreground">/10</span>
                  </p>
                  <p className="mt-1 text-[9px] font-medium text-muted-foreground">Nilai terakhir</p>
                </div>
              ) : null}
            </div>

            {latestRecord ? (
              <>
                <div
                  role="group"
                  aria-label="Metrik perkembangan terapi"
                  className="mt-3 grid w-full grid-cols-3 gap-1 rounded-full bg-[var(--hafta-50)] p-1"
                >
                  {PROGRESS_METRICS.map((metric) => {
                    const active = activeMetric === metric.key;
                    return (
                      <button
                        key={metric.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActiveMetric(metric.key)}
                        className={cn(
                          'min-h-11 rounded-full px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors',
                          'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring',
                          active
                            ? 'bg-[var(--hafta-300)] text-foreground'
                            : 'text-[var(--hafta-700)] hover:bg-[var(--hafta-100)]',
                        )}
                      >
                        {metric.label}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 flex min-h-5 items-center justify-between gap-2">
                  <p className="text-[10px] text-muted-foreground">
                    {chronologicalRecords.length > 1
                      ? `${chronologicalRecords.length} evaluasi`
                      : 'Baru satu evaluasi'}
                  </p>
                  {activeChange ? (
                    <span
                      className={cn(
                        'text-[10px] font-semibold',
                        activeChange.tone === 'good'
                          ? 'text-[var(--hafta-grn-700)]'
                          : activeChange.tone === 'alert'
                            ? 'text-[var(--hafta-red-700)]'
                            : 'text-muted-foreground',
                      )}
                    >
                      {activeChange.text}
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground">
                      {chronologicalRecords.length > 1 ? 'Tidak berubah' : 'Belum ada pembanding'}
                    </span>
                  )}
                </div>

                <div className="mt-2 h-36 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={progressChartData} margin={{ top: 6, right: 4, left: -20, bottom: 0 }}>
                      <defs>
                        <linearGradient id={`progress-fill-${activeMetric}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={activeProgressMetric.color} stopOpacity={0.22} />
                          <stop offset="95%" stopColor={activeProgressMetric.color} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis
                        dataKey="sessionLabel"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 9, fill: 'var(--muted-foreground)' }}
                        interval="preserveStartEnd"
                        minTickGap={16}
                      />
                      <YAxis
                        domain={[0, 10]}
                        ticks={[0, 5, 10]}
                        width={24}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fontSize: 9, fill: 'var(--muted-foreground)' }}
                      />
                      <Tooltip
                        cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
                        content={<ProgressTooltip metricLabel={activeProgressMetric.label} />}
                      />
                      <Area
                        type="linear"
                        dataKey="value"
                        stroke={activeProgressMetric.color}
                        strokeWidth={2}
                        fill={`url(#progress-fill-${activeMetric})`}
                        dot={{ r: 2.5, fill: activeProgressMetric.color, strokeWidth: 0 }}
                        activeDot={{ r: 4 }}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                {chronologicalRecords.length === 1 ? (
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    Grafik tren akan terbentuk setelah ada evaluasi berikutnya.
                  </p>
                ) : null}
              </>
            ) : (
              <div className="mt-4 flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 px-3 py-7 text-center">
                <ChartNoAxesCombined aria-hidden="true" className="h-6 w-6 text-muted-foreground/60" />
                <p className="mt-2 max-w-[240px] text-[11px] leading-relaxed text-muted-foreground">
                  Grafik perkembangan akan tersedia setelah fisioterapis melakukan evaluasi terapi.
                </p>
              </div>
            )}
          </section>

          {/* Kondisi Terkini — empat indikator evaluasi terakhir */}
          <section className={cnCard('p-4 sm:p-5')}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Kondisi Terkini
              </p>
              <span className="shrink-0 rounded-full bg-[var(--hafta-50)] px-2 py-0.5 text-[9px] font-semibold text-[var(--hafta-700)]">
                {latestRecord ? formatLongDate(latestRecord.recordedAt) : 'Belum ada'}
              </span>
            </div>
            {!latestRecord ? (
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                Menunggu hasil evaluasi pertama.
              </p>
            ) : null}
            <div className="mt-3 space-y-2.5">
              {CONDITION_METRICS.map((metric) => {
                const value = latestRecord ? Number(latestRecord[metric.field] ?? 0) : null;
                const previous = previousRecord ? Number(previousRecord[metric.field] ?? 0) : null;
                const change = value !== null ? metricChangeLabel(metric.key, value, previous) : null;
                const tone = value !== null ? metricTone(metric.key, value) : null;
                const Icon = metric.icon;
                const toneSurface =
                  tone?.tone === 'good'
                    ? 'bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-700)]'
                    : tone?.tone === 'alert'
                      ? 'bg-[var(--hafta-red-50)] text-[var(--hafta-red-700)]'
                      : 'bg-[var(--hafta-50)] text-[var(--hafta-700)]';
                return (
                  <div key={metric.key} className="rounded-2xl border border-border/70 bg-card p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', toneSurface)}>
                          <Icon aria-hidden="true" className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <span className="block text-[11px] font-semibold leading-tight text-foreground">
                            {metric.label}
                          </span>
                          {tone ? (
                            <span className={cn('mt-1 inline-flex rounded-full px-1.5 py-0.5 text-[9px] font-semibold', TONE_PILL[tone.tone])}>
                              {tone.label}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 text-lg font-extrabold tabular-nums',
                          value === null
                            ? 'text-muted-foreground'
                            : tone?.tone === 'good'
                              ? 'text-[var(--hafta-grn-700)]'
                              : tone?.tone === 'alert'
                                ? 'text-[var(--hafta-red-700)]'
                                : 'text-[var(--hafta-700)]',
                        )}
                      >
                        {value !== null ? (
                          <>
                            {value}
                            <span className="text-[9px] font-medium text-muted-foreground">/10</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </span>
                    </div>
                    {change ? (
                      <p
                        className={cn(
                          'mt-1.5 text-[10px] font-semibold',
                          change.tone === 'good'
                            ? 'text-[var(--hafta-grn-700)]'
                            : change.tone === 'alert'
                              ? 'text-[var(--hafta-red-700)]'
                              : 'text-muted-foreground',
                        )}
                      >
                        {change.text}
                      </p>
                    ) : value !== null ? (
                      <p className="mt-1.5 text-[10px] text-muted-foreground">Belum ada pembanding</p>
                    ) : null}
                    {value !== null ? (
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-stone-200/70">
                        <span
                          className={cn(
                            'block h-full rounded-full',
                            tone?.tone === 'good'
                              ? 'bg-[var(--hafta-grn-500)]'
                              : tone?.tone === 'alert'
                                ? 'bg-[var(--hafta-red-400)]'
                                : 'bg-[var(--hafta-300)]',
                          )}
                          style={{ width: `${Math.max(4, Math.min(10, value) * 10)}%` }}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        </aside>

      </div>{/* end grid 12 kolom */}

      {/* ── MODAL GLOBAL: detail jadwal ── */}
      <GlobalModal
        isOpen={detailOpen}
        onClose={() => setDetailOpen(false)}
        icon={<CalendarDays className="h-4 w-4" />}
        title="Detail Jadwal Terapi"
        subtitle="Rincian jadwal dan status pengajuan terapi Anda."
        badge={
          schedule?.pending ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--hafta-50)] px-2 py-0.5 text-[10px] font-semibold text-[var(--hafta-700)]">
              <Clock3 className="h-3 w-3" />
              Menunggu Konfirmasi
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--hafta-grn-50)] px-2 py-0.5 text-[10px] font-semibold text-[var(--hafta-grn-700)]">
              <CheckCircle2 className="h-3 w-3" />
              Terjadwal Resmi
            </span>
          )
        }
        footer={
          schedule?.pending && pendingRequest ? (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={handleCancelPendingRequest}
                disabled={cancelPending}
                className="text-[var(--hafta-red-700)] hover:bg-[var(--hafta-red-50)] hover:text-[var(--hafta-red-700)]"
              >
                {cancelPending ? 'Membatalkan…' : 'Batalkan Pengajuan'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setDetailOpen(false)}>
                Tutup
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" onClick={() => setDetailOpen(false)}>
              Tutup
            </Button>
          )
        }
      >
        {schedule ? (
          <dl className="divide-y divide-border/70">
            <div className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4">
              <dt className="text-[11px] font-medium text-muted-foreground sm:pt-px">Fisioterapis</dt>
              <dd className="text-[13px] font-semibold text-foreground">{schedule.therapistName}</dd>
            </div>
            <div className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4">
              <dt className="text-[11px] font-medium text-muted-foreground sm:pt-px">Hari &amp; Tanggal</dt>
              <dd className="text-[13px] font-semibold text-foreground">{formatLongDate(schedule.date)}</dd>
            </div>
            <div className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4">
              <dt className="text-[11px] font-medium text-muted-foreground sm:pt-px">Jam &amp; Durasi</dt>
              <dd className="text-[13px] font-semibold tabular-nums text-foreground">
                {formatTime(schedule.startTime)} WIB · {schedule.durationMinutes} menit
              </dd>
            </div>
            {schedule.pending && schedule.request?.rescheduleFromDate ? (
              <div className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4">
                <dt className="text-[11px] font-medium text-muted-foreground sm:pt-px">Jadwal Semula</dt>
                <dd className="text-[13px] font-semibold tabular-nums text-foreground">
                  {formatLongDate(schedule.request.rescheduleFromDate)} ·{' '}
                  {formatTime(schedule.request.rescheduleFromTime ?? '')} WIB
                </dd>
              </div>
            ) : null}
            {schedule.pending && schedule.request ? (
              <div className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-4">
                <dt className="text-[11px] font-medium text-muted-foreground sm:pt-px">Diajukan Pada</dt>
                <dd className="text-[13px] font-semibold tabular-nums text-foreground">
                  {formatDateTimeWithTime(schedule.request.createdAt)}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </GlobalModal>
    </div>
  );
}

function cnCard(extra: string) {
  return `${CARD} ${extra}`;
}
