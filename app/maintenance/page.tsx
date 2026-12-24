import type { Metadata } from 'next';
import { ErrorState } from '@/components/errors/error-state';
import { ErrorViewport, StandaloneErrorScreen } from '@/components/errors/error-viewport';
import { getMaintenanceFlags, decideMaintenance, isRecoveryWriteBlocked } from '@/lib/maintenance';
import { getAppSettingsUnsafe } from '@/server/queries/app-settings';
import { MaintenanceCountdown } from '@/components/maintenance-countdown';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pemeliharaan Sistem',
  robots: { index: false, follow: false },
};

/**
 * 503 pemeliharaan global.
 *
 * Recovery hanya memeriksa ulang ketersediaan layanan (reload). Tidak ada
 * auto-refresh loop, progress bar, atau estimasi yang tidak berasal dari
 * konfigurasi aktual (`flags.until`).
 */
export default async function MaintenancePage() {
  const [flags, settings] = await Promise.all([getMaintenanceFlags(), getAppSettingsUnsafe()]);
  const active = await isRecoveryWriteBlocked() || decideMaintenance({ flags }).mode === 'maintenance';
  const whatsappNumber = settings.clinic_phone.replace(/[^0-9]/g, '').replace(/^0/, '62');

  return (
    <StandaloneErrorScreen>
      <ErrorViewport context="standalone">
        <ErrorState
          code={503}
          title={flags.title}
          description={flags.message}
          retryMode="reload"
          retryLabel="Coba kembali"
          secondaryAction={{
            href: `https://wa.me/${whatsappNumber}`,
            label: 'Hubungi tim Hafta',
            external: true,
          }}
          supporting={
            <div className="flex flex-col items-center gap-3">
              <MaintenanceCountdown until={flags.until} />
              {!active ? (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Tidak ada pemeliharaan aktif saat ini. Halaman ini hanya ditampilkan ketika mode
                  pemeliharaan diaktifkan oleh Super Admin.
                </p>
              ) : null}
            </div>
          }
        />
      </ErrorViewport>
    </StandaloneErrorScreen>
  );
}
