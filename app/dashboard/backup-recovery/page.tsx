import type { Metadata } from 'next';
import { desc, eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { backupJobs } from '@/db/schema';
import { DatabaseBackup } from 'lucide-react';
import { BackupRecoveryConsole } from '@/components/dashboard/backup/backup-recovery-console';
import { PERMISSIONS, hasPermission, requirePermission } from '@/lib/permissions';
import { requireSession } from '@/lib/auth/require-session';
import { checkTestRestoreTargets, getBackupConfigStatus, getProductionRecoveryPolicy, getTestRestoreAvailability } from '@/lib/backup/config';
import { ensureDefaultSchedules, getSchedules } from '@/lib/backup/scheduler';
import { loadRetentionPolicy } from '@/lib/backup/retention';
import { getEmergencyRecoveryPolicy } from '@/lib/backup/emergency';
import { getRecoveryFreezeState, isRecoveryWriteFrozen } from '@/lib/maintenance';
import { getRecoveryQuarantineState, readRecoveryQuarantineFile } from '@/lib/backup/recovery-quarantine';
import {
  getBackupAuditLogs,
  getBackupHistory,
  getBackupOverview,
  getBackupRestores,
  getBackupRestoreHistory,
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
  const recoveryFreezeState = tab === 'recovery' ? await getRecoveryFreezeState() : null;
  const quarantineState = tab === 'recovery' ? await getRecoveryQuarantineState() : null;
  let recoveryQuarantine: import('@/components/dashboard/backup/types').BackupRecoveryConsoleProps['recoveryQuarantine'] = null;
  if (tab === 'recovery' && quarantineState?.status !== 'DISABLED') {
    let record = quarantineState?.status === 'ACTIVE' ? quarantineState.record : null;
    if (!record && process.env.RECOVERY_QUARANTINE_FILE) {
      record = await readRecoveryQuarantineFile(process.env.RECOVERY_QUARANTINE_FILE).catch(() => null);
    }
    if (record) {
      const readinessResult = await getDb().execute<{ value: string }>(sql`
        select value from app_settings where key='recovery_application_readiness' limit 1
      `).catch(() => ({ rows: [] }));
      let readiness: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(readinessResult.rows[0]?.value ?? 'null');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) readiness = parsed as Record<string, unknown>;
      } catch { readiness = null; }
      recoveryQuarantine = {
        status: quarantineState?.status ?? 'UNAVAILABLE',
        operationReference: record.operationReference,
        restoreId: record.restoreId,
        backupReference: record.backupReference,
        databaseIdentity: record.databaseIdentity,
        r2Identity: record.r2Identity,
        phase: record.phase,
        releaseState: record.releaseState ?? null,
        writerContainmentReference: readiness?.status === 'VERIFIED' && readiness.operationReference === record.operationReference &&
          readiness.restoreId === record.restoreId && readiness.backupReference === record.backupReference &&
          readiness.databaseIdentity === record.databaseIdentity && readiness.r2Identity === record.r2Identity &&
          typeof readiness.writerContainmentReference === 'string'
          ? readiness.writerContainmentReference : null,
        validatedAt: readiness?.status === 'VERIFIED' && readiness.operationReference === record.operationReference &&
          readiness.restoreId === record.restoreId && typeof readiness.validatedAt === 'string' ? readiness.validatedAt : null,
        recoveryPointAt: record.recoveryPoint?.capturedAt ?? null,
        recoveryPurpose: record.recoveryPoint?.purpose ?? null,
        rpoExceptionRequired: readiness?.status === 'VERIFIED' && readiness.operationReference === record.operationReference &&
          readiness.restoreId === record.restoreId && readiness.rpoExceptionRequired === true,
      };
    }
  }

  const testTargets = tab === 'recovery' ? checkTestRestoreTargets() : Promise.resolve(getTestRestoreAvailability());
  const overviewPromise = tab === 'overview' || tab === 'recovery'
    ? testTargets.then((availability) => getBackupOverview({ testRestoreAvailability: availability }))
    : Promise.resolve(null);
  const [overview, history, scheduleRows, restores, recoveryHistory, verifiedBackups, retentionPolicy, auditLogs, testRestoreAvailability] = await Promise.all([
    overviewPromise,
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
    tab === 'recovery'
      ? getBackupRestores(50, recoveryFreezeState?.status === 'ACTIVE' ? recoveryFreezeState.record.requestId : null)
      : [],
    tab === 'recovery' ? getBackupRestoreHistory({
      page: Number(first('rpage')) || 1,
      perPage: 10,
      search: first('rq'),
      status: first('rstatus'),
      kind: first('rkind'),
    }) : Promise.resolve({ items: [], page: 1, pageCount: 1, totalCount: 0, perPage: 10, search: '', status: '', kind: '' }),
    tab === 'recovery' ? testTargets.then((targets) => getVerifiedBackups(50, targets)) : [],
    tab === 'schedule' ? loadRetentionPolicy() : null,
    tab === 'activity' && hasPermission(role, PERMISSIONS.BACKUP_AUDIT_VIEW) ? getBackupAuditLogs(100) : [],
    testTargets,
  ]);

  const config = overview?.config ?? getBackupConfigStatus();
  let emergencyControl = {
    enabled: false,
    frozen: false,
    stateUnavailable: false,
    overrideActive: false,
    generation: null as number | null,
    freezeRequestId: null as string | null,
    freezeIncident: null as string | null,
    activeSuperAdmins: 0,
    canonicalTarget: null as string | null,
    ownerAuthorizationConfigured: false,
    safetyBackups: [] as { restoreId: string; reference: string; status: string; verificationStatus: string }[],
  };
  if (tab === 'recovery' && role === 'SUPER_ADMIN') {
    const active = await getDb().execute<{ count: number }>(sql`
      select count(*)::int as count from profiles p join users u on u.id = p.user_id
      where p.account_type = 'SUPER_ADMIN' and u.suspended_at is null
    `);
    const policy = getEmergencyRecoveryPolicy();
    const freezeState = recoveryFreezeState ?? await getRecoveryFreezeState();
    const safetyRows = await getDb().select({
      restoreId: sql<string>`${backupJobs.metadata}->>'emergencyRestoreId'`,
      reference: backupJobs.reference,
      status: backupJobs.status,
      verificationStatus: backupJobs.verificationStatus,
    }).from(backupJobs).where(eq(backupJobs.trigger, 'RECOVERY_SAFETY'))
      .orderBy(desc(backupJobs.createdAt)).limit(20);
    emergencyControl = {
      enabled: Boolean(policy && hasPermission(role, PERMISSIONS.BACKUP_RESTORE_PRODUCTION)),
      frozen: freezeState.status === 'ACTIVE',
      stateUnavailable: freezeState.status === 'UNAVAILABLE',
      overrideActive: isRecoveryWriteFrozen(),
      generation: freezeState.status === 'UNAVAILABLE' ? null : freezeState.generation,
      freezeRequestId: freezeState.status === 'ACTIVE' ? freezeState.record.requestId : null,
      freezeIncident: freezeState.status === 'ACTIVE' ? freezeState.record.incident : null,
      activeSuperAdmins: active.rows[0]?.count ?? 0,
      canonicalTarget: policy?.targetIdentifier ?? null,
      ownerAuthorizationConfigured: Boolean(process.env.BACKUP_EMERGENCY_OWNER_APPROVAL?.trim()),
      safetyBackups: safetyRows.filter((row) => Boolean(row.restoreId)).map((row) => ({
        restoreId: row.restoreId!, reference: row.reference, status: row.status, verificationStatus: row.verificationStatus,
      })),
    };
  }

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
          hours: schedule.hours,
          jobStatus: schedule.jobStatus,
          checkedAt: new Date().toISOString(),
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
        recoveryHistory={recoveryHistory}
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
        productionRecoveryAvailable={getProductionRecoveryPolicy() === 'DUAL_APPROVAL'}
        testRestoreAvailability={testRestoreAvailability}
        recoveryQuarantine={recoveryQuarantine}
        emergencyControl={emergencyControl}
      />
      <p className="sr-only">
        <DatabaseBackup aria-hidden="true" /> Backup and disaster recovery dashboard.
      </p>
    </div>
  );
}
