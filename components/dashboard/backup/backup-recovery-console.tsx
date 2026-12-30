'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  CalendarClock,
  DatabaseBackup,
  LayoutDashboard,
  Plus,
  RotateCcw,
  Settings2,
} from 'lucide-react';
import { DashboardPageHeader } from '@/components/dashboard/dashboard-page-header';
import { Button } from '@/components/ui/button';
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
  const [pending, startTransition] = useTransition();
  const [createOpen, setCreateOpen] = useState(false);
  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const hasActiveJob = Boolean(
    props.overview?.counts.active ||
    props.schedules.some((schedule) => schedule.jobStatus) ||
    props.restores.some((restore) => restore.kind === 'TEST' && ['REQUESTED', 'RUNNING'].includes(restore.status)) ||
    props.history?.items.some((job) => job.canCancel || job.status === 'CANCEL_REQUESTED'),
  );
  useEffect(() => {
    if ((!hasActiveJob && props.tab !== 'schedule') || createOpen || detailOpen) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, hasActiveJob ? 15_000 : 60_000);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, createOpen, detailOpen, router, props.tab]);

  const activeTab = ['overview', 'history', 'schedule', 'recovery', 'activity'].includes(props.tab)
    ? props.tab
    : 'overview';

  function openTab(tab: string) {
    const params = new URLSearchParams(window.location.search);
    params.set('tab', tab);
    startTransition(() => router.push(`${window.location.pathname}?${params.toString()}`, { scroll: false }));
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
              <Button type="button" className="w-full sm:w-auto" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Buat Backup
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              nativeButton={false}
              render={<Link href="/dashboard/backup-recovery?tab=schedule#pengaturan-backup" />}
            >
              <Settings2 className="h-4 w-4" aria-hidden="true" /> Pengaturan Backup
            </Button>
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={openTab} className="w-full">
        <div className="hafta-scrollbar-inset -mx-3 overflow-x-auto px-3 pb-1 sm:mx-0 sm:px-0">
          <TabsList className="inline-flex h-auto min-w-full items-center justify-start gap-1 rounded-2xl border border-border bg-[var(--hafta-surface-soft)] p-1 sm:min-w-0">
            {[
              { value: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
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
                  className="h-9 shrink-0 cursor-pointer gap-1.5 whitespace-nowrap rounded-full px-3 text-[11px] font-bold text-muted-foreground data-[state=active]:bg-hafta-org-400 data-[state=active]:text-white data-[state=active]:shadow-sm sm:text-xs"
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {item.label}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        <TabsContent value="overview" className="mt-3">
          {props.overview && <BackupOverviewPanel
            overview={props.overview}
            permissions={props.permissions}
            onViewJob={viewJob}
            onCreate={() => setCreateOpen(true)}
            onOpenTab={openTab}
          />}
        </TabsContent>

        <TabsContent value="history" className="mt-3">
          {props.history && <BackupHistoryPanel history={props.history} permissions={props.permissions} onViewJob={viewJob} />}
        </TabsContent>

        <TabsContent value="schedule" className="mt-3">
          {props.retentionPolicy && <BackupSchedulePanel
            schedules={props.schedules}
            retentionPolicy={props.retentionPolicy}
            permissions={props.permissions}
          />}
        </TabsContent>

        <TabsContent value="recovery" className="mt-3">
          {props.overview && <BackupRecoveryPanel
            overview={props.overview}
            restores={props.restores}
            recoveryHistory={props.recoveryHistory}
            verifiedBackups={props.verifiedBackups}
            permissions={props.permissions}
            productionRecoveryAvailable={props.productionRecoveryAvailable}
            testRestoreAvailability={props.testRestoreAvailability}
            currentUserId={props.currentUserId}
            emergencyControl={props.emergencyControl}
            recoveryQuarantine={props.recoveryQuarantine}
          />}
        </TabsContent>

        {props.permissions.auditView ? (
          <TabsContent value="activity" className="mt-3">
            <BackupActivityPanel auditLogs={props.auditLogs} permissions={props.permissions} />
          </TabsContent>
        ) : null}
      </Tabs>

      {pending ? (
        <p className="sr-only" role="status">
          Memuat tab backup…
        </p>
      ) : null}

      <CreateBackupDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        config={props.config}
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
