'use client';

import { usePathname } from 'next/navigation';
import { PatientDashboardShell } from '@/components/patient/patient-dashboard-shell';
import { ProductTourProvider } from '@/components/product-tour';
import type { NotificationView } from "@/components/dashboard/notification-bell";
import type { Role } from '@/lib/permissions/roles';
import type { DashboardNavCounts } from '@/server/queries/nav-counts';

export function DashboardShellRouter({
  children,
  role,
  userId,
  userName,
  userEmail,
  avatarUrl,
  unreadCount,
  recentNotifications,
  navCounts,
  relativeTimeReferenceAt,
}: {
  children: React.ReactNode;
  role: Role;
  userId?: string;
  userName?: string;
  userEmail?: string;
  avatarUrl?: string | null;
  unreadCount?: number;
  recentNotifications?: NotificationView[];
  navCounts?: DashboardNavCounts;
  relativeTimeReferenceAt: string;
}) {
  const pathname = usePathname();
  if (pathname.endsWith('/print')) return <>{children}</>;

  return (
    <ProductTourProvider accountId={userId ?? userEmail ?? 'unknown-account'} role={role}>
      <PatientDashboardShell role={role} userName={userName} userEmail={userEmail} avatarUrl={avatarUrl} unreadCount={unreadCount} recentNotifications={recentNotifications} navCounts={navCounts} relativeTimeReferenceAt={relativeTimeReferenceAt}>
        {children}
      </PatientDashboardShell>
    </ProductTourProvider>
  );
}
