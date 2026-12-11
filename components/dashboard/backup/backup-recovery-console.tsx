'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  CalendarClock,
  DatabaseBackup,
  LayoutDashboard,
  Loader2,
  Plus,
  RotateCcw,
  Settings2,
} from 'lucide-react';
import { DashboardPageHeader } from '@/components/dashboard/dashboard-page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BackupOverviewPanel } from './backup-overview';
import { BackupHistoryPanel } from './backup-history-panel';
import { BackupSchedulePanel } from './backup-schedule-panel';
import { BackupRecoveryPanel } from './backup-recovery-panel';
import { BackupActivityPanel } from './backup-activity-panel';
import { CreateBackupDialog } from './create-backup-dialog';
import { BackupDetailsDialog } from './backup-details-dialog';
import type { BackupRecoveryConsoleProps } from './types';

export function BackupRecoveryConsole(props: BackupRecoveryConsoleProps) {
  const router = useRouter();
  const [pending] = useTransition();
  const [createOpen, setCreateOpen] = useState(false);
  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  useEffect(() => {
    if (props.overview.counts.active === 0) return;
    const timer = window.setInterval(() => router.refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [props.overview.counts.active, router]);

  const activeTab = ['overview', 'history', 'schedule', 'recovery', 'activity'].includes(props.tab)
    ? props.tab
    : 'overview';

  function openTab(tab: string) {
    const params = new URLSearchParams(window.location.search);
    params.set('tab', tab);
    router.push(`${window.location.pathname}?${params.toString()}`);
  }

  function viewJob(jobId: string) {
    setDetailJobId(jobId);
    setDetailOpen(true);
  }

  function refresh() {
    router.refresh();
  }

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <DashboardPageHeader
        title="Backup & Recovery"
        description="Kelola pencadangan, pemulihan, dan perlindungan data Hafta."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Backup & Recovery' }]}
        icon={<DatabaseBackup className="h-6 w-6" />}
        action={
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:justify-end">
            {props.permissions.create ? (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--hafta-300)] px-4 text-xs font-bold text-[var(--hafta-ink)] transition-colors hover:bg-[var(--hafta-400)] sm:w-auto sm:px-5 sm:text-[13px]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Buat Backup
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => openTab('schedule')}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-stone-300 bg-white px-4 text-xs font-bold text-[var(--hafta-ink)] hover:bg-stone-50 sm:w-auto sm:px-5 sm:text-[13px]"
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" /> Pengaturan Backup
            </button>
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={openTab} className="w-full">
        <div className="-mx-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
          <TabsList className="inline-flex h-auto min-w-full items-center justify-start gap-1 rounded-2xl border border-stone-200/80 bg-stone-100/80 p-1 sm:min-w-0">
            {[
              { value: 'overview', label: 'Overview', icon: LayoutDashboard },
              { value: 'history', label: 'Riwayat Backup', icon: DatabaseBackup },
              { value: 'schedule', label: 'Jadwal Backup', icon: CalendarClock },
              { value: 'recovery', label: 'Pemulihan', icon: RotateCcw },
              ...(props.permissions.auditView ? [{ value: 'activity', label: 'Log Aktivitas', icon: Activity }] : []),
            ].map((item) => {
              const Icon = item.icon;
              return (
                <TabsTrigger
                  key={item.value}
                  value={item.value}
                  className="h-9 shrink-0 gap-1.5 whitespace-nowrap rounded-xl px-3 text-[11px] font-bold text-stone-600 data-[state=active]:bg-white data-[state=active]:text-[var(--hafta-ink)] data-[state=active]:shadow-sm sm:text-xs"
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {item.label}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        <TabsContent value="overview" className="mt-3">
          <BackupOverviewPanel
            overview={props.overview}
            permissions={props.permissions}
            onViewJob={viewJob}
            onCreate={() => setCreateOpen(true)}
            onOpenTab={openTab}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-3">
          <BackupHistoryPanel history={props.history} permissions={props.permissions} onViewJob={viewJob} />
        </TabsContent>

        <TabsContent value="schedule" className="mt-3">
          <BackupSchedulePanel
            schedules={props.schedules}
            retentionPolicy={props.retentionPolicy}
            permissions={props.permissions}
          />
        </TabsContent>

        <TabsContent value="recovery" className="mt-3">
          <BackupRecoveryPanel
            overview={props.overview}
            restores={props.restores}
            verifiedBackups={props.verifiedBackups}
            permissions={props.permissions}
            testRestoreEnabled={props.testRestoreEnabled}
            currentUserId={props.currentUserId}
          />
        </TabsContent>

        {props.permissions.auditView ? (
          <TabsContent value="activity" className="mt-3">
            <BackupActivityPanel auditLogs={props.auditLogs} permissions={props.permissions} />
          </TabsContent>
        ) : null}
      </Tabs>

      {pending ? (
        <p className="sr-only" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat
        </p>
      ) : null}

      <CreateBackupDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        config={props.overview.config}
        onCreated={refresh}
      />
      <BackupDetailsDialog
        jobId={detailJobId}
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) setDetailJobId(null);
        }}
      />
    </div>
  );
}
