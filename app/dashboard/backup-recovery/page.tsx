import type { Metadata } from 'next';
import { DatabaseBackup } from 'lucide-react';
import { BackupRecoveryConsole } from '@/components/dashboard/backup/backup-recovery-console';
import { PERMISSIONS, hasPermission, requirePermission } from '@/lib/permissions';
import { requireSession } from '@/lib/auth/require-session';
import { getBackupConfigStatus } from '@/lib/backup/config';
import { ensureDefaultSchedules, getSchedules } from '@/lib/backup/scheduler';
import { loadRetentionPolicy } from '@/lib/backup/retention';
import {
  getBackupAuditLogs,
  getBackupHistory,
  getBackupOverview,
  getBackupRestores,
  getVerifiedBackups,
} from '@/server/queries/backup';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Backup & Recovery',
  description: 'Kelola pencadangan, pemulihan, dan perlindungan data Hafta.',
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function BackupRecoveryPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePermission(PERMISSIONS.BACKUP_VIEW);
  const { session, role } = await requireSession({ redirectToLogin: true });
  const params = await searchParams;
  const first = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const requestedTab = first('tab') ?? 'overview';
  const tab = ['overview', 'history', 'schedule', 'recovery', 'activity'].includes(requestedTab)
    ? requestedTab
    : 'overview';

  if (tab === 'overview' || tab === 'schedule') await ensureDefaultSchedules();

  const perPageParam = Number(first('perPage'));
  const perPage = [10, 20, 50, 100].includes(perPageParam) ? perPageParam : 20;

  const [overview, history, scheduleRows, restores, verifiedBackups, retentionPolicy, auditLogs] = await Promise.all([
    tab === 'overview' || tab === 'recovery' ? getBackupOverview() : null,
    tab === 'history' ? getBackupHistory({
      page: Number(first('page')) || 1,
      perPage,
      search: first('q'),
      type: first('type'),
      status: first('status'),
      trigger: first('trigger'),
      integrity: first('integrity'),
      from: first('from'),
      to: first('to'),
      sort: first('sort'),
    }) : null,
    tab === 'schedule' ? getSchedules() : [],
    tab === 'recovery' ? getBackupRestores(50) : [],
    tab === 'recovery' ? getVerifiedBackups(50) : [],
    tab === 'schedule' ? loadRetentionPolicy() : null,
    tab === 'activity' && hasPermission(role, PERMISSIONS.BACKUP_AUDIT_VIEW) ? getBackupAuditLogs(100) : [],
  ]);

  const config = overview?.config ?? getBackupConfigStatus();

  return (
    <div className="space-y-4 pb-8 sm:space-y-5">
      <BackupRecoveryConsole
        tab={tab}
        config={config}
        overview={overview}
        history={history}
        schedules={scheduleRows.map((schedule) => ({
          id: schedule.id,
          name: schedule.name,
          type: schedule.type,
          frequency: schedule.frequency,
          hour: schedule.hour,
          weekday: schedule.weekday,
          enabled: schedule.enabled,
          retentionDays: schedule.retentionDays,
          nextRunAt: schedule.nextRunAt?.toISOString() ?? null,
          lastRunAt: schedule.lastRunAt?.toISOString() ?? null,
          lastEnqueuedAt: schedule.lastEnqueuedAt?.toISOString() ?? null,
          updatedAt: schedule.updatedAt.toISOString(),
        }))}
        restores={restores}
        auditLogs={auditLogs}
        verifiedBackups={verifiedBackups}
        retentionPolicy={retentionPolicy}
        permissions={{
          create: hasPermission(role, PERMISSIONS.BACKUP_CREATE),
          cancel: hasPermission(role, PERMISSIONS.BACKUP_CANCEL),
          retry: hasPermission(role, PERMISSIONS.BACKUP_RETRY),
          download: hasPermission(role, PERMISSIONS.BACKUP_DOWNLOAD),
          verify: hasPermission(role, PERMISSIONS.BACKUP_VERIFY),
          scheduleManage: hasPermission(role, PERMISSIONS.BACKUP_SCHEDULE_MANAGE),
          retentionManage: hasPermission(role, PERMISSIONS.BACKUP_RETENTION_MANAGE),
          delete: hasPermission(role, PERMISSIONS.BACKUP_DELETE),
          restoreTest: hasPermission(role, PERMISSIONS.BACKUP_RESTORE_TEST),
          restoreRequest: hasPermission(role, PERMISSIONS.BACKUP_RESTORE_REQUEST),
          restoreApprove: hasPermission(role, PERMISSIONS.BACKUP_RESTORE_APPROVE),
          auditView: hasPermission(role, PERMISSIONS.BACKUP_AUDIT_VIEW),
        }}
        currentUserId={session.user.id}
        testRestoreEnabled={process.env.BACKUP_TEST_RESTORE_ENABLED === 'true'}
      />
      <p className="sr-only">
        <DatabaseBackup aria-hidden="true" /> Backup and disaster recovery dashboard.
      </p>
    </div>
  );
}
