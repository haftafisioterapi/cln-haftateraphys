CREATE TYPE "public"."backup_consistency_status" AS ENUM('PENDING', 'VERIFIED', 'FAILED', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."backup_operation" AS ENUM('BACKUP', 'VERIFY', 'TEST_RESTORE', 'RETENTION');--> statement-breakpoint
CREATE TYPE "public"."backup_restore_kind" AS ENUM('TEST', 'PRODUCTION');--> statement-breakpoint
CREATE TYPE "public"."backup_restore_status" AS ENUM('REQUESTED', 'APPROVED', 'REJECTED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."backup_schedule_frequency" AS ENUM('EVERY_6_HOURS', 'EVERY_12_HOURS', 'DAILY', 'WEEKLY', 'CUSTOM_CRON');--> statement-breakpoint
CREATE TYPE "public"."backup_status" AS ENUM('QUEUED', 'PROCESSING', 'DUMPING', 'COMPRESSING', 'ENCRYPTING', 'UPLOADING', 'VERIFYING', 'COMPLETED', 'FAILED', 'CANCEL_REQUESTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."backup_trigger" AS ENUM('MANUAL', 'SCHEDULED', 'SYSTEM', 'RECOVERY_SAFETY');--> statement-breakpoint
CREATE TYPE "public"."backup_type" AS ENUM('DATABASE', 'DOCUMENTS', 'FULL_SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."backup_verification_status" AS ENUM('PENDING', 'VERIFYING', 'VERIFIED', 'FAILED', 'UNKNOWN');--> statement-breakpoint
CREATE TABLE "backup_job_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"status" "backup_status" NOT NULL,
	"stage" text,
	"message" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"type" "backup_type" NOT NULL,
	"operation" "backup_operation" DEFAULT 'BACKUP' NOT NULL,
	"trigger" "backup_trigger" NOT NULL,
	"status" "backup_status" DEFAULT 'QUEUED' NOT NULL,
	"stage" text,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recovery_point_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"duration_ms" integer,
	"file_size_bytes" bigint,
	"checksum_sha256" text,
	"archive_object_key" text,
	"manifest_object_key" text,
	"manifest_checksum_sha256" text,
	"encryption_key_id" text,
	"encryption_algorithm" text,
	"compression" text,
	"format_version" text,
	"verification_status" "backup_verification_status" DEFAULT 'PENDING' NOT NULL,
	"verification_checked_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"consistency_status" "backup_consistency_status" DEFAULT 'UNKNOWN' NOT NULL,
	"consistency_checked_at" timestamp with time zone,
	"database_table_count" integer,
	"database_object_count" integer,
	"document_object_count" integer,
	"document_total_bytes" bigint,
	"source_environment" text,
	"application_version" text,
	"git_commit_sha" text,
	"migration_version" text,
	"postgres_version" text,
	"error_code" text,
	"error_message" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"max_retries" integer DEFAULT 3 NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"heartbeat_at" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"requested_by_ip" text,
	"notes" text,
	"metadata" jsonb,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_restores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"backup_job_id" uuid NOT NULL,
	"kind" "backup_restore_kind" NOT NULL,
	"status" "backup_restore_status" DEFAULT 'REQUESTED' NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"request_reason" text,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"rejected_by" uuid,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"target_type" text,
	"target_identifier" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"result_summary" jsonb,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" "backup_type" NOT NULL,
	"frequency" "backup_schedule_frequency" NOT NULL,
	"cron_expression" text,
	"timezone" text DEFAULT 'Asia/Jakarta' NOT NULL,
	"hour" integer DEFAULT 2 NOT NULL,
	"weekday" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"retention_days" integer DEFAULT 30 NOT NULL,
	"next_run_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_enqueued_at" timestamp with time zone,
	"last_job_id" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"status" "backup_verification_status" NOT NULL,
	"method" text NOT NULL,
	"checksum_expected" text,
	"checksum_actual" text,
	"details" jsonb,
	"checked_by" uuid,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "backup_job_events" ADD CONSTRAINT "backup_job_events_job_id_backup_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."backup_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_jobs" ADD CONSTRAINT "backup_jobs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_jobs" ADD CONSTRAINT "backup_jobs_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_restores" ADD CONSTRAINT "backup_restores_backup_job_id_backup_jobs_id_fk" FOREIGN KEY ("backup_job_id") REFERENCES "public"."backup_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_restores" ADD CONSTRAINT "backup_restores_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_restores" ADD CONSTRAINT "backup_restores_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_restores" ADD CONSTRAINT "backup_restores_rejected_by_users_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_schedules" ADD CONSTRAINT "backup_schedules_last_job_id_backup_jobs_id_fk" FOREIGN KEY ("last_job_id") REFERENCES "public"."backup_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_schedules" ADD CONSTRAINT "backup_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_schedules" ADD CONSTRAINT "backup_schedules_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_verifications" ADD CONSTRAINT "backup_verifications_job_id_backup_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."backup_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_verifications" ADD CONSTRAINT "backup_verifications_checked_by_users_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backup_job_events_job_idx" ON "backup_job_events" USING btree ("job_id","created_at");--> statement-breakpoint
CREATE INDEX "backup_job_events_created_idx" ON "backup_job_events" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_jobs_reference_idx" ON "backup_jobs" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_jobs_idempotency_idx" ON "backup_jobs" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "backup_jobs_status_idx" ON "backup_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "backup_jobs_type_idx" ON "backup_jobs" USING btree ("type","created_at");--> statement-breakpoint
CREATE INDEX "backup_jobs_requested_at_idx" ON "backup_jobs" USING btree ("requested_at");--> statement-breakpoint
CREATE INDEX "backup_jobs_verification_idx" ON "backup_jobs" USING btree ("verification_status");--> statement-breakpoint
CREATE INDEX "backup_jobs_lease_idx" ON "backup_jobs" USING btree ("lease_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_restores_reference_idx" ON "backup_restores" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "backup_restores_job_idx" ON "backup_restores" USING btree ("backup_job_id");--> statement-breakpoint
CREATE INDEX "backup_restores_status_idx" ON "backup_restores" USING btree ("status","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_schedules_name_idx" ON "backup_schedules" USING btree ("name");--> statement-breakpoint
CREATE INDEX "backup_schedules_due_idx" ON "backup_schedules" USING btree ("enabled","next_run_at");--> statement-breakpoint
CREATE INDEX "backup_verifications_job_idx" ON "backup_verifications" USING btree ("job_id","checked_at");--> statement-breakpoint
INSERT INTO "backup_schedules" ("name", "type", "frequency", "hour", "timezone", "enabled", "retention_days")
VALUES
  ('Database setiap 6 jam', 'DATABASE', 'EVERY_6_HOURS', 0, 'Asia/Jakarta', false, 30),
  ('Full system harian', 'FULL_SYSTEM', 'DAILY', 2, 'Asia/Jakarta', false, 30),
  ('Dokumen harian', 'DOCUMENTS', 'DAILY', 3, 'Asia/Jakarta', false, 30)
ON CONFLICT ("name") DO NOTHING;
