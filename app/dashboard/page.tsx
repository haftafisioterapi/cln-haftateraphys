import { requireSession } from '@/lib/auth/require-session';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { getDashboardStats } from '@/server/queries/dashboard-stats';
import { getRecentActivities } from '@/server/queries/recent-activities';
import {
  getPatientAppointmentRequests,
  getPatientBookingAvailability,
  getPatientPortalAppointments,
} from '@/server/queries/patient-portal';
import { getScopedTherapyProgress } from '@/server/queries/therapy-progress';
import { PatientDashboardOverview } from '@/components/patient/patient-dashboard-overview';
import {
  getCalendarAppointments,
  getUpcomingScheduleAppointments,
} from '@/server/queries/appointment-calendar';
import { getIndonesianHolidays } from '@/server/queries/indonesian-holidays';
import { TherapistAnalyticsBento } from '@/components/dashboard/therapist/therapist-analytics-bento';
import { TherapistMonthCalendar } from '@/components/dashboard/therapist/therapist-month-calendar';
import { DesktopOnly } from '@/components/dashboard/desktop-only';
import { NewAppointmentButton } from '@/components/dashboard/appointments/new-appointment-button';
import { SessionSchedule } from '@/components/dashboard/session-schedule';
import { SuperadminDashboardHome } from '@/components/dashboard/superadmin/superadmin-dashboard';
import Link from 'next/link';
import { Activity, CalendarClock, CalendarDays, CalendarPlus, ChevronRight, ClipboardCheck, Clock3, FilePenLine, Users } from 'lucide-react';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Selamat Malam';
  if (hour < 11) return 'Selamat Pagi';
  if (hour < 15) return 'Selamat Siang';
  if (hour < 18) return 'Selamat Sore';
  return 'Selamat Malam';
}

function getFormattedToday(): string {
  return new Date().toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

async function PatientDashboard({ userName }: { userName?: string }) {
  const [appointments, requests, progress, availability] = await Promise.all([
    getPatientPortalAppointments(),
    getPatientAppointmentRequests(),
    getScopedTherapyProgress({ page: 1, pageSize: 50 }),
    getPatientBookingAvailability(),
  ]);

  return (
    <PatientDashboardOverview
      userName={userName}
      appointments={appointments}
      requests={requests}
      availability={availability}
      records={progress.items}
    />
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { session, role } = await requireSession({ redirectToLogin: true });

  if (role === 'USER') {
    return (
      <PatientDashboard userName={session.user.name ?? ''} />
    );
  }

  // Beranda Superadmin adalah System Control Center, bukan dashboard klinis.
  // Komposisi ADMIN/THERAPIST/STAFF di bawah tidak berubah (AC-R08).
  if (role === 'SUPER_ADMIN') {
    return <SuperadminDashboardHome userName={session.user.name ?? ''} />;
  }

  const { month } = await searchParams;
  const currentMonth = new Date();
  const monthStr = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '')
    ? month!
    : `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`;

  const currentYear = new Date().getFullYear();
  const isTherapist = role === 'THERAPIST';
  const showCharts = role === 'ADMIN' || isTherapist;
  const canCreateAppt = hasPermission(role, PERMISSIONS.APPOINTMENT_CREATE);
  const canCompleteAppt = hasPermission(role, PERMISSIONS.APPOINTMENT_COMPLETE);
  const canReviewIntake = hasPermission(role, PERMISSIONS.INTAKE_READ);
  const canManageUsers = hasPermission(role, PERMISSIONS.USER_LIST);
  const canManageSettings = hasPermission(role, PERMISSIONS.SETTINGS_MANAGE);

  const [holidays, nextYearHolidays, calendarAppointments, upcomingAppointments, stats, activities] =
    await Promise.all([
      getIndonesianHolidays(currentYear),
      getIndonesianHolidays(currentYear + 1),
      getCalendarAppointments(monthStr),
      getUpcomingScheduleAppointments(),
      showCharts ? getDashboardStats() : Promise.resolve(null),
      getRecentActivities({ limit: 8, userId: session.user.id }),
    ]);

  const toKey = (value: Date | string) =>
    typeof value === 'string'
      ? value.slice(0, 10)
      : `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
          value.getDate(),
        ).padStart(2, '0')}`;
  const todayKey = toKey(new Date());
  const todayAppointments = calendarAppointments.filter(
    (appointment) => toKey(appointment.scheduledDate) === todayKey,
  );
  const nextAppointment = upcomingAppointments[0] ?? null;
  const activePatients = stats?.kpis.activePatients ?? 0;
  const draftRecords = stats?.kpis.draftRecords ?? 0;
  const firstName = session.user.name?.split(' ')[0] || 'Tim Hafta';

  const formatAppointmentDate = (value: Date | string) => {
    const date = typeof value === 'string' ? new Date(`${value.slice(0, 10)}T00:00:00`) : value;
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  };

  return (
    <div className="space-y-4 pb-28 sm:space-y-5 lg:pb-6">
      <header className="flex flex-col gap-4 border-b border-border pb-3 pt-3 sm:flex-row sm:items-end sm:justify-between sm:pb-5 sm:pt-4">
        <div className="min-w-0 flex-1">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--hafta-50)] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground sm:hidden">
            <CalendarDays className="h-3 w-3" />
            {getFormattedToday()}
          </p>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
            Halo, {firstName}
          </h1>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {draftRecords > 0
              ? `${draftRecords} rekam medis menunggu finalisasi.`
              : 'Semua rekam medis sudah difinalisasi.'}
            {nextAppointment
              ? ` Sesi berikutnya ${formatAppointmentDate(nextAppointment.scheduledDate)} pukul ${nextAppointment.startTime.slice(0, 5)}.`
              : ' Belum ada jadwal mendatang.'}
          </p>
        </div>
        <div className="flex w-full flex-row items-center gap-2 sm:w-auto sm:shrink-0">
          {canCreateAppt ? (
            <NewAppointmentButton className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--hafta-300)] px-3 text-xs font-bold text-foreground  transition-colors hover:bg-[var(--hafta-400)] sm:flex-none sm:px-4">
              <CalendarPlus className="h-4 w-4" /> Buat Appointment
            </NewAppointmentButton>
          ) : null}
          {canReviewIntake ? (
            <Link
              href="/dashboard/intake"
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-bold text-foreground transition-colors hover:bg-accent sm:flex-none sm:px-4"
            >
              <ClipboardCheck className="h-4 w-4" /> Tinjau Intake
            </Link>
          ) : null}
        </div>
      </header>

      <h2 className="sr-only">Ringkasan dashboard</h2>

      <section
        aria-label="Ringkasan cepat"
        className="-mx-3 flex touch-pan-x snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-3 pb-1 scroll-px-3 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0 lg:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <article className="flex min-w-[230px] snap-start flex-col justify-between rounded-3xl border border-[var(--hafta-400)] bg-[var(--hafta-300)] p-3.5 text-[var(--hafta-950)] lg:min-w-0">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-foreground/70">
                Sesi berikutnya
              </p>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card/70 text-foreground">
                <CalendarClock className="h-4 w-4" />
              </span>
            </div>
            {nextAppointment ? (
              <SessionSchedule
                scheduledDate={nextAppointment.scheduledDate}
                startTime={nextAppointment.startTime}
                durationMinutes={nextAppointment.durationMinutes}
              />
            ) : (
              <h3 className="mt-2 text-xl font-extrabold leading-tight sm:text-2xl">Belum ada jadwal</h3>
            )}
            <p className="mt-1 text-xs leading-relaxed text-foreground/80">
              {nextAppointment?.patientName ?? 'Tambahkan jadwal baru'}
            </p>
          </div>
          <Link
            href="/dashboard/appointments"
            className="mt-4 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full border border-[var(--hafta-900)]/15 bg-card/80 text-xs font-bold transition-colors hover:bg-card"
          >
            Lihat jadwal
          </Link>
        </article>

        <article className="flex min-w-[230px] snap-start flex-col justify-between rounded-3xl border border-border bg-card p-3.5 lg:min-w-0">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                Rekam medis draft
              </p>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--hafta-50)] text-foreground">
                <FilePenLine className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-extrabold leading-none text-foreground">
              {draftRecords}
              <span className="ml-1 text-xs font-semibold text-muted-foreground">berkas</span>
            </p>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              {draftRecords > 0 ? 'Belum difinalisasi.' : 'Tidak ada draft tertunda.'}
            </p>
          </div>
          <Link
            href="/dashboard/progress"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-full bg-[var(--hafta-50)] px-4 text-xs font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)]"
          >
            Lihat rekam medis
          </Link>
        </article>

        <article className="flex min-w-[230px] snap-start flex-col justify-between rounded-3xl border border-border bg-card p-3.5 lg:min-w-0">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                Sesi hari ini
              </p>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--hafta-50)] text-foreground">
                <Clock3 className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-extrabold leading-none text-foreground">
              {todayAppointments.length}
              <span className="ml-1 text-xs font-semibold text-muted-foreground">sesi</span>
            </p>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              {todayAppointments.length > 0
                ? `Mulai ${todayAppointments[0].startTime.slice(0, 5)}.`
                : 'Tidak ada sesi terjadwal hari ini.'}
            </p>
          </div>
          <Link
            href="/dashboard/appointments"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-full bg-[var(--hafta-50)] px-4 text-xs font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)]"
          >
            Lihat kalender
          </Link>
        </article>

        <article className="flex min-w-[230px] snap-start flex-col justify-between rounded-3xl border border-border bg-card p-3.5 lg:min-w-0">
          <div>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[9px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                Pasien aktif
              </p>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--hafta-50)] text-foreground">
                <Users className="h-4 w-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-extrabold leading-none text-foreground">
              {activePatients}
              <span className="ml-1 text-xs font-semibold text-muted-foreground">pasien</span>
            </p>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              Total pasien yang sedang dalam program.
            </p>
          </div>
          <Link
            href="/dashboard/patients"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-full bg-[var(--hafta-50)] px-4 text-xs font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)]"
          >
            Lihat pasien
          </Link>
        </article>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <section className="-mx-3 rounded-none border-y border-border bg-card p-3 sm:mx-0 sm:rounded-3xl sm:border sm:p-5">
            <div className="px-1">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    Kalender
                  </p>
                  <h2 className="mt-1 text-base font-bold text-foreground">Jadwal terapi</h2>
                </div>
                <Link
                  href="/dashboard/appointments"
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-[var(--hafta-50)] px-3 text-[11px] font-bold text-foreground transition-colors hover:bg-accent"
                >
                  Semua jadwal
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Pilih tanggal untuk melihat sesi pasien pada hari tersebut.
              </p>
            </div>
            <div className="mt-3">
              <TherapistMonthCalendar
                appointments={[...upcomingAppointments, ...calendarAppointments].filter(
                  (appointment, index, list) =>
                    list.findIndex((item) => item.id === appointment.id) === index,
                )}
                holidays={[...holidays, ...nextYearHolidays]}
              />
            </div>
          </section>

          {showCharts && !isTherapist && stats ? (
            <DesktopOnly>
              <TherapistAnalyticsBento stats={stats} isTherapist={false} panel="trend" />
            </DesktopOnly>
          ) : null}
        </div>

        <aside className="min-w-0 space-y-4 lg:col-span-4 lg:sticky lg:top-[88px] lg:self-start">
          {stats ? (
            <DesktopOnly>
              <TherapistAnalyticsBento stats={stats} isTherapist={isTherapist} panel="status" />
            </DesktopOnly>
          ) : null}

          <section className="rounded-3xl border border-border bg-card p-3.5 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                  Aktivitas
                </p>
                <h2 className="mt-1 text-base font-bold text-foreground">Terbaru</h2>
              </div>
              <Link
                href="/dashboard/notifications"
                className="inline-flex h-9 items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-foreground hover:bg-accent"
              >
                Semua
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <ul className="mt-3 space-y-2">
              {activities.slice(0, 4).map((activity) => (
                <li
                  key={activity.id}
                  className="flex items-start gap-3 rounded-2xl bg-[var(--hafta-50)] px-3 py-2.5"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-card text-foreground">
                    <Activity className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-xs font-semibold leading-snug text-foreground">
                      {activity.description}
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10px] text-muted-foreground">
                      <span className="font-medium">{activity.actorName ?? 'Sistem'}</span>
                      <span className="text-muted-foreground/50">•</span>
                      <span>
                        {new Date(activity.createdAt).toLocaleString('id-ID', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </p>
                  </div>
                </li>
              ))}
              {activities.length === 0 ? (
                <li className="py-4 sm:py-6 text-center text-xs text-muted-foreground">
                  Belum ada aktivitas terbaru.
                </li>
              ) : null}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
