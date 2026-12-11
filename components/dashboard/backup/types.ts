import type { BackupJobView, BackupOverview, BackupRestoreView } from '@/server/queries/backup';
import type { BackupRetentionPolicy } from '@/lib/backup/retention';

export type BackupScheduleView = {
  id: string;
  name: string;
  type: 'DATABASE' | 'DOCUMENTS' | 'FULL_SYSTEM';
  frequency: 'EVERY_6_HOURS' | 'EVERY_12_HOURS' | 'DAILY' | 'WEEKLY' | 'CUSTOM_CRON';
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

export type BackupHistoryView = {
  items: BackupJobView[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
};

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
  overview: BackupOverview;
  history: BackupHistoryView;
  schedules: BackupScheduleView[];
  restores: BackupRestoreView[];
  auditLogs: BackupAuditView[];
  verifiedBackups: BackupJobView[];
  retentionPolicy: BackupRetentionPolicy;
  permissions: BackupPermissions;
  currentUserId: string;
  workerConfigured: boolean;
  testRestoreEnabled: boolean;
  directDatabaseConfigured: boolean;
};
