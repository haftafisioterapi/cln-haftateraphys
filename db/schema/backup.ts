import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { users } from './auth';

/**
 * Backup & Disaster Recovery persistence.
 *
 * Clinical records are never hard-deleted by this feature. These tables only
 * describe backup artifacts/jobs. Deleting a backup row marks it archived
 * (`deletedAt`) so the audit trail remains reconstructable.
 */

export const backupTypeEnum = pgEnum('backup_type', ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM']);

export const backupTriggerEnum = pgEnum('backup_trigger', ['MANUAL', 'SCHEDULED', 'SYSTEM', 'RECOVERY_SAFETY']);

export const backupOperationEnum = pgEnum('backup_operation', ['BACKUP', 'VERIFY', 'TEST_RESTORE', 'RETENTION']);

export const backupStatusEnum = pgEnum('backup_status', [
  'QUEUED',
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'COMPLETED',
  'FAILED',
  'CANCEL_REQUESTED',
  'CANCELLED',
]);

export const backupVerificationStatusEnum = pgEnum('backup_verification_status', [
  'PENDING',
  'VERIFYING',
  'VERIFIED',
  'FAILED',
  'UNKNOWN',
]);

export const backupConsistencyStatusEnum = pgEnum('backup_consistency_status', [
  'PENDING',
  'VERIFIED',
  'FAILED',
  'UNKNOWN',
]);

export const backupRestoreKindEnum = pgEnum('backup_restore_kind', ['TEST', 'PRODUCTION']);

export const backupRestoreStatusEnum = pgEnum('backup_restore_status', [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'REVOKED',
]);

export const backupScheduleFrequencyEnum = pgEnum('backup_schedule_frequency', [
  'EVERY_6_HOURS',
  'EVERY_12_HOURS',
  'DAILY',
  'WEEKLY',
  'CUSTOM_CRON',
  'EVERY_4_HOURS',
]);

export const backupJobs = pgTable(
  'backup_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Human readable reference, e.g. BKP-20261212-A1B2C3. */
    reference: text('reference').notNull(),
    /** Client supplied retry-safe key; prevents duplicate jobs on repeated submit. */
    idempotencyKey: text('idempotency_key').notNull(),
    type: backupTypeEnum('type').notNull(),
    operation: backupOperationEnum('operation').default('BACKUP').notNull(),
    trigger: backupTriggerEnum('trigger').notNull(),
    status: backupStatusEnum('status').default('QUEUED').notNull(),
    stage: text('stage'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    /** The actual recovery point (snapshot start), not the completion timestamp. */
    recoveryPointAt: timestamp('recovery_point_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }),
    checksumSha256: text('checksum_sha256'),
    archiveObjectKey: text('archive_object_key'),
    manifestObjectKey: text('manifest_object_key'),
    manifestChecksumSha256: text('manifest_checksum_sha256'),
    encryptionKeyId: text('encryption_key_id'),
    encryptionAlgorithm: text('encryption_algorithm'),
    compression: text('compression'),
    formatVersion: text('format_version'),
    verificationStatus: backupVerificationStatusEnum('verification_status').default('PENDING').notNull(),
    verificationCheckedAt: timestamp('verification_checked_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    consistencyStatus: backupConsistencyStatusEnum('consistency_status').default('UNKNOWN').notNull(),
    consistencyCheckedAt: timestamp('consistency_checked_at', { withTimezone: true }),
    databaseTableCount: integer('database_table_count'),
    databaseObjectCount: integer('database_object_count'),
    documentObjectCount: integer('document_object_count'),
    documentTotalBytes: bigint('document_total_bytes', { mode: 'number' }),
    sourceEnvironment: text('source_environment'),
    applicationVersion: text('application_version'),
    gitCommitSha: text('git_commit_sha'),
    migrationVersion: text('migration_version'),
    postgresVersion: text('postgres_version'),
    errorCode: text('error_code'),
    /** Sanitized operator-facing message. Never raw stack traces/secrets. */
    errorMessage: text('error_message'),
    retryCount: integer('retry_count').default(0).notNull(),
    maxRetries: integer('max_retries').default(3).notNull(),
    attempt: integer('attempt').default(0).notNull(),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    requestedByIp: text('requested_by_ip'),
    notes: text('notes'),
    metadata: jsonb('metadata'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('backup_jobs_reference_idx').on(table.reference),
    uniqueIndex('backup_jobs_idempotency_idx').on(table.idempotencyKey),
    index('backup_jobs_status_idx').on(table.status, table.createdAt),
    index('backup_jobs_type_idx').on(table.type, table.createdAt),
    index('backup_jobs_requested_at_idx').on(table.requestedAt),
    index('backup_jobs_verification_idx').on(table.verificationStatus),
    index('backup_jobs_lease_idx').on(table.leaseExpiresAt),
  ],
);

export const backupJobEvents = pgTable(
  'backup_job_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => backupJobs.id, { onDelete: 'cascade' }),
    status: backupStatusEnum('status').notNull(),
    stage: text('stage'),
    message: text('message'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('backup_job_events_job_idx').on(table.jobId, table.createdAt),
    index('backup_job_events_created_idx').on(table.createdAt),
  ],
);

export const backupVerifications = pgTable(
  'backup_verifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => backupJobs.id, { onDelete: 'cascade' }),
    status: backupVerificationStatusEnum('status').notNull(),
    method: text('method').notNull(),
    checksumExpected: text('checksum_expected'),
    checksumActual: text('checksum_actual'),
    details: jsonb('details'),
    checkedBy: uuid('checked_by').references(() => users.id, { onDelete: 'set null' }),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('backup_verifications_job_idx').on(table.jobId, table.checkedAt)],
);

export const backupSchedules = pgTable(
  'backup_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    type: backupTypeEnum('type').notNull(),
    frequency: backupScheduleFrequencyEnum('frequency').notNull(),
    /** Cron fallback only when frequency = CUSTOM_CRON. */
    cronExpression: text('cron_expression'),
    timezone: text('timezone').default('Asia/Jakarta').notNull(),
    /** Local hour (0-23) for DAILY/WEEKLY schedules. */
    hour: integer('hour').default(2).notNull(),
    /** 0=Sunday..6=Saturday for WEEKLY schedules. */
    weekday: integer('weekday').default(0).notNull(),
    enabled: boolean('enabled').default(false).notNull(),
    retentionDays: integer('retention_days').default(30).notNull(),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastEnqueuedAt: timestamp('last_enqueued_at', { withTimezone: true }),
    lastJobId: uuid('last_job_id').references(() => backupJobs.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('backup_schedules_name_idx').on(table.name),
    index('backup_schedules_due_idx').on(table.enabled, table.nextRunAt),
  ],
);

export const backupRestores = pgTable(
  'backup_restores',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reference: text('reference').notNull(),
    backupJobId: uuid('backup_job_id')
      .notNull()
      .references(() => backupJobs.id, { onDelete: 'restrict' }),
    kind: backupRestoreKindEnum('kind').notNull(),
    status: backupRestoreStatusEnum('status').default('REQUESTED').notNull(),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    requestReason: text('request_reason'),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    rejectedBy: uuid('rejected_by').references(() => users.id, { onDelete: 'set null' }),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
    targetType: text('target_type'),
    targetIdentifier: text('target_identifier'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    resultSummary: jsonb('result_summary'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('backup_restores_reference_idx').on(table.reference),
    index('backup_restores_job_idx').on(table.backupJobId),
    index('backup_restores_status_idx').on(table.status, table.requestedAt),
  ],
);

export const backupJobsRelations = relations(backupJobs, ({ one, many }) => ({
  requestedByUser: one(users, {
    fields: [backupJobs.requestedBy],
    references: [users.id],
  }),
  events: many(backupJobEvents),
  verifications: many(backupVerifications),
}));

export const backupJobEventsRelations = relations(backupJobEvents, ({ one }) => ({
  job: one(backupJobs, {
    fields: [backupJobEvents.jobId],
    references: [backupJobs.id],
  }),
}));

export const backupVerificationsRelations = relations(backupVerifications, ({ one }) => ({
  job: one(backupJobs, {
    fields: [backupVerifications.jobId],
    references: [backupJobs.id],
  }),
}));

export const backupRestoresRelations = relations(backupRestores, ({ one }) => ({
  backupJob: one(backupJobs, {
    fields: [backupRestores.backupJobId],
    references: [backupJobs.id],
  }),
}));
