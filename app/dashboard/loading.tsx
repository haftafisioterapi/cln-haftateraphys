import { RouteSkeleton } from '@/components/dashboard/skeletons/route-skeletons';

/**
 * Role-aware dashboard skeleton. Rendered synchronously so it appears as soon
 * as navigation starts; the visible variant is selected by the shell's
 * `data-role` attribute through CSS (see globals.css).
 *
 * Superadmin mendapat skeleton System Control Center sendiri agar struktur
 * section (kartu, integrasi, antrean, chart, backup, ringkasan klinik) sama
 * dengan halaman final dan tidak terjadi layout shift.
 */
export default function DashboardLoading() {
  return (
    <>
      <div className="skeleton-patient-only">
        <RouteSkeleton variant="patient-dashboard" />
      </div>
      <div className="skeleton-dashboard-staff">
        <RouteSkeleton variant="staff-dashboard" />
      </div>
      <div className="skeleton-dashboard-superadmin">
        <RouteSkeleton variant="superadmin-dashboard" />
      </div>
    </>
  );
}
