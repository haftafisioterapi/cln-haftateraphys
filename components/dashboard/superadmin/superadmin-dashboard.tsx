import { getSuperadminDashboard } from '@/server/queries/superadmin-dashboard';
import { SuperadminControlCenter } from './control-center';

/**
 * Entry point server untuk Beranda Superadmin.
 *
 * Authorization, agregasi, dan isolasi kegagalan berada di
 * `getSuperadminDashboard()`. Komponen ini tidak melakukan query langsung.
 */
export async function SuperadminDashboardHome({ userName }: { userName: string }) {
  const data = await getSuperadminDashboard();
  return <SuperadminControlCenter data={data} userName={userName} />;
}
