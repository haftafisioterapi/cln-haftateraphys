import {
  FormActionsSkeleton,
  FormFieldsSkeleton,
  PageHeaderSkeleton,
  PaginationSkeleton,
  SearchRowSkeleton,
  SkeletonBlock,
  SkeletonLine,
  SkeletonPanel,
} from './skeleton-primitives';

export type RouteSkeletonVariant =
  | 'patients'
  | 'archived-patients'
  | 'patient-detail'
  | 'form'
  | 'appointments'
  | 'patient-appointments'
  | 'patient-dashboard'
  | 'staff-dashboard'
  | 'superadmin-dashboard'
  | 'calendar'
  | 'progress'
  | 'profile'
  | 'intake'
  | 'intake-review'
  | 'patient-intake'
  | 'history'
  | 'notifications'
  | 'settings'
  | 'security'
  | 'audit-logs'
  | 'users'
  | 'backup-recovery'
  | 'backup-history'
  | 'backup-schedule'
  | 'backup-restore'
  | 'print';

/** Kumpulan kartu grid yang dipakai beberapa halaman (patients, intake, progress). */
function CardGridSkeleton({
  count = 6,
  className = 'grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 xl:grid-cols-3',
  cardClassName = 'h-56 p-4 sm:p-5',
}: {
  count?: number;
  className?: string;
  cardClassName?: string;
}) {
  return (
    <div className={className}>
      {Array.from({ length: count }, (_, index) => (
        <SkeletonPanel key={index} className={cardClassName}>
          <div className="flex items-start justify-between">
            <div className="space-y-2">
              <SkeletonBlock className="h-5 w-36 rounded-md bg-stone-200" />
              <SkeletonLine className="w-24 bg-stone-100" />
            </div>
            <SkeletonBlock className="h-6 w-20 rounded-full bg-stone-100" />
          </div>
          <div className="mt-5 space-y-3">
            <SkeletonLine className="w-full" />
            <SkeletonLine className="w-4/5 bg-stone-100" />
            <SkeletonLine className="w-2/3 bg-stone-100" />
          </div>
        </SkeletonPanel>
      ))}
    </div>
  );
}

function PatientCardsSkeleton({
  action = 'single',
  showFilters = true,
  archives = false,
}: {
  action?: 'none' | 'single';
  showFilters?: boolean;
  archives?: boolean;
}) {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton action={action} />
      {showFilters ? <SearchRowSkeleton /> : null}
      <div className="space-y-3">
        <SkeletonLine className="w-48 sm:w-56" />
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
          {[0, 1, 2, 3].map((item) => (
            <li key={item}>
              <SkeletonPanel className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <SkeletonBlock className="h-11 w-11 shrink-0 rounded-2xl bg-stone-100" />
                    <div className="min-w-0 space-y-2">
                      <SkeletonBlock className="h-4 w-32 max-w-full rounded-md bg-stone-200" />
                      <SkeletonLine className="w-24 bg-stone-100" />
                    </div>
                  </div>
                  <SkeletonBlock className="h-6 w-20 shrink-0 rounded-full bg-stone-100" />
                </div>

                <div className="mt-3 space-y-2 rounded-2xl bg-stone-50 p-3">
                  {(archives ? [0, 1] : [0, 1, 2]).map((row) => (
                    <div key={row} className="flex min-w-0 items-center gap-2">
                      <SkeletonBlock className="h-3.5 w-3.5 shrink-0 rounded-sm bg-stone-200/60" />
                      <SkeletonLine className={row === 0 ? 'w-full max-w-[220px]' : 'w-40 max-w-full bg-stone-100'} />
                    </div>
                  ))}
                </div>

                <div
                  className={
                    archives
                      ? 'mt-3 flex items-center justify-start gap-2'
                      : 'mt-3 flex items-center justify-between gap-2'
                  }
                >
                  <SkeletonBlock className="h-10 w-28 rounded-full bg-stone-200/80" />
                  {archives ? null : <SkeletonBlock className="h-10 w-10 shrink-0 rounded-full bg-stone-100" />}
                </div>
              </SkeletonPanel>
            </li>
          ))}
        </ul>
        <PaginationSkeleton />
      </div>
    </div>
  );
}

function PatientsSkeleton() {
  return <PatientCardsSkeleton action="single" />;
}

function ArchivedPatientsSkeleton() {
  return <PatientCardsSkeleton action="none" showFilters={false} archives />;
}

function PrintSkeleton() {
  // Pratinjau PDF memenuhi layar: satu kartu viewer, bukan lembar A4.
  return (
    <div className="flex min-h-dvh flex-col bg-stone-100">
      <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col px-3 py-3 sm:px-5 sm:py-5">
        <div className="flex min-h-[70vh] flex-1 flex-col overflow-hidden rounded-xl border border-stone-200 bg-white">
          <div className="flex items-center justify-between border-b border-stone-200 px-4 py-2.5">
            <SkeletonLine className="w-40" />
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-8 w-8 rounded-md bg-stone-100" />
              <SkeletonBlock className="h-8 w-20 rounded-md bg-stone-100" />
              <SkeletonBlock className="h-8 w-8 rounded-md bg-stone-100" />
            </div>
          </div>
          <div className="flex flex-1 items-center justify-center bg-stone-50 p-4">
            <SkeletonBlock className="h-full min-h-[60vh] w-full max-w-3xl rounded-lg bg-stone-200/70" />
          </div>
        </div>
      </div>
    </div>
  );
}

function PatientDetailSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <SkeletonPanel key={item} className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <SkeletonBlock className="h-4 w-24 rounded-md bg-stone-200/80" />
              <SkeletonBlock className="h-5 w-5 rounded-md bg-stone-100" />
            </div>
            <SkeletonLine className="mt-2 w-full bg-stone-100" />
            <div className="mt-4 flex items-center justify-between">
              <SkeletonBlock className="h-2.5 w-28 rounded-md bg-stone-100" />
            </div>
          </SkeletonPanel>
        ))}
      </div>

      <SkeletonPanel className="rounded-3xl p-4 sm:p-6">
        <SkeletonBlock className="h-5 w-40 rounded-md bg-stone-200" />
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((item) => (
            <div key={item} className={item === 4 ? 'space-y-1 sm:col-span-2' : 'space-y-1'}>
              <SkeletonBlock className="h-4 w-32 rounded-md bg-stone-200/70" />
              <SkeletonBlock className="h-4 w-44 max-w-full rounded-md bg-stone-100" />
            </div>
          ))}
        </div>
      </SkeletonPanel>

      <SkeletonPanel className="rounded-3xl p-4 sm:p-6">
        <div className="flex items-center gap-2">
          <SkeletonBlock className="h-5 w-5 rounded-md bg-stone-100" />
          <SkeletonBlock className="h-5 w-36 rounded-md bg-stone-200" />
        </div>
        <div className="mt-5">
          <FormFieldsSkeleton fields={4} />
          <div className="mt-4 flex justify-end border-t border-stone-100 pt-4">
            <SkeletonBlock className="h-10 w-36 rounded-full bg-stone-200" />
          </div>
        </div>
      </SkeletonPanel>
    </div>
  );
}

function FormSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton action="single" />
      <SkeletonPanel className="rounded-xl p-4 sm:p-6">
        <SkeletonBlock className="h-6 w-40 rounded-md bg-stone-200" />
        <SkeletonLine className="mt-3 w-full max-w-md bg-stone-100" />
        <div className="mt-6">
          <FormFieldsSkeleton fields={6} />
        </div>
        <div className="mt-6 flex flex-col gap-3 border-t border-stone-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <SkeletonLine className="w-48 bg-stone-100" />
          <div className="flex justify-end gap-2">
            <SkeletonBlock className="h-10 w-24 rounded-full bg-stone-100" />
            <SkeletonBlock className="h-10 w-36 rounded-full bg-stone-200" />
          </div>
        </div>
      </SkeletonPanel>
    </div>
  );
}

function PatientAppointmentsSkeleton() {
  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <PageHeaderSkeleton />

      {/* Calendar & slot area (no outer card — matches the live layout) */}
      <div className="space-y-4 sm:space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2 sm:max-w-md">
            <SkeletonBlock className="h-4 w-40 bg-stone-200/80" />
            <SkeletonLine className="w-full max-w-sm" />
          </div>
          <div className="flex w-full items-center gap-1 rounded-full border border-stone-200 bg-white p-1 sm:w-auto">
            <SkeletonBlock className="h-9 w-9 rounded-full bg-stone-100 sm:h-10 sm:w-10" />
            <SkeletonBlock className="h-4 flex-1 bg-stone-200/70 sm:w-24 sm:flex-none" />
            <SkeletonBlock className="h-9 w-9 rounded-full bg-stone-100 sm:h-10 sm:w-10" />
            <SkeletonBlock className="ml-0.5 h-9 w-16 rounded-full bg-[#181700]/15 sm:h-10" />
          </div>
        </div>

        <div>
          <div className="mx-auto grid w-full max-w-[460px] grid-cols-7 text-center sm:max-w-[560px] lg:max-w-none">
            {Array.from({ length: 7 }).map((_, index) => (
              <SkeletonBlock key={index} className="mx-auto h-3 w-8 rounded-md bg-stone-200/60" />
            ))}
          </div>
          <div className="mx-auto mt-2 grid w-full max-w-[460px] grid-cols-7 gap-1.5 sm:max-w-[560px] sm:gap-2 lg:max-w-none lg:gap-2.5">
            {Array.from({ length: 35 }).map((_, index) => (
              <SkeletonBlock
                key={index}
                className="min-h-[58px] rounded-xl border border-stone-200/70 bg-stone-100 lg:min-h-[76px]"
              />
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-stone-100 pt-3">
            {[0, 1, 2, 3].map((item) => (
              <SkeletonLine key={item} className="h-2.5 w-24 bg-stone-200/60" />
            ))}
          </div>
        </div>
      </div>

      {/* Daftar sesi */}
      <div className="space-y-4">
        <div className="space-y-2">
          <SkeletonBlock className="h-5 w-32 bg-stone-200/80" />
          <SkeletonLine className="w-72 max-w-full" />
        </div>
        <SkeletonPanel className="rounded-3xl p-3.5 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-4 w-4 rounded-md bg-stone-200/80" />
              <SkeletonBlock className="h-4 w-32 bg-stone-200/80" />
            </div>
            <SkeletonLine className="w-14 bg-stone-200/60" />
          </div>
          <div className="mt-2 divide-y divide-stone-100">
            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                className="flex flex-col gap-2.5 py-3.5 first:pt-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <SkeletonBlock className="h-4 w-48 max-w-full bg-stone-200/70" />
                  <SkeletonLine className="w-32" />
                  <SkeletonLine className="w-28 bg-stone-100" />
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <SkeletonBlock className="h-8 w-20 rounded-full bg-stone-100" />
                  <SkeletonBlock className="h-9 w-20 rounded-full bg-stone-100" />
                </div>
              </div>
            ))}
          </div>
        </SkeletonPanel>
      </div>
    </div>
  );
}

function PatientDashboardSkeleton() {
  return (
    <div className="w-full space-y-5 pb-8 sm:space-y-6">
      <header className="pt-3 sm:pt-4">
        <SkeletonBlock className="h-3 w-40 rounded-md bg-stone-100" />
        <SkeletonBlock className="mt-1.5 h-8 w-52 rounded-lg bg-stone-200" />
        <SkeletonLine className="mt-1 w-full max-w-2xl" />
        <SkeletonLine className="mt-1 w-3/4 max-w-xl bg-stone-100" />
      </header>

      {/* Dua kolom: jadwal (lebar 8) + metrik (ramping 4) — sama dengan layout asli */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          {/* panel pemilihan jadwal */}
          <SkeletonPanel className="rounded-3xl p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2">
                <SkeletonBlock className="h-3 w-24 bg-stone-200/80" />
                <SkeletonBlock className="h-5 w-48 bg-stone-200/70" />
              </div>
              <SkeletonBlock className="h-7 w-28 rounded-full bg-stone-100" />
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {[0, 1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="flex items-center gap-2.5 rounded-xl border border-stone-200 bg-white px-3 py-2.5"
                >
                  <SkeletonBlock className="h-9 w-9 shrink-0 rounded-full bg-stone-100" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <SkeletonBlock className="h-3.5 w-32 max-w-full bg-stone-200/70" />
                    <SkeletonLine className="w-20 bg-stone-100" />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 space-y-3 border-t border-stone-100 pt-4">
              <SkeletonBlock className="h-3 w-28 bg-stone-200/70" />
              <div className="flex gap-2 overflow-hidden">
                {[0, 1, 2, 3, 4].map((item) => (
                  <SkeletonBlock key={item} className="h-14 w-16 shrink-0 rounded-xl bg-stone-100" />
                ))}
              </div>
              <SkeletonBlock className="h-11 w-full rounded-full bg-stone-200/80" />
            </div>
          </SkeletonPanel>
        </div>

        <aside className="min-w-0 space-y-4 lg:col-span-4">
          {/* kartu Perkembangan Terapi: header, segmented tabs, chart */}
          <SkeletonPanel className="rounded-3xl p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2">
                <SkeletonBlock className="h-3 w-36 bg-stone-200/80" />
                <SkeletonBlock className="h-5 w-24 bg-stone-200/70" />
              </div>
              <div className="space-y-1.5">
                <SkeletonBlock className="h-8 w-16 rounded-lg bg-stone-200" />
                <SkeletonLine className="w-16 bg-stone-100" />
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1 rounded-full bg-stone-100 p-1">
              {[0, 1, 2].map((item) => (
                <SkeletonBlock key={item} className="h-8 rounded-full bg-stone-200/70" />
              ))}
            </div>
            <SkeletonBlock className="mt-3 h-36 w-full rounded-2xl bg-stone-100" />
          </SkeletonPanel>

          {/* kartu Kondisi Terkini: empat indikator */}
          <SkeletonPanel className="rounded-3xl p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <SkeletonBlock className="h-3 w-28 bg-stone-200/80" />
              <SkeletonBlock className="h-5 w-24 rounded-full bg-stone-100" />
            </div>
            <div className="mt-3 space-y-2.5">
              {[0, 1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white p-3"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <SkeletonBlock className="h-9 w-9 shrink-0 rounded-full bg-stone-100" />
                    <div className="space-y-1.5">
                      <SkeletonLine className="w-24 bg-stone-200/70" />
                      <SkeletonBlock className="h-4 w-14 rounded-full bg-stone-100" />
                    </div>
                  </div>
                  <SkeletonBlock className="h-6 w-12 rounded-md bg-stone-200/80" />
                </div>
              ))}
            </div>
          </SkeletonPanel>
        </aside>
      </div>
    </div>
  );
}

function StaffDashboardSkeleton() {
  return (
    <div className="space-y-4 pb-28 sm:space-y-5 lg:pb-6">
      <header className="flex flex-col gap-4 border-b border-stone-200/90 pb-3 pt-3 sm:flex-row sm:items-end sm:justify-between sm:pb-5 sm:pt-4">
        <div className="min-w-0 flex-1">
          <SkeletonBlock className="h-5 w-40 rounded-full bg-stone-100 sm:hidden" />
          <SkeletonBlock className="mt-2 h-8 w-44 rounded-lg bg-stone-200" />
          <SkeletonLine className="mt-1 w-full max-w-xl" />
        </div>
        <div className="flex w-full flex-row items-center gap-2 sm:w-auto sm:shrink-0">
          <SkeletonBlock className="h-11 flex-1 rounded-full bg-stone-200 sm:w-36 sm:flex-none" />
          <SkeletonBlock className="h-11 flex-1 rounded-full bg-stone-100 sm:w-32 sm:flex-none" />
        </div>
      </header>

      <section
        aria-label="Ringkasan cepat"
        className="-mx-3 flex touch-pan-x gap-3 overflow-x-auto px-3 pb-1 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0 lg:pb-0"
      >
        {[0, 1, 2, 3].map((item) => (
          <SkeletonPanel
            key={item}
            className="flex min-w-[230px] shrink-0 flex-col justify-between rounded-3xl p-3.5 lg:min-w-0"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <SkeletonBlock className="h-2.5 w-24 bg-stone-200/80" />
                <SkeletonBlock className="h-8 w-8 shrink-0 rounded-full bg-stone-100" />
              </div>
              <SkeletonBlock className="mt-2 h-7 w-24 bg-stone-200/70" />
              <SkeletonLine className="mt-2 w-full bg-stone-100" />
            </div>
            <SkeletonBlock className="mt-4 h-10 w-full rounded-full bg-stone-100" />
          </SkeletonPanel>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <SkeletonPanel className="rounded-3xl p-3 sm:p-5">
            <div className="px-1">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <SkeletonBlock className="h-2.5 w-20 bg-stone-200/80" />
                  <SkeletonBlock className="h-5 w-32 bg-stone-200/70" />
                </div>
                <SkeletonBlock className="h-9 w-28 shrink-0 rounded-full bg-stone-100" />
              </div>
              <SkeletonLine className="mt-1 w-full max-w-md bg-stone-100" />
            </div>
            <div className="mt-3 rounded-2xl border border-stone-100 bg-stone-50/60 p-3">
              <div className="grid grid-cols-7 gap-1.5">
                {Array.from({ length: 7 }).map((_, index) => (
                  <SkeletonBlock key={index} className="h-3 rounded-md bg-stone-200/60" />
                ))}
              </div>
              <div className="mt-2 grid grid-cols-7 gap-1.5">
                {Array.from({ length: 28 }).map((_, index) => (
                  <SkeletonBlock key={index} className="h-10 rounded-lg bg-stone-100" />
                ))}
              </div>
            </div>
          </SkeletonPanel>
        </div>

        <aside className="min-w-0 space-y-4 lg:col-span-4">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <SkeletonBlock className="h-2.5 w-20 bg-stone-200/80" />
                <SkeletonBlock className="h-5 w-24 bg-stone-200/70" />
              </div>
              <SkeletonBlock className="h-9 w-16 rounded-full bg-stone-100" />
            </div>
            <ul className="mt-3 space-y-2">
              {[0, 1, 2, 3].map((item) => (
                <li key={item} className="flex items-start gap-3 rounded-2xl bg-stone-50 px-3 py-2.5">
                  <SkeletonBlock className="mt-0.5 h-7 w-7 shrink-0 rounded-full bg-stone-100" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <SkeletonLine className="w-full max-w-[180px]" />
                    <SkeletonLine className="w-24 bg-stone-100" />
                  </div>
                </li>
              ))}
            </ul>
          </SkeletonPanel>
        </aside>
      </div>
    </div>
  );
}

function SuperadminDashboardSkeleton() {
  return (
    <div className="space-y-4 pb-28 sm:space-y-5 lg:pb-6">
      <header className="flex flex-col gap-4 border-b border-stone-200/90 pb-3 pt-3 sm:flex-row sm:items-end sm:justify-between sm:pb-5 sm:pt-4">
        <div className="min-w-0 flex-1">
          <SkeletonBlock className="h-5 w-56 rounded-full bg-stone-100" />
          <SkeletonBlock className="mt-2 h-8 w-48 rounded-lg bg-stone-200" />
          <SkeletonLine className="mt-1 w-full max-w-xl" />
        </div>
        <div className="flex w-full flex-row items-center gap-2 sm:w-auto sm:shrink-0">
          <SkeletonBlock className="h-11 flex-1 rounded-full bg-stone-200 sm:w-36 sm:flex-none" />
          <SkeletonBlock className="h-11 flex-1 rounded-full bg-stone-100 sm:w-40 sm:flex-none" />
        </div>
      </header>

      <section
        aria-label="Ringkasan cepat sistem"
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 pb-1 scroll-px-4 sm:-mx-6 sm:px-6 sm:scroll-px-6 lg:-mx-8 lg:px-8 lg:scroll-px-8 xl:mx-0 xl:grid xl:grid-cols-4 xl:gap-3 xl:overflow-visible xl:px-0 xl:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {[0, 1, 2, 3].map((item) => (
          <SkeletonPanel
            key={item}
            className="min-w-0 w-[80vw] max-w-[20rem] shrink-0 snap-start flex flex-col justify-between rounded-3xl p-3.5 xl:w-auto xl:max-w-none"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <SkeletonBlock className="h-2.5 w-24 bg-stone-200/80" />
                <SkeletonBlock className="h-8 w-8 shrink-0 rounded-full bg-stone-100" />
              </div>
              <SkeletonBlock className="mt-2 h-7 w-28 bg-stone-200/70" />
              <SkeletonLine className="mt-2 w-full bg-stone-100" />
              <SkeletonLine className="mt-1 w-2/3 bg-stone-100" />
            </div>
            <SkeletonBlock className="mt-3 h-10 w-full rounded-full bg-stone-100" />
          </SkeletonPanel>
        ))}
      </section>

      <SkeletonLine className="w-64 max-w-full bg-stone-100" />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* Infrastruktur & Integrasi */}
        <div className="min-w-0 lg:col-span-8">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <SkeletonBlock className="h-2.5 w-24 bg-stone-200/80" />
            <SkeletonBlock className="mt-1.5 h-5 w-52 bg-stone-200/70" />
            <SkeletonLine className="mt-1 w-full max-w-sm bg-stone-100" />
            <ul className="mt-3 space-y-3">
              {[0, 1, 2, 3, 4].map((row) => (
                <li key={row} className="flex items-start gap-3 border-t border-stone-100 pt-2.5 first:border-0 first:pt-0">
                  <SkeletonBlock className="h-8 w-8 shrink-0 rounded-xl bg-stone-100" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <SkeletonBlock className="h-3.5 w-40 max-w-full rounded-md bg-stone-200/80" />
                      <SkeletonBlock className="h-5 w-20 shrink-0 rounded-full bg-stone-100" />
                    </div>
                    <SkeletonLine className="w-full max-w-xs bg-stone-100" />
                    <SkeletonLine className="w-48 max-w-full bg-stone-100" />
                  </div>
                </li>
              ))}
            </ul>
          </SkeletonPanel>
        </div>

        {/* Perlu Ditindaklanjuti */}
        <div className="min-w-0 lg:col-span-4">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <SkeletonBlock className="h-2.5 w-28 bg-stone-200/80" />
            <SkeletonBlock className="mt-1.5 h-5 w-40 bg-stone-200/70" />
            <SkeletonLine className="mt-1 w-full bg-stone-100" />
            <div className="mt-2 flex gap-1.5">
              {[0, 1, 2, 3].map((chip) => (
                <SkeletonBlock key={chip} className="h-5 w-12 rounded-full bg-stone-100" />
              ))}
            </div>
            <ul className="mt-2 space-y-2">
              {[0, 1, 2].map((row) => (
                <li key={row} className="rounded-2xl bg-stone-50 p-2.5">
                  <div className="flex items-center gap-2">
                    <SkeletonBlock className="h-4 w-8 shrink-0 rounded-full bg-stone-200/70" />
                    <SkeletonBlock className="h-3.5 w-32 max-w-full rounded-md bg-stone-200/70" />
                  </div>
                  <SkeletonLine className="mt-1.5 w-full bg-stone-100" />
                  <SkeletonLine className="mt-1 w-2/3 bg-stone-100" />
                </li>
              ))}
            </ul>
          </SkeletonPanel>
        </div>

        {/* Tren Aktivitas Sistem */}
        <div className="min-w-0 lg:col-span-8">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1.5">
                <SkeletonBlock className="h-2.5 w-20 bg-stone-200/80" />
                <SkeletonBlock className="h-5 w-44 bg-stone-200/70" />
              </div>
              <SkeletonBlock className="h-8 w-32 shrink-0 rounded-full bg-stone-100" />
            </div>
            <SkeletonBlock className="mt-3 h-[190px] w-full rounded-2xl bg-stone-50" />
          </SkeletonPanel>
        </div>

        {/* Distribusi Pengguna */}
        <div className="min-w-0 lg:col-span-4">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <SkeletonBlock className="h-2.5 w-16 bg-stone-200/80" />
            <SkeletonBlock className="mt-1.5 h-5 w-36 bg-stone-200/70" />
            <div className="mt-3 flex items-center gap-3">
              <SkeletonBlock className="h-[132px] w-[132px] shrink-0 rounded-full bg-stone-100" />
              <div className="min-w-0 flex-1 space-y-2">
                {[0, 1, 2, 3].map((row) => (
                  <SkeletonLine key={row} className="w-full bg-stone-100" />
                ))}
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[0, 1, 2].map((tile) => (
                <SkeletonBlock key={tile} className="h-12 rounded-xl bg-stone-50" />
              ))}
            </div>
          </SkeletonPanel>
        </div>

        {/* Aktivitas Sistem Terbaru */}
        <div className="min-w-0 lg:col-span-8">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1.5">
                <SkeletonBlock className="h-2.5 w-14 bg-stone-200/80" />
                <SkeletonBlock className="h-5 w-48 bg-stone-200/70" />
              </div>
              <SkeletonBlock className="h-8 w-24 shrink-0 rounded-full bg-stone-100" />
            </div>
            <ul className="mt-3 space-y-2">
              {[0, 1, 2, 3, 4].map((row) => (
                <li key={row} className="flex items-start gap-2.5 rounded-2xl bg-stone-50 px-2.5 py-2">
                  <SkeletonBlock className="mt-0.5 h-7 w-7 shrink-0 rounded-full bg-stone-100" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <SkeletonLine className="w-full max-w-[220px]" />
                    <SkeletonLine className="w-28 bg-stone-100" />
                  </div>
                </li>
              ))}
            </ul>
          </SkeletonPanel>
        </div>

        {/* Backup & Recovery */}
        <div className="min-w-0 lg:col-span-4">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <SkeletonBlock className="h-2.5 w-24 bg-stone-200/80" />
            <SkeletonBlock className="mt-1.5 h-5 w-36 bg-stone-200/70" />
            <div className="mt-2 flex gap-1.5">
              {[0, 1, 2].map((chip) => (
                <SkeletonBlock key={chip} className="h-5 w-16 rounded-full bg-stone-100" />
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {[0, 1, 2, 3, 4, 5].map((tile) => (
                <SkeletonBlock key={tile} className="h-14 rounded-xl bg-stone-50" />
              ))}
            </div>
          </SkeletonPanel>
        </div>

        {/* Ringkasan Operasional Klinik */}
        <div className="min-w-0 lg:col-span-12">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-4">
            <SkeletonBlock className="h-2.5 w-20 bg-stone-200/80" />
            <SkeletonBlock className="mt-1.5 h-5 w-56 bg-stone-200/70" />
            <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((tile) => (
                <SkeletonBlock key={tile} className="h-20 rounded-2xl bg-stone-50" />
              ))}
            </div>
          </SkeletonPanel>
        </div>
      </div>
    </div>
  );
}

function AppointmentsSkeleton() {
  return (
    <div className="space-y-4 pb-6 sm:space-y-5">
      <PageHeaderSkeleton action="single" />

      {/* Baris filter status: label kiri + tombol filter kanan */}
      <div className="flex items-center justify-between gap-2">
        <SkeletonLine className="w-48" />
        <SkeletonBlock className="h-10 w-[104px] shrink-0 rounded-full bg-stone-100" />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((item) => (
          <SkeletonPanel key={item} className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <SkeletonBlock className="h-11 w-11 shrink-0 rounded-2xl bg-stone-100" />
                <div className="min-w-0">
                  <SkeletonBlock className="h-4 w-32 max-w-full rounded-md bg-stone-200" />
                </div>
              </div>
              <SkeletonBlock className="h-6 w-24 shrink-0 rounded-full bg-stone-100" />
            </div>

            <div className="mt-3 space-y-2 rounded-2xl bg-stone-50 p-3">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex min-w-0 items-center gap-2">
                  <SkeletonBlock className="h-3.5 w-3.5 shrink-0 rounded-sm bg-stone-200/60" />
                  <SkeletonLine className="w-40 max-w-full bg-stone-100" />
                </div>
              ))}
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <SkeletonBlock className="h-11 w-32 rounded-full bg-stone-200/80" />
              <SkeletonBlock className="h-11 w-11 shrink-0 rounded-full bg-stone-100" />
            </div>
          </SkeletonPanel>
        ))}
      </div>

      <PaginationSkeleton />
    </div>
  );
}

function CalendarSkeleton() {
  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <PageHeaderSkeleton />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-col overflow-hidden rounded-3xl border border-stone-200 bg-white lg:min-h-[620px]">
          {/* header kalender: judul, hari ini, navigasi */}
          <div className="shrink-0 border-b border-stone-100 px-3 py-2.5 sm:px-4 sm:py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <SkeletonBlock className="h-9 w-9 shrink-0 rounded-full bg-stone-100" />
                <div className="min-w-0 space-y-1.5">
                  <SkeletonBlock className="h-4 w-28 bg-stone-200/80" />
                  <SkeletonLine className="w-32 bg-stone-100" />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <SkeletonBlock className="h-8 w-16 rounded-full bg-stone-100" />
                <SkeletonBlock className="h-8 w-8 rounded-full bg-stone-100" />
                <SkeletonBlock className="h-8 w-8 rounded-full bg-stone-100" />
              </div>
            </div>

            <div className="mt-2 flex items-center gap-2 overflow-hidden">
              <div className="flex shrink-0 items-center gap-1 rounded-full bg-stone-100 p-1">
                {[0, 1, 2, 3].map((item) => (
                  <SkeletonBlock key={item} className="h-6 w-12 rounded-full bg-stone-200/70" />
                ))}
              </div>
              <SkeletonBlock className="ml-auto h-10 w-[104px] shrink-0 rounded-full bg-stone-100" />
              <SkeletonBlock className="h-10 w-32 shrink-0 rounded-full bg-stone-200/80" />
            </div>
          </div>

          {/* week view: gutter jam + 7 kolom */}
          <div className="flex flex-1">
            <div className="flex w-14 shrink-0 flex-col gap-3 border-r border-stone-100 px-1.5 py-2">
              {Array.from({ length: 8 }).map((_, index) => (
                <SkeletonLine key={index} className="h-2.5 w-full bg-stone-100" />
              ))}
            </div>
            <div className="grid flex-1 grid-cols-7">
              {Array.from({ length: 7 }).map((_, day) => (
                <div key={day} className="border-r border-stone-100 last:border-r-0">
                  <div className="border-b border-stone-100 py-2 text-center">
                    <SkeletonBlock className="mx-auto h-3 w-8 rounded-md bg-stone-200/60" />
                  </div>
                  <div className="space-y-2 p-1.5">
                    {Array.from({ length: 8 }).map((_, row) => (
                      <SkeletonLine key={row} className="h-8 w-full rounded-md bg-stone-50" />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProgressPatientSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      {/* ── pill tabs terpusat — lebar mengikuti konten nyata ── */}
      <div className="flex w-full justify-center py-2 sm:py-3">
        <div className="flex h-auto w-full max-w-full items-center justify-start gap-2 overflow-x-auto rounded-full border border-border/60 bg-muted/60 p-1 sm:inline-flex sm:w-auto sm:flex-wrap sm:justify-center">
          {['Ringkasan', 'Kunjungan', 'Diagnosis', 'Tindakan', 'Dokumen'].map((label) => (
            <SkeletonBlock key={label} className="h-9 w-20 shrink-0 rounded-full bg-stone-200/70" />
          ))}
        </div>
      </div>

      {/* ── 12-col grid: kiri identitas+metrik | tengah atlas | kanan info klinis ── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* KOLOM KIRI */}
        <div className="min-w-0 space-y-4 lg:col-span-4">
          {/* kartu identitas pasien */}
          <SkeletonPanel className="relative overflow-hidden rounded-[28px] p-4 sm:p-5">
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-6 w-36 rounded-md bg-stone-200" />
              <SkeletonBlock className="h-5 w-20 rounded-full bg-stone-100" />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
              {Array.from({ length: 4 }, (_, item) => (
                <div key={item} className="space-y-1.5">
                  <SkeletonLine className="w-16 bg-stone-100" />
                  <SkeletonBlock className="h-4 w-24 rounded-md bg-stone-200/80" />
                </div>
              ))}
            </div>
          </SkeletonPanel>

          {/* dua kartu metrik (VAS & ROM) */}
          <div className="grid grid-cols-2 gap-3">
            {[0, 1].map((item) => (
              <SkeletonPanel key={item} className="rounded-[28px] p-4">
                <SkeletonLine className="w-20 bg-stone-100" />
                <SkeletonBlock className="mt-2 h-7 w-16 rounded-md bg-stone-200" />
                <div className="mt-3 flex h-10 items-end gap-1">
                  {[6, 9, 4, 10, 7].map((bar) => (
                    <SkeletonBlock key={bar} className="flex-1 rounded-t-md bg-stone-100" style={{ height: bar * 4 }} />
                  ))}
                </div>
              </SkeletonPanel>
            ))}
          </div>

          {/* kartu terapis & jadwal */}
          <SkeletonPanel className="rounded-[28px] p-4 sm:p-5">
            <SkeletonLine className="w-28 bg-stone-100" />
            <div className="mt-3 flex items-center gap-3">
              <SkeletonBlock className="h-11 w-11 shrink-0 rounded-full bg-stone-200" />
              <div className="flex-1 space-y-2">
                <SkeletonBlock className="h-4 w-32 rounded-md bg-stone-200/80" />
                <SkeletonLine className="w-24 bg-stone-100" />
              </div>
              <SkeletonBlock className="h-8 w-24 rounded-full bg-stone-100" />
            </div>
          </SkeletonPanel>

          {/* kartu kekuatan & fungsi */}
          <SkeletonPanel className="rounded-[28px] p-4 sm:p-5">
            <SkeletonLine className="w-32 bg-stone-100" />
            <div className="mt-4 space-y-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <SkeletonLine className="w-20 bg-stone-100" />
                    <SkeletonBlock className="h-4 w-10 rounded-md bg-stone-200/80" />
                  </div>
                  <SkeletonBlock className="h-1 w-full rounded-full bg-stone-100" />
                </div>
              ))}
            </div>
          </SkeletonPanel>
        </div>

        {/* KOLOM TENGAH — atlas canvas */}
        <div className="min-w-0 lg:col-span-4">
          <SkeletonPanel className="min-h-[560px] rounded-[28px] sm:min-h-[640px]">
            <div className="flex h-full flex-col items-center justify-center gap-4 p-6">
              <SkeletonBlock className="h-3/5 w-1/2 max-w-[220px] rounded-[40px] bg-stone-200/70" />
              <SkeletonLine className="w-32 bg-stone-100" />
            </div>
          </SkeletonPanel>
        </div>

        {/* KOLOM KANAN — panel info klinis scrollable */}
        <div className="min-w-0 space-y-4 lg:col-span-4">
          {/* statistik ringkas */}
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((item) => (
              <SkeletonPanel key={item} className="rounded-3xl p-3">
                <SkeletonLine className="w-14 bg-stone-100" />
                <SkeletonBlock className="mt-2 h-6 w-12 rounded-md bg-stone-200" />
                <SkeletonLine className="mt-2 w-full bg-stone-100" />
              </SkeletonPanel>
            ))}
          </div>

          {/* diagnosis terkini */}
          <SkeletonPanel className="relative overflow-hidden rounded-[28px] p-4 sm:p-5">
            <div className="flex items-start justify-between">
              <SkeletonLine className="w-32 bg-stone-100" />
              <SkeletonBlock className="h-5 w-16 rounded-full bg-stone-100" />
            </div>
            <div className="mt-3 space-y-2">
              <SkeletonLine className="w-full" />
              <SkeletonLine className="w-5/6 bg-stone-100" />
              <SkeletonLine className="w-2/3 bg-stone-100" />
            </div>
          </SkeletonPanel>

          {/* area keluhan pills */}
          <SkeletonPanel className="rounded-[28px] p-4 sm:p-5">
            <SkeletonLine className="w-24 bg-stone-100" />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {[0, 1, 2, 3].map((item) => (
                <SkeletonBlock key={item} className="h-9 w-24 rounded-full bg-stone-200/70" />
              ))}
            </div>
          </SkeletonPanel>

          {/* perjalanan pemulihan workspace */}
          <SkeletonPanel className="rounded-[28px] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <SkeletonLine className="w-36 bg-stone-100" />
              <SkeletonBlock className="h-8 w-8 rounded-full bg-stone-100" />
            </div>
            <div className="mt-3 flex gap-1.5">
              {[0, 1, 2].map((item) => (
                <SkeletonBlock key={item} className="h-8 w-20 rounded-full bg-stone-100" />
              ))}
            </div>
            <SkeletonBlock className="mt-4 h-[170px] w-full rounded-2xl bg-stone-100 sm:h-[190px]" />
          </SkeletonPanel>
        </div>
      </div>
    </div>
  );
}

function ProgressStaffSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton action="single" />
      <div className="space-y-4 sm:space-y-6">
        <div className="space-y-3">
          <SearchRowSkeleton />
        </div>
        <SkeletonLine className="w-56" />
        <CardGridSkeleton count={6} />
      </div>
    </div>
  );
}

function ProgressSkeleton() {
  return (
    <>
      <div className="skeleton-patient-only">
        <ProgressPatientSkeleton />
      </div>
      <div className="skeleton-staff-only">
        <ProgressStaffSkeleton />
      </div>
    </>
  );
}

function ProfileStaffSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      {/* EmailVerificationCard + TwoFactorCard */}
      {[0, 1].map((item) => (
        <div key={item} className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <SkeletonBlock className="h-10 w-10 shrink-0 rounded-xl bg-stone-100" />
              <div className="space-y-2">
                <SkeletonBlock className="h-4 w-40 rounded-md bg-stone-200/80" />
                <SkeletonLine className="w-64 max-w-full bg-stone-100" />
              </div>
            </div>
            <SkeletonBlock className="h-9 w-28 shrink-0 rounded-full bg-stone-200/70" />
          </div>
        </div>
      ))}
      {/* StaffProfileForm */}
      <div className="space-y-4 sm:space-y-5">
        {[0, 1].map((item) => (
          <SkeletonPanel key={item} className="p-4 sm:p-5">
            <div className="flex items-center gap-2 border-b border-stone-100 pb-3">
              <SkeletonBlock className="h-4 w-4 rounded-md bg-stone-100" />
              <SkeletonBlock className="h-4 w-36 rounded-md bg-stone-200/80" />
            </div>
            <div className="mt-4">
              <FormFieldsSkeleton fields={item === 0 ? 4 : 6} />
            </div>
            <FormActionsSkeleton className="mt-4 border-t border-stone-100 pt-4" />
          </SkeletonPanel>
        ))}
      </div>
    </div>
  );
}

function ProfilePatientSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-12">
        <aside className="min-w-0 space-y-4 lg:col-span-4">
          <SkeletonPanel className="rounded-3xl p-3.5 sm:p-5">
            <div className="flex items-start gap-4">
              <SkeletonBlock className="h-24 w-24 shrink-0 rounded-full bg-stone-200" />
              <div className="min-w-0 flex-1 space-y-2 pt-1">
                <SkeletonBlock className="h-5 w-32 rounded-md bg-stone-200" />
                <SkeletonLine className="w-40 max-w-full bg-stone-100" />
                <SkeletonBlock className="h-6 w-24 rounded-full bg-stone-100" />
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2.5 rounded-2xl bg-stone-50 p-3">
              {[0, 1].map((item) => (
                <div key={item} className="space-y-1.5">
                  <SkeletonLine className="w-14 bg-stone-100" />
                  <SkeletonBlock className="h-4 w-20 rounded-md bg-stone-200/80" />
                </div>
              ))}
            </div>
          </SkeletonPanel>
        </aside>
        <section className="min-w-0 overflow-hidden rounded-3xl border border-stone-200 bg-white lg:col-span-8">
          <div className="border-b border-stone-200 p-4 sm:p-5">
            <SkeletonBlock className="h-6 w-40 rounded-md bg-stone-200" />
            <SkeletonLine className="mt-3 w-64 max-w-full bg-stone-100" />
          </div>
          <div className="p-3.5 sm:p-8">
            <FormFieldsSkeleton fields={8} />
          </div>
          <div className="flex flex-col-reverse gap-3 border-t border-stone-100 bg-stone-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <SkeletonLine className="w-48 bg-stone-200/50" />
            <div className="flex gap-2">
              <SkeletonBlock className="h-10 w-24 rounded-full bg-white" />
              <SkeletonBlock className="h-10 w-40 rounded-full bg-stone-200" />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <>
      <div className="skeleton-patient-only">
        <ProfilePatientSkeleton />
      </div>
      <div className="skeleton-staff-only">
        <ProfileStaffSkeleton />
      </div>
    </>
  );
}

function IntakeSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <div className="space-y-4 sm:space-y-6">
        <SearchRowSkeleton />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <SkeletonPanel key={index} className="min-h-[290px] rounded-3xl p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <SkeletonBlock className="h-11 w-11 shrink-0 rounded-2xl bg-stone-100" />
                  <div className="min-w-0 space-y-2">
                    <SkeletonBlock className="h-4 w-32 max-w-full rounded-md bg-stone-200" />
                    <SkeletonLine className="w-24 bg-stone-100" />
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <SkeletonBlock className="h-4 w-10 rounded-full bg-stone-200/70" />
                  <SkeletonBlock className="h-5 w-20 rounded-full bg-stone-100" />
                </div>
              </div>

              <div className="mt-4 space-y-2.5 border-t border-stone-100 pt-3">
                <SkeletonLine className="w-20 bg-stone-100" />
                <SkeletonBlock className="h-7 w-full rounded-lg bg-stone-100" />
                <div className="flex items-center justify-between gap-3">
                  <SkeletonLine className="w-24 bg-stone-100" />
                  <SkeletonBlock className="h-3 w-20 rounded-md bg-stone-200/70" />
                </div>
                <div className="space-y-1.5 pt-2">
                  <SkeletonLine className="w-full bg-stone-100" />
                  <SkeletonLine className="w-4/5 bg-stone-100" />
                </div>
              </div>
            </SkeletonPanel>
          ))}
        </div>
      </div>
    </div>
  );
}

function IntakeReviewSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <SkeletonBlock className="h-10 w-48 rounded-lg bg-stone-100" />
      <SkeletonPanel className="rounded-xl p-4 sm:p-6">
        <SkeletonBlock className="h-5 w-44 rounded-md bg-stone-200" />
        <div className="mt-5 grid gap-4 sm:gap-5 sm:grid-cols-2">
          {Array.from({ length: 11 }, (_, index) => (
            <div key={index} className="space-y-1">
              <SkeletonBlock className="h-4 w-32 rounded-md bg-stone-200/70" />
              <SkeletonBlock className="h-4 w-48 max-w-full rounded-md bg-stone-100" />
            </div>
          ))}
        </div>
      </SkeletonPanel>
      <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-3.5 sm:p-5">
        <SkeletonBlock className="h-4 w-32 rounded-md bg-stone-200/80" />
        <SkeletonBlock className="h-3 w-full max-w-lg bg-stone-100" />
        <SkeletonBlock className="h-24 w-full rounded-xl bg-stone-100" />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <SkeletonBlock className="h-10 w-32 rounded-full bg-stone-100" />
          <SkeletonBlock className="h-10 w-36 rounded-full bg-stone-200" />
        </div>
      </div>
    </div>
  );
}

function PatientIntakeSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <div className="space-y-8">
        <section className="space-y-3">
          <div className="space-y-2">
            <SkeletonBlock className="h-5 w-44 rounded-md bg-stone-200" />
            <SkeletonLine className="w-full max-w-xl bg-stone-100" />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <SkeletonPanel className="min-h-[190px] rounded-3xl p-4 sm:p-5" />
            <SkeletonPanel className="rounded-3xl p-3.5 sm:p-5">
              <SkeletonBlock className="h-4 w-36 rounded-md bg-stone-200/80" />
              <div className="mt-4 space-y-3">
                {[0, 1, 2].map((item) => (
                  <div
                    key={item}
                    className="flex items-start justify-between gap-3 border-b border-stone-100 pb-3 last:border-b-0 last:pb-0"
                  >
                    <SkeletonLine className="w-28 bg-stone-100" />
                    <SkeletonBlock className="h-3.5 w-24 rounded-md bg-stone-200/70" />
                  </div>
                ))}
              </div>
            </SkeletonPanel>
          </div>
          <div className="flex flex-col gap-3 rounded-2xl border border-stone-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            <div className="space-y-2">
              <SkeletonBlock className="h-4 w-56 rounded-md bg-stone-200/80" />
              <SkeletonLine className="w-72 max-w-full bg-stone-100" />
            </div>
            <SkeletonBlock className="h-10 w-52 shrink-0 rounded-full bg-stone-100" />
          </div>
        </section>

        <section className="space-y-3">
          <div className="space-y-2">
            <SkeletonBlock className="h-5 w-40 rounded-md bg-stone-200" />
            <SkeletonLine className="w-full max-w-lg bg-stone-100" />
          </div>
          <CardGridSkeleton
            count={3}
            className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
            cardClassName="min-h-[190px] p-4 sm:p-5"
          />
        </section>
      </div>
    </div>
  );
}

function HistorySkeleton() {
  return (
    <div className="flex min-h-[calc(100vh-140px)] flex-col justify-between pb-6">
      <div className="space-y-4 sm:space-y-5">
        <PageHeaderSkeleton />
        <div className="flex w-full items-center gap-2">
          <SkeletonBlock className="h-10 w-full flex-1 rounded-full bg-stone-100" />
          <SkeletonBlock className="h-10 w-[104px] shrink-0 rounded-full bg-stone-100" />
        </div>
        <SkeletonLine className="w-44" />
        <div className="space-y-4 sm:space-y-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
            {[0, 1, 2, 3].map((item) => (
              <SkeletonPanel
                key={item}
                className="flex items-start gap-3 rounded-2xl px-4 py-3.5 sm:gap-4 sm:px-5 sm:py-4"
              >
                <SkeletonBlock className="h-12 w-12 shrink-0 rounded-xl bg-stone-100" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <SkeletonBlock className="h-3.5 w-28 rounded-md bg-stone-200/80" />
                    <SkeletonBlock className="h-4 w-12 rounded-full bg-stone-100" />
                    <SkeletonLine className="w-32 bg-stone-100" />
                  </div>
                  <SkeletonLine className="w-3/4 bg-stone-100" />
                </div>
                <div className="hidden shrink-0 items-center gap-1.5 lg:flex">
                  {[0, 1, 2, 3].map((metric) => (
                    <SkeletonBlock key={metric} className="h-12 w-[62px] rounded-lg bg-stone-100" />
                  ))}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <SkeletonBlock className="h-9 w-9 rounded-full bg-stone-100" />
                  <SkeletonBlock className="h-9 w-9 rounded-full bg-stone-200/70" />
                </div>
              </SkeletonPanel>
            ))}
          </div>
          <PaginationSkeleton />
        </div>
      </div>
    </div>
  );
}

function NotificationsSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <section className="overflow-hidden rounded-3xl border border-stone-200/70 bg-white">
        <div className="flex flex-col justify-between gap-3 border-b border-stone-200 bg-white px-4 py-3.5 sm:flex-row sm:items-center sm:px-5">
          <div className="inline-flex items-center gap-1 self-start rounded-full bg-stone-100 p-1">
            <SkeletonBlock className="h-9 w-20 rounded-full bg-stone-200/70" />
            <SkeletonBlock className="h-9 w-32 rounded-full bg-stone-100" />
          </div>
          <SkeletonBlock className="h-8 w-40 rounded-xl bg-stone-100" />
        </div>
        <ul className="space-y-3 p-3.5 sm:p-4">
          {Array.from({ length: 5 }, (_, item) => (
            <li
              key={item}
              className="flex items-start gap-3 rounded-2xl border border-stone-200/70 p-3.5 sm:gap-3.5 sm:p-4"
            >
              <SkeletonBlock className="h-10 w-10 shrink-0 rounded-full bg-stone-100" />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <SkeletonBlock className="h-3.5 w-52 max-w-full rounded-md bg-stone-200/80" />
                    <SkeletonLine className="w-full max-w-xl bg-stone-100" />
                  </div>
                  <SkeletonBlock className="mt-1 h-2 w-2 shrink-0 rounded-full bg-stone-100" />
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <SkeletonLine className="w-16 bg-stone-100" />
                  <SkeletonLine className="w-24 bg-stone-100" />
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <PaginationSkeleton />
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      {/* Banner mode pemeliharaan */}
      <section className="flex flex-col gap-3 rounded-3xl border border-stone-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <SkeletonBlock className="h-10 w-10 shrink-0 rounded-full bg-stone-100" />
          <div className="space-y-2">
            <SkeletonBlock className="h-4 w-56 max-w-full rounded-md bg-stone-200/80" />
            <SkeletonLine className="w-72 max-w-full bg-stone-100" />
          </div>
        </div>
        <SkeletonBlock className="h-11 w-full shrink-0 rounded-full bg-stone-100 sm:w-44" />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <SkeletonPanel className="rounded-3xl p-4 sm:p-5 lg:col-span-2">
          <div className="flex items-center gap-2 border-b border-stone-100 pb-3">
            <SkeletonBlock className="h-4 w-4 rounded-md bg-stone-100" />
            <SkeletonBlock className="h-4 w-36 rounded-md bg-stone-200/80" />
          </div>
          <div className="mt-4">
            <FormFieldsSkeleton fields={4} />
          </div>
          <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-stone-50 p-3">
            <SkeletonBlock className="mt-0.5 h-4 w-4 shrink-0 rounded-sm bg-stone-200/70" />
            <div className="flex-1 space-y-2">
              <SkeletonBlock className="h-3.5 w-48 max-w-full rounded-md bg-stone-200/70" />
              <SkeletonLine className="w-full max-w-md bg-stone-100" />
            </div>
          </div>
          <FormActionsSkeleton className="mt-4" />
        </SkeletonPanel>

        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((item) => (
            <div key={item} className="rounded-3xl border border-stone-200 bg-white p-4">
              <div className="flex items-center gap-2">
                <SkeletonBlock className="h-4 w-4 rounded-md bg-stone-100" />
                <SkeletonBlock className="h-4 w-28 rounded-md bg-stone-200/80" />
              </div>
              <SkeletonLine className="mt-2 w-full bg-stone-100" />
              <SkeletonLine className="mt-1.5 w-4/5 bg-stone-100" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SecuritySkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      {[0, 1].map((item) => (
        <SkeletonPanel key={item} className="rounded-xl p-4 sm:p-6">
          <SkeletonBlock className="h-5 w-40 rounded-md bg-stone-200" />
          <SkeletonLine className="mt-3 w-2/3 bg-stone-100" />
          <div className="mt-5 space-y-4">
            <SkeletonBlock className="h-11 w-full rounded-xl bg-stone-100" />
            {item === 0 ? <SkeletonBlock className="h-11 w-full rounded-xl bg-stone-100" /> : null}
          </div>
        </SkeletonPanel>
      ))}
    </div>
  );
}

function AuditLogsSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton />
      <SkeletonPanel className="overflow-hidden rounded-xl">
        <div className="max-h-[900px] overflow-y-auto">
          {/* header tabel: Waktu / Aksi / Oleh / Target / Detail */}
          <div className="flex items-center gap-4 border-b border-stone-200 bg-white px-4 py-3">
            <SkeletonBlock className="h-3 w-[92px] shrink-0 rounded-md bg-stone-100" />
            <SkeletonBlock className="h-3 w-[112px] shrink-0 rounded-md bg-stone-100" />
            <SkeletonBlock className="h-3 w-[128px] shrink-0 rounded-md bg-stone-100" />
            <SkeletonBlock className="h-3 w-[88px] shrink-0 rounded-md bg-stone-100" />
            <SkeletonBlock className="h-3 flex-1 rounded-md bg-stone-100" />
          </div>
          <div className="divide-y divide-stone-100">
            {Array.from({ length: 10 }, (_, item) => (
              <div key={item} className="flex items-start gap-4 px-4 py-3">
                <div className="w-[92px] shrink-0 space-y-1.5">
                  <SkeletonLine className="w-20 bg-stone-100" />
                  <SkeletonLine className="w-16 bg-stone-100" />
                </div>
                <SkeletonBlock className="h-6 w-[112px] shrink-0 rounded-md bg-stone-100" />
                <div className="w-[128px] shrink-0 space-y-1.5">
                  <SkeletonBlock className="h-3.5 w-24 rounded-md bg-stone-200/80" />
                  <SkeletonLine className="w-32 bg-stone-100" />
                </div>
                <SkeletonLine className="w-[88px] shrink-0 bg-stone-100" />
                <SkeletonLine className="w-full max-w-xs bg-stone-100" />
              </div>
            ))}
          </div>
        </div>
      </SkeletonPanel>
      <PaginationSkeleton />
    </div>
  );
}

function UsersSkeleton() {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton action="single" />
      <SkeletonPanel className="rounded-xl">
        <div className="space-y-3 p-4 sm:p-6">
          <SkeletonBlock className="h-5 w-36 rounded-md bg-stone-200" />
          <SearchRowSkeleton />
          <SkeletonLine className="w-52" />
        </div>
        <div className="p-4 pt-0 sm:p-6 sm:pt-0">
          {/* Mobile: compact list */}
          <ul className="divide-y divide-stone-100 md:hidden">
            {Array.from({ length: 5 }, (_, item) => (
              <li key={item} className="py-3.5 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <SkeletonBlock className="h-4 w-40 max-w-full rounded-md bg-stone-200/80" />
                    <SkeletonLine className="w-48 max-w-full bg-stone-100" />
                  </div>
                  <SkeletonBlock className="h-5 w-20 shrink-0 rounded-full bg-stone-100" />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <SkeletonBlock className="h-4 w-16 rounded-full bg-stone-100" />
                  <SkeletonLine className="w-24 bg-stone-100" />
                  <SkeletonLine className="w-28 bg-stone-100" />
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <SkeletonBlock className="h-8 w-24 rounded-full bg-stone-100" />
                  <SkeletonBlock className="h-8 w-28 rounded-full bg-stone-100" />
                </div>
              </li>
            ))}
          </ul>

          {/* Desktop: tabel penuh dengan lebar kolom tetap seperti aslinya */}
          <div className="hidden overflow-x-auto md:block">
            <div className="min-w-[1080px]">
              <div className="flex items-center gap-4 border-b border-stone-200 pb-3">
                <SkeletonBlock className="h-3 shrink-0 rounded-md bg-stone-100" style={{ width: 56 }} />
                <SkeletonBlock className="h-3 shrink-0 rounded-md bg-stone-100" style={{ width: 180 }} />
                <SkeletonBlock className="h-3 shrink-0 rounded-md bg-stone-100" style={{ width: 240 }} />
                <SkeletonBlock className="h-3 w-20 shrink-0 rounded-md bg-stone-100" />
                <SkeletonBlock className="h-3 w-20 shrink-0 rounded-md bg-stone-100" />
                <SkeletonBlock className="h-3 w-24 shrink-0 rounded-md bg-stone-100" />
                <SkeletonBlock className="ml-auto h-3 w-24 shrink-0 rounded-md bg-stone-100" />
                <SkeletonBlock className="h-3 w-20 shrink-0 rounded-md bg-stone-100" />
                <SkeletonBlock className="h-3 w-[72px] shrink-0 rounded-md bg-stone-100" />
              </div>
              {Array.from({ length: 7 }, (_, row) => (
                <div key={row} className="flex items-center gap-4 border-b border-stone-100 py-4 last:border-b-0">
                  <SkeletonLine className="shrink-0 bg-stone-100" style={{ width: 56 }} />
                  <div className="flex shrink-0 items-center gap-2" style={{ width: 180 }}>
                    <SkeletonLine className="w-36 bg-stone-200/80" />
                  </div>
                  <SkeletonBlock className="h-4 shrink-0 rounded-md bg-stone-100" style={{ width: 240 }} />
                  <SkeletonBlock className="h-6 w-20 shrink-0 rounded-full bg-stone-100" />
                  <SkeletonBlock className="h-5 w-20 shrink-0 rounded-full bg-stone-100" />
                  <SkeletonLine className="w-24 shrink-0 bg-stone-100" />
                  <SkeletonLine className="ml-auto w-24 shrink-0 bg-stone-100" />
                  <SkeletonBlock className="h-8 w-20 shrink-0 rounded-full bg-stone-100" />
                  <div className="flex w-[72px] shrink-0 items-center gap-2">
                    <SkeletonBlock className="h-8 w-8 rounded-full bg-stone-100" />
                    <SkeletonBlock className="h-8 w-8 rounded-full bg-stone-100" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SkeletonPanel>
      <PaginationSkeleton />
    </div>
  );
}

function BackupRecoverySkeleton({ tab = 'overview' }: { tab?: 'overview' | 'history' | 'schedule' | 'recovery' }) {
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeaderSkeleton action="double" />
      <div className="flex gap-2 overflow-hidden rounded-2xl border border-stone-200 bg-stone-100/80 p-1">
        {[0, 1, 2, 3, 4].map((item) => (
          <SkeletonBlock key={item} className="h-9 w-28 shrink-0 rounded-xl bg-white/70" />
        ))}
      </div>
      {tab === 'schedule' ? (
        <>
          <SkeletonPanel className="space-y-4 rounded-3xl p-4">
            <SkeletonLine className="w-32" />
            <SkeletonLine className="w-full max-w-sm" />
            <div className="flex flex-wrap gap-2">
              <SkeletonBlock className="h-11 w-36 rounded-full" />
              <SkeletonBlock className="h-11 w-32 rounded-full" />
            </div>
            {[0, 1, 2].map((row) => (
              <div key={row} className="space-y-2 border-t border-stone-100 pt-3">
                <SkeletonLine className="w-40" />
                <SkeletonLine className="w-full max-w-64" />
                <SkeletonBlock className="h-9 w-28 rounded-full" />
              </div>
            ))}
          </SkeletonPanel>
          <SkeletonPanel className="space-y-4 rounded-3xl p-4">
            <SkeletonLine className="w-44" />
            <div className="grid gap-4 sm:grid-cols-2">
              {[0, 1, 2, 3, 4].map((field) => (
                <div key={field} className="space-y-1.5">
                  <SkeletonLine className="w-24" />
                  <SkeletonBlock className="h-11 w-full rounded-xl" />
                </div>
              ))}
            </div>
            <SkeletonBlock className="h-11 w-36 rounded-full" />
          </SkeletonPanel>
          <SkeletonPanel className="space-y-4 rounded-3xl p-4">
            <SkeletonLine className="w-44" />
            <SkeletonLine className="w-full max-w-sm" />
            <SkeletonBlock className="h-11 w-40 rounded-full" />
          </SkeletonPanel>
        </>
      ) : tab === 'recovery' ? (
        <>
          <SkeletonPanel className="space-y-3 rounded-3xl p-4">
            <SkeletonLine className="w-48" />
            {[0, 1, 2].map((index) => <SkeletonLine key={index} className="w-full max-w-md" />)}
          </SkeletonPanel>
          <div className="grid gap-4 lg:grid-cols-2">
            {[0, 1].map((index) => (
              <SkeletonPanel key={index} className="space-y-3 rounded-3xl p-4">
                <SkeletonLine className="w-44" />
                <SkeletonBlock className="h-11 rounded-xl" />
                <SkeletonBlock className="h-20 rounded-xl" />
                <SkeletonBlock className="h-10 w-44 rounded-full" />
              </SkeletonPanel>
            ))}
          </div>
          <SkeletonPanel className="space-y-3 rounded-3xl p-4">
            <SkeletonLine className="w-44" />
            <SkeletonBlock className="h-24 rounded-xl" />
          </SkeletonPanel>
        </>
      ) : tab === 'history' ? (
        <>
          <SkeletonPanel className="rounded-2xl p-3 sm:p-4">
            <div className="grid gap-3 min-[360px]:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 8 }, (_, index) => (
                <div key={index} className={index === 0 ? "space-y-1.5 min-[360px]:col-span-2 xl:col-span-1" : "space-y-1.5"}>
                  <SkeletonLine className="w-24" />
                  <SkeletonBlock className="h-11 w-full rounded-xl" />
                </div>
              ))}
            </div>
            <SkeletonBlock className="mt-3 h-11 w-40 rounded-full" />
          </SkeletonPanel>
          <div className="flex items-center justify-between">
            <SkeletonLine className="w-36" />
            <SkeletonBlock className="h-11 w-28 rounded-full" />
          </div>
          <div className="space-y-2 md:hidden">
            {[0, 1].map((index) => <SkeletonPanel key={index} className="h-48 rounded-2xl" />)}
          </div>
          <SkeletonPanel className="hidden divide-y divide-stone-100 rounded-2xl md:block">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="grid h-14 grid-cols-8 items-center gap-3 px-3">
                {Array.from({ length: 8 }, (_, cell) => <SkeletonLine key={cell} className="w-full" />)}
              </div>
            ))}
          </SkeletonPanel>
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, item) => (
              <SkeletonPanel key={item} className="rounded-3xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <SkeletonLine className="w-28 bg-stone-200/80" />
                  <SkeletonBlock className="h-9 w-9 rounded-full bg-stone-100" />
                </div>
                <SkeletonBlock className="mt-3 h-6 w-24 rounded-full bg-stone-200/70" />
                <SkeletonLine className="mt-3 w-full bg-stone-100" />
                <SkeletonLine className="mt-1.5 w-3/4 bg-stone-100" />
              </SkeletonPanel>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <SkeletonPanel className="rounded-3xl p-4">
              <SkeletonBlock className="h-4 w-32 bg-stone-200/80" />
              <div className="mt-4 space-y-3">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="rounded-2xl border border-stone-100 p-3">
                    <SkeletonLine className="w-48 bg-stone-200/70" />
                    <SkeletonLine className="mt-2 w-full bg-stone-100" />
                  </div>
                ))}
              </div>
            </SkeletonPanel>
            <SkeletonPanel className="rounded-3xl p-4">
              <SkeletonBlock className="h-4 w-36 bg-stone-200/80" />
              <div className="mt-4 space-y-3">
                {[0, 1, 2, 3, 4].map((item) => (
                  <SkeletonLine key={item} className="w-full bg-stone-100" />
                ))}
              </div>
            </SkeletonPanel>
          </div>
        </>
      )}
    </div>
  );
}

export function RouteSkeleton({ variant }: { variant: RouteSkeletonVariant }) {
  switch (variant) {
    case 'patients':
      return <PatientsSkeleton />;
    case 'archived-patients':
      return <ArchivedPatientsSkeleton />;
    case 'patient-detail':
      return <PatientDetailSkeleton />;
    case 'form':
      return <FormSkeleton />;
    case 'appointments':
      return <AppointmentsSkeleton />;
    case 'patient-appointments':
      return <PatientAppointmentsSkeleton />;
    case 'patient-dashboard':
      return <PatientDashboardSkeleton />;
    case 'staff-dashboard':
      return <StaffDashboardSkeleton />;
    case 'superadmin-dashboard':
      return <SuperadminDashboardSkeleton />;
    case 'calendar':
      return <CalendarSkeleton />;
    case 'progress':
      return <ProgressSkeleton />;
    case 'profile':
      return <ProfileSkeleton />;
    case 'intake':
      return <IntakeSkeleton />;
    case 'intake-review':
      return <IntakeReviewSkeleton />;
    case 'patient-intake':
      return <PatientIntakeSkeleton />;
    case 'history':
      return <HistorySkeleton />;
    case 'notifications':
      return <NotificationsSkeleton />;
    case 'settings':
      return <SettingsSkeleton />;
    case 'security':
      return <SecuritySkeleton />;
    case 'audit-logs':
      return <AuditLogsSkeleton />;
    case 'users':
      return <UsersSkeleton />;
    case 'backup-recovery':
      return <BackupRecoverySkeleton />;
    case 'backup-history':
      return <BackupRecoverySkeleton tab="history" />;
    case 'backup-restore':
      return <BackupRecoverySkeleton tab="recovery" />;
    case 'backup-schedule':
      return <BackupRecoverySkeleton tab="schedule" />;
    case 'print':
      return <PrintSkeleton />;
  }
}
