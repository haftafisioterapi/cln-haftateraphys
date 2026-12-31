import Link from 'next/link';
import { Settings, Wrench } from 'lucide-react';
import { DashboardPageHeader } from '@/components/dashboard/dashboard-page-header';
import { SettingsForm } from '@/components/dashboard/settings-form';
import { PERMISSIONS, requirePermission } from '@/lib/permissions';
import { isEmailConfigured } from '@/lib/email/send-email';
import { isR2Configured } from '@/lib/storage/r2';
import { getAppSettings } from '@/server/queries/app-settings';
import { getMaintenanceFlags } from '@/lib/maintenance';
import { Button } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  await requirePermission(PERMISSIONS.SETTINGS_MANAGE);
  const [settings, maintenance] = await Promise.all([getAppSettings(), getMaintenanceFlags({ fresh: true })]);

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardPageHeader
        title="Pengaturan"
        description="Kelola konfigurasi umum, pengingat, dan status integrasi sistem."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Pengaturan' }]}
        icon={<Settings className="h-7 w-7 text-white" />}
      />
      <section
        className={`flex flex-col gap-3 rounded-3xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
          maintenance.enabled ? 'border-[var(--hafta-200)] bg-[var(--hafta-50)]' : 'border-border bg-card'
        }`}
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card text-[var(--hafta-ink)] ring-1 ring-border">
            <Wrench className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-bold text-[var(--hafta-ink)]">
              Mode pemeliharaan: {maintenance.enabled ? 'aktif' : 'tidak aktif'}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {maintenance.enabled
                ? 'Pengguna selain Super Admin diarahkan ke halaman pemeliharaan.'
                : 'Situs dapat diakses semua pengguna sesuai izinnya.'}
            </p>
          </div>
        </div>
        <Button variant="outline" nativeButton={false} render={<Link href="/dashboard/maintenance" />}>
          Kelola pemeliharaan
        </Button>
      </section>

      <SettingsForm initial={settings} emailConfigured={isEmailConfigured()} r2Configured={isR2Configured()} />
    </div>
  );
}
