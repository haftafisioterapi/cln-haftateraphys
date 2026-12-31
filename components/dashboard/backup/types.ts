import type { BackupJobView, BackupOverview, BackupRestoreView, getBackupHistory, getBackupRestoreHistory } from '@/server/queries/backup';
import type { BackupConfigStatus, TestRestoreAvailability } from '@/lib/backup/config';
import type { BackupRetentionPolicy } from '@/lib/backup/retention';

export type BackupScheduleView = {
  id: string;
  name: string;
  type: 'DATABASE' | 'DOCUMENTS' | 'FULL_SYSTEM';
  frequency: 'EVERY_4_HOURS' | 'EVERY_6_HOURS' | 'EVERY_12_HOURS' | 'DAILY' | 'WEEKLY' | 'CUSTOM_CRON';
  hours: number[];
  jobStatus: BackupJobView['status'] | null;
  checkedAt: string;
  hour: number;
  weekday: number;
  enabled: boolean;
  retentionDays: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastEnqueuedAt: string | null;
  updatedAt: string;
};

export type BackupAuditView = {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
  actorName: string | null;
  actorEmail: string | null;
};

export type BackupHistoryView = Awaited<ReturnType<typeof getBackupHistory>>;

export type BackupPermissions = {
  create: boolean;
  cancel: boolean;
  retry: boolean;
  download: boolean;
  verify: boolean;
  scheduleManage: boolean;
  retentionManage: boolean;
  delete: boolean;
  restoreTest: boolean;
  restoreRequest: boolean;
  restoreApprove: boolean;
  auditView: boolean;
};

export type BackupRecoveryConsoleProps = {
  tab: string;
  config: BackupConfigStatus;
  overview: BackupOverview | null;
  history: BackupHistoryView | null;
  schedules: BackupScheduleView[];
  restores: BackupRestoreView[];
  recoveryHistory: Awaited<ReturnType<typeof getBackupRestoreHistory>>;
  auditLogs: BackupAuditView[];
  verifiedBackups: BackupJobView[];
  retentionPolicy: BackupRetentionPolicy | null;
  permissions: BackupPermissions;
  currentUserId: string;
  productionRecoveryAvailable: boolean;
  testRestoreAvailability: TestRestoreAvailability;
  recoveryQuarantine: {
    status: 'ACTIVE' | 'UNAVAILABLE' | 'DISABLED';
    operationReference: string;
    restoreId: string;
    backupReference: string;
    databaseIdentity: string;
    r2Identity: string;
    phase: string;
    releaseState: 'PENDING' | 'COMPLETED' | null;
    writerContainmentReference: string | null;
    validatedAt: string | null;
    recoveryPointAt?: string | null;
    recoveryPurpose?: 'PLANNED_CUTOVER' | 'EMERGENCY_DISASTER_RECOVERY' | null;
    rpoExceptionRequired?: boolean;
  } | null;
  emergencyControl: {
    enabled: boolean; frozen: boolean; stateUnavailable: boolean; overrideActive: boolean;
    generation: number | null; freezeRequestId: string | null; freezeIncident: string | null; activeSuperAdmins: number; canonicalTarget: string | null;
    ownerAuthorizationConfigured: boolean;
    safetyBackups: { restoreId: string; reference: string; status: string; verificationStatus: string }[];
  };
};
