import Link from 'next/link';
import { CalendarDays, FileText, ShieldAlert, ShieldCheck } from 'lucide-react';
import { formatDateTime } from '@/lib/observability/format';
import type { SuperadminDashboardData } from '@/server/queries/superadmin-dashboard';
import { AttentionQueuePanel } from './attention-queue-panel';
import { BackupActionButton } from './backup-action-button';
import { BackupOverviewPanel } from './backup-overview-panel';
import { ClinicalOperationsPanel } from './clinical-summary-panel';
import { IntegrationHealthPanel } from './integration-health-panel';
import { RecentActivityPanel } from './recent-activity-panel';
import { SystemActivityPanel } from './system-activity-panel';
import { UserDistributionPanel } from './user-distribution-panel';
import { BackupStatusCard, SecurityCard, SystemStatusCard, UsersCard } from './summary-cards';

function todayLabel(): string {
  return new Date().toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function describeSystemState(data: SuperadminDashboardData): string {
  const { system, attention } = data;
  if (system.status === 'OUTAGE') {
    return 'Sistem mengalami gangguan kritis. Tinjau antrean temuan sebelum melakukan perubahan.';
  }
  if (attention.counts.P0 > 0) {
    return 'Ada temuan kritis yang memerlukan tindakan segera pada sistem Hafta.';
  }
  if (system.status === 'DEGRADED' || attention.counts.P1 > 0) {
    return 'Sebagian layanan atau perlindungan data memerlukan perhatian.';
  }
  if (system.status === 'NOT_CONFIGURED') {
    return 'Sebagian dependensi sistem belum dikonfigurasi pada environment ini.';
  }
  return 'Pantau kesehatan sistem, keamanan, pengguna, dan perlindungan data Hafta.';
}

/**
 * Komposisi Beranda Superadmin — System Control Center.
 *
 * Layout mengikuti kontrak yang disetujui:
 * - 4 summary card: 1 kolom (mobile), 2 kolom (tablet), 4 kolom (desktop).
 * - Grid 12 kolom: 8:4 untuk integrasi, tren, dan aktivitas vs antrean,
 *   distribusi pengguna, dan backup.
 * - Ringkasan klinis sebagai overview sekunder paling bawah.
 *
 * Komponen ini hanya menyusun tampilan; seluruh data sudah diotorisasi dan
 * diagregasi server-side pada `getSuperadminDashboard()`.
 */
export function SuperadminControlCenter({ data, userName }: { data: SuperadminDashboardData; userName: string }) {
  const firstName = userName.trim().split(' ')[0] || 'Super Admin';
  const description = describeSystemState(data);
  const backupDialogConfig = {
    backupStorageConfigured: data.backup.configuration.backupStorageConfigured,
    encryptionConfigured: data.backup.configuration.encryptionConfigured,
    currentEncryptionKeyId: data.backup.configuration.currentEncryptionKeyId,
  };

  return (
    <div className="space-y-4 pb-28 sm:space-y-5 lg:pb-6">
      <header className="flex flex-col gap-4 border-b border-border pb-3 pt-3 sm:flex-row sm:items-end sm:justify-between sm:pb-5 sm:pt-4">
        <div className="min-w-0 flex-1">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--hafta-50)] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <CalendarDays className="h-3 w-3" aria-hidden="true" />
            System Control Center
            <span aria-hidden="true">·</span>
            <span className="normal-case tracking-normal">{todayLabel()}</span>
          </p>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">Halo, {firstName}</h1>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground sm:text-sm">{description}</p>
        </div>

        <div className="flex w-full flex-row items-center gap-2 sm:w-auto sm:shrink-0">
          {data.capabilities.canCreateBackup ? (
            <BackupActionButton config={backupDialogConfig} className="flex-1 sm:flex-none" />
          ) : (
            <Link
              href="/dashboard/backup-recovery"
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-bold text-foreground transition-colors hover:bg-accent sm:flex-none sm:px-4"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              Konfigurasi Backup
            </Link>
          )}
          {data.capabilities.canViewAudit ? (
            <Link
              href="/dashboard/audit-logs"
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-bold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring sm:flex-none sm:px-4"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              Lihat Log Audit
            </Link>
          ) : null}
        </div>
      </header>

      <h2 className="sr-only">Ringkasan sistem</h2>

      {/* Mobile/tablet/laptop kecil: satu baris scroller (snap), tanpa grid.
          Grid 4 kolom baru aktif di ≥1280px (kontrak §15.2). */}
      <section
        aria-label="Ringkasan cepat sistem"
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 pb-1 scroll-px-4 sm:-mx-6 sm:px-6 sm:scroll-px-6 lg:-mx-8 lg:px-8 lg:scroll-px-8 xl:mx-0 xl:grid xl:grid-cols-4 xl:gap-3 xl:overflow-visible xl:px-0 xl:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="order-1 min-w-0 w-[80vw] max-w-[20rem] shrink-0 snap-start xl:w-auto xl:max-w-none">
          <SystemStatusCard system={data.system} />
        </div>
        <div className="order-2 min-w-0 w-[80vw] max-w-[20rem] shrink-0 snap-start xl:order-3 xl:w-auto xl:max-w-none">
          <SecurityCard security={data.security} />
        </div>
        <div className="order-3 min-w-0 w-[80vw] max-w-[20rem] shrink-0 snap-start xl:order-4 xl:w-auto xl:max-w-none">
          <BackupStatusCard backup={data.backup} />
        </div>
        <div className="order-4 min-w-0 w-[80vw] max-w-[20rem] shrink-0 snap-start xl:order-2 xl:w-auto xl:max-w-none">
          <UsersCard users={data.users} />
        </div>
      </section>

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          Status agregat diperiksa {formatDateTime(data.generatedAt)}
        </span>
        {data.freshness.systemHealth === 'stale' ? (
          <span className="rounded-full border border-[var(--hafta-200)] bg-[var(--hafta-50)] px-2 py-0.5 font-semibold text-[var(--hafta-700)]">
            Data telah melewati ambang freshness
          </span>
        ) : null}
        {data.errors.length > 0 ? (
          <span className="rounded-full border border-dashed border-border bg-card px-2 py-0.5 font-semibold text-muted-foreground">
            {data.errors.length} sumber data tidak lengkap
          </span>
        ) : null}
      </p>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* Kolom utama (8/12). Pada mobile wrapper dilepas (`contents`) agar
            urutan prioritas tetap: antrean temuan → infrastruktur → tren. */}
        <div className="min-w-0 max-lg:contents lg:order-1 lg:col-span-8">
          <div className="min-w-0 max-lg:order-2">
            <IntegrationHealthPanel system={data.system} />
          </div>
          <div className="mt-4 min-w-0 max-lg:order-4 max-lg:mt-0">
            <SystemActivityPanel trend={data.trend} />
          </div>
          <div className="mt-4 min-w-0 max-lg:order-6 max-lg:mt-0">
            <RecentActivityPanel activity={data.activity} />
          </div>
        </div>

        {/* Kolom pendamping (4/12). */}
        <div className="min-w-0 max-lg:contents lg:order-2 lg:col-span-4">
          <div className="min-w-0 max-lg:order-1">
            <AttentionQueuePanel attention={data.attention} />
          </div>
          <div className="mt-4 min-w-0 max-lg:order-5 max-lg:mt-0">
            <UserDistributionPanel users={data.users} />
          </div>
          <div className="mt-4 min-w-0 max-lg:order-7 max-lg:mt-0">
            <BackupOverviewPanel backup={data.backup} canCreateBackup={data.capabilities.canCreateBackup} />
          </div>
        </div>

        <div className="min-w-0 max-lg:order-8 lg:order-3 lg:col-span-12">
          <ClinicalOperationsPanel clinical={data.clinical} />
        </div>
      </div>
    </div>
  );
}
