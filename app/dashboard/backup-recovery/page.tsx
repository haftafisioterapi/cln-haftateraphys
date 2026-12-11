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

type SearchParams = Promise<{
  tab?: string;
  page?: string;
  perPage?: string;
  q?: string;
  type?: string;
  status?: string;
  trigger?: string;
  integrity?: string;
  from?: string;
  to?: string;
  sort?: string;
}>;

export default async function BackupRecoveryPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePermission(PERMISSIONS.BACKUP_VIEW);
  const { session, role } = await requireSession({ redirectToLogin: true });
  const params = await searchParams;
  const tab = ['overview', 'history', 'schedule', 'recovery', 'activity'].includes(params.tab ?? '')
    ? (params.tab as string)
    : 'overview';

  await ensureDefaultSchedules().catch(() => undefined);

  const perPageParam = Number(params.perPage);
  const perPage = [10, 20, 50, 100].includes(perPageParam) ? perPageParam : 20;

  const [overview, history, scheduleRows, restores, verifiedBackups, retentionPolicy, auditLogs] = await Promise.all([
    getBackupOverview(),
    getBackupHistory({
      page: Number(params.page) || 1,
      perPage,
      search: params.q,
      type: params.type,
      status: params.status,
      trigger: params.trigger,
      integrity: params.integrity,
      from: params.from,
      to: params.to,
      sort: params.sort,
    }),
    getSchedules(),
    getBackupRestores(50),
    getVerifiedBackups(50),
    loadRetentionPolicy(),
    hasPermission(role, PERMISSIONS.BACKUP_AUDIT_VIEW) ? getBackupAuditLogs(100) : Promise.resolve([]),
  ]);

  const config = getBackupConfigStatus();

  return (
    <div className="space-y-4 pb-8 sm:space-y-5">
      <BackupRecoveryConsole
        tab={tab}
        overview={{ ...overview, config }}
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
        workerConfigured={config.workerConfigured}
        testRestoreEnabled={process.env.BACKUP_TEST_RESTORE_ENABLED === 'true'}
        directDatabaseConfigured={config.directDatabaseConfigured}
      />
      <p className="sr-only">
        <DatabaseBackup aria-hidden="true" /> Backup and disaster recovery dashboard.
      </p>
    </div>
  );
}
