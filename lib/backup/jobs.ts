import { getRecoveryFreezeState, isRecoveryWriteBlocked, isRecoveryWriteFrozen } from '@/lib/maintenance';
import { getRecoveryQuarantineState } from './recovery-quarantine';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, lt, not, or, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import {
  backupJobEvents,
  backupJobs,
  backupVerifications,
  type backupOperationEnum,
  type backupStatusEnum,
  type backupTriggerEnum,
  type backupTypeEnum,
  type backupVerificationStatusEnum,
} from '@/db/schema';
import { classifyBackupError, sanitizeBackupError } from './errors';
import { recoveryCoordinationLock, recoveryFreezeInactive, recoveryQuarantineInactive } from './recovery-coordination';
import { canTransition, generateBackupReference, isCancellable, isTerminal, nextRetryAt, type BackupJobStatus } from './state';

export type BackupJob = typeof backupJobs.$inferSelect;
export type BackupJobType = (typeof backupTypeEnum.enumValues)[number];
export type BackupJobTrigger = (typeof backupTriggerEnum.enumValues)[number];
export type BackupJobOperation = (typeof backupOperationEnum.enumValues)[number];
export type BackupVerificationStatus = (typeof backupVerificationStatusEnum.enumValues)[number];

export class BackupJobCreationBlockedError extends Error {
  readonly code = 'RECOVERY_WRITE_BLOCKED';

  constructor() {
    super('Pembuatan job backup dihentikan oleh freeze/quarantine atau jadwal berubah.');
  }
}

const ACTIVE_DB_STATUSES = [
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'CANCEL_REQUESTED',
] as const satisfies readonly (typeof backupStatusEnum.enumValues)[number][];

const ACTIVE_RETRY_STATUSES = [
  'QUEUED',
  'PROCESSING',
  'DUMPING',
  'COMPRESSING',
  'ENCRYPTING',
  'UPLOADING',
  'VERIFYING',
  'CANCEL_REQUESTED',
] as const satisfies readonly (typeof backupStatusEnum.enumValues)[number][];

const CANCELLABLE_BACKUP_STATUSES = (['QUEUED', ...ACTIVE_DB_STATUSES] as const)
  .filter((status) => isCancellable(status, 'BACKUP'));

function expiredLease(cutoff: Date) {
  return or(isNull(backupJobs.leaseExpiresAt), lt(backupJobs.leaseExpiresAt, cutoff));
}

function readyForAttempt(now: Date) {
  return or(isNull(backupJobs.nextAttemptAt), lt(backupJobs.nextAttemptAt, now));
}

export async function appendJobEvent(input: {
  jobId: string;
  status: BackupJobStatus;
  stage?: string | null;
  message?: string | null;
  metadata?: Record<string, unknown> | null;
}) {
  try {
    await getDb()
      .insert(backupJobEvents)
      .values({
        jobId: input.jobId,
        status: input.status,
        stage: input.stage ?? null,
        message: input.message ?? null,
        metadata: input.metadata ?? null,
      });
  } catch {
    // Event history is diagnostic; never fail the backup because of it.
  }
}

export async function createBackupJob(input: {
  type: BackupJobType;
  trigger: BackupJobTrigger;
  operation?: BackupJobOperation;
  requestedBy: string | null;
  idempotencyKey: string;
  notes?: string | null;
  metadata?: Record<string, unknown> | null;
  requestedByIp?: string | null;
  maxRetries?: number;
}): Promise<{ job: BackupJob; created: boolean }> {
  const db = getDb();
  if (input.trigger === 'RECOVERY_SAFETY') {
    throw new Error('Safety backup hanya boleh dibuat melalui emergency authorization transaction.');
  }
  if (await isRecoveryWriteBlocked()) throw new BackupJobCreationBlockedError();
  const [existing] = await db
    .select()
    .from(backupJobs)
    .where(eq(backupJobs.idempotencyKey, input.idempotencyKey))
    .limit(1);
  if (existing) return { job: existing, created: false };

  const id = randomUUID();
  const reference = generateBackupReference(new Date(), new Uint8Array(Buffer.from(id.replace(/-/g, ''), 'hex')));
  const operation = input.operation ?? 'BACKUP';

  try {
    const scheduleId = typeof input.metadata?.scheduleId === 'string' ? input.metadata.scheduleId : null;
    const scheduledFor = typeof input.metadata?.scheduledFor === 'string' ? input.metadata.scheduledFor : null;
    const scheduleGate = input.trigger !== 'SCHEDULED'
      ? sql`true`
      : scheduleId && scheduledFor
        ? sql`exists (select 1 from backup_schedules s where s.id = ${scheduleId}::uuid
            and s.enabled = true and s.next_run_at = ${scheduledFor}::timestamptz)`
        : sql`false`;
    const [, inserted] = await db.batch([
      db.execute(recoveryCoordinationLock),
      db.execute<{ id: string }>(sql`
        insert into backup_jobs (id, reference, idempotency_key, type, operation, trigger, status, stage,
          requested_by, requested_by_ip, notes, metadata, max_retries)
        select ${id}::uuid, ${reference}::text, ${input.idempotencyKey}::text, ${input.type}::backup_type,
          ${operation}::backup_operation, ${input.trigger}::backup_trigger, 'QUEUED'::backup_status,
          'Menunggu worker'::text, ${input.requestedBy}::uuid, ${input.requestedByIp ?? null}::text,
          ${input.notes ?? null}::text, ${JSON.stringify(input.metadata ?? null)}::jsonb, ${input.maxRetries ?? 3}::int
        where ${recoveryFreezeInactive} and ${recoveryQuarantineInactive} and ${scheduleGate}
        returning id::text as id
      `),
    ]);

    if (!inserted.rows[0]?.id) {
      const [winner] = await db
        .select()
        .from(backupJobs)
        .where(eq(backupJobs.idempotencyKey, input.idempotencyKey))
        .limit(1);
      if (winner) return { job: winner, created: false };
      throw new BackupJobCreationBlockedError();
    }
    const job = await getBackupJob(id);
    if (!job) throw new Error('Job backup yang baru dibuat tidak dapat dibaca kembali.');
    await appendJobEvent({
      jobId: job.id,
      status: 'QUEUED',
      stage: 'Menunggu worker',
      message: `Job ${job.reference} dibuat.`,
    });
    return { job, created: true };
  } catch (error) {
    // Unique idempotency race: return the winner.
    const [winner] = await db
      .select()
      .from(backupJobs)
      .where(eq(backupJobs.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (winner) return { job: winner, created: false };
    throw error;
  }
}

/** Create at most one active retry for a failed backup, serialized with all job creation. */
export async function createLinkedBackupRetry(input: {
  source: BackupJob;
  requestedBy: string;
  idempotencyKey: string;
}): Promise<{ job: BackupJob; created: boolean; alreadyQueued: boolean }> {
  const db = getDb();
  const id = randomUUID();
  const reference = generateBackupReference(new Date(), new Uint8Array(Buffer.from(id.replace(/-/g, ''), 'hex')));
  const insert = db.execute<{ id: string }>(sql`
    insert into backup_jobs (id, reference, idempotency_key, type, operation, trigger, status, stage,
      requested_by, notes, metadata, max_retries)
    select ${id}::uuid, ${reference}::text, ${input.idempotencyKey}::text, ${input.source.type}::backup_type,
      'BACKUP'::backup_operation, 'MANUAL'::backup_trigger, 'QUEUED'::backup_status,
      'Menunggu worker'::text, ${input.requestedBy}::uuid, ${input.source.notes ?? null}::text,
      ${JSON.stringify({ retryOfJobId: input.source.id, retryOfReference: input.source.reference })}::jsonb,
      ${input.source.maxRetries}::int
    where ${recoveryFreezeInactive} and ${recoveryQuarantineInactive}
      and not exists (
        select 1 from backup_jobs linked
        where linked.operation = 'BACKUP'::backup_operation
          and linked.deleted_at is null
          and linked.metadata->>'retryOfJobId' = ${input.source.id}
          and linked.status in ('QUEUED','PROCESSING','DUMPING','COMPRESSING','ENCRYPTING','UPLOADING','VERIFYING','CANCEL_REQUESTED')
      )
    on conflict (idempotency_key) do nothing
    returning id::text as id
  `);

  const [, inserted] = await db.batch([db.execute(recoveryCoordinationLock), insert]);
  const insertedId = inserted.rows[0]?.id;
  if (insertedId) {
    const job = await getBackupJob(insertedId);
    if (!job) throw new Error('Job retry yang baru dibuat tidak dapat dibaca kembali.');
    await appendJobEvent({
      jobId: job.id,
      status: job.status,
      stage: job.stage,
      message: `Retry tertaut ${input.source.reference} dibuat.`,
    });
    return { job, created: true, alreadyQueued: false };
  }

  const [idempotentJob] = await db.select().from(backupJobs)
    .where(eq(backupJobs.idempotencyKey, input.idempotencyKey)).limit(1);
  if (idempotentJob) {
    const metadata = idempotentJob.metadata as Record<string, unknown> | null;
    if (metadata?.retryOfJobId !== input.source.id) {
      throw new Error('Idempotency key retry sudah dipakai untuk permintaan lain.');
    }
    return { job: idempotentJob, created: false, alreadyQueued: ACTIVE_RETRY_STATUSES.includes(idempotentJob.status as (typeof ACTIVE_RETRY_STATUSES)[number]) };
  }

  const [activeRetry] = await db.select().from(backupJobs)
    .where(and(
      eq(backupJobs.operation, 'BACKUP'),
      sql`${backupJobs.metadata}->>'retryOfJobId' = ${input.source.id}`,
      inArray(backupJobs.status, [...ACTIVE_RETRY_STATUSES]),
      isNull(backupJobs.deletedAt),
    ))
    .orderBy(asc(backupJobs.createdAt))
    .limit(1);
  if (activeRetry) return { job: activeRetry, created: false, alreadyQueued: true };
  throw new BackupJobCreationBlockedError();
}

export async function getBackupJob(jobId: string): Promise<BackupJob | null> {
  const [job] = await getDb().select().from(backupJobs).where(eq(backupJobs.id, jobId)).limit(1);
  return job ?? null;
}

export async function transitionJob(
  jobId: string,
  to: BackupJobStatus,
  options?: {
    stage?: string | null;
    message?: string | null;
    metadata?: Record<string, unknown> | null;
    expectedFrom?: BackupJobStatus;
    workerId?: string;
  },
): Promise<{ job: BackupJob; changed: boolean; conflict: boolean }> {
  const db = getDb();
  const current = await getBackupJob(jobId);
  if (!current) throw new Error('Backup job tidak ditemukan.');

  const from = current.status as BackupJobStatus;
  if (options?.expectedFrom && from !== options.expectedFrom) {
    return { job: current, changed: false, conflict: true };
  }
  if (!canTransition(from, to)) {
    throw new Error(`Transisi status backup tidak valid: ${from} → ${to}.`);
  }

  const now = new Date();
  const patch: Partial<typeof backupJobs.$inferInsert> = {
    status: to,
    stage: options?.stage === undefined ? current.stage : options.stage,
    updatedAt: now,
  };
  if (to === 'PROCESSING' && !current.startedAt) patch.startedAt = now;
  if (to === 'CANCELLED') patch.cancelledAt = now;
  if (to === 'COMPLETED' || to === 'FAILED') patch.completedAt = now;

  const [updated] = await db
    .update(backupJobs)
    .set(patch)
    .where(and(
      eq(backupJobs.id, jobId), eq(backupJobs.status, from),
      ...(options?.workerId ? [eq(backupJobs.leaseOwner, options.workerId), sql`${backupJobs.leaseExpiresAt} > now()`] : []),
    ))
    .returning();

  if (!updated) {
    const latest = await getBackupJob(jobId);
    return { job: latest ?? current, changed: false, conflict: true };
  }

  await appendJobEvent({
    jobId,
    status: to,
    stage: options?.stage ?? null,
    message: options?.message ?? null,
    metadata: options?.metadata ?? null,
  });
  return { job: updated, changed: true, conflict: false };
}

/** Atomically claim one eligible job. Safe across multiple workers. */
export async function claimNextJob(
  workerId: string,
  leaseSeconds = 300,
  allowedOperations?: readonly BackupJobOperation[],
): Promise<BackupJob | null> {
  if (allowedOperations?.length === 0) return null;
  const quarantine = await getRecoveryQuarantineState();
  if (quarantine.status !== 'DISABLED') return null;
  const db = getDb();
  const now = new Date();
  // Freeze mode permits only safety backups and drill restores explicitly
  // bound to an emergency authorization. A queued ordinary TEST_RESTORE must
  // never become executable merely because the process is frozen.
  const freezeState = await getRecoveryFreezeState();
  if (freezeState.status === 'UNAVAILABLE' || (isRecoveryWriteFrozen() && freezeState.status !== 'ACTIVE')) return null;
  const recoveryOnly = freezeState.status === 'ACTIVE'
    ? or(
      and(eq(backupJobs.operation, 'BACKUP'), eq(backupJobs.trigger, 'RECOVERY_SAFETY'), sql`exists (
        select 1 from backup_restores r
        where exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
          and fs.value::jsonb->>'active' = 'true'
          and fs.value::jsonb->>'generation' = ${String(freezeState.generation)})
          and r.id::text = ${backupJobs.metadata}->>'emergencyRestoreId'
          and r.kind = 'PRODUCTION' and r.status = 'REQUESTED'
          and r.requested_by = ${backupJobs.requestedBy}
          and r.result_summary #>> '{emergencyGrant,incident}' = ${backupJobs.metadata}->>'incident'
          and ${backupJobs.metadata}->>'freezeGeneration' = ${String(freezeState.generation)}
          and r.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(freezeState.generation)}
          and exists (select 1 from backup_jobs source where source.id = r.backup_job_id
            and source.type = ${backupJobs.type} and source.operation = 'BACKUP'
            and source.status = 'COMPLETED' and source.verification_status = 'VERIFIED'
            and source.deleted_at is null)
      )`),
      and(eq(backupJobs.operation, 'TEST_RESTORE'), sql`exists (
        select 1 from backup_restores r
        where exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
          and fs.value::jsonb->>'active' = 'true'
          and fs.value::jsonb->>'generation' = ${String(freezeState.generation)})
          and r.id::text = ${backupJobs.metadata}->>'restoreId'
          and r.kind = 'TEST' and r.status = 'REQUESTED'
          and r.result_summary->>'emergencyAuthorized' = 'true'
          and r.result_summary->>'emergencyTarget' = r.target_identifier
          and r.result_summary->>'emergencyFreezeGeneration' = ${String(freezeState.generation)}
          and r.result_summary->>'emergencyManifest' is not null
          and r.result_summary->>'emergencySafetyBackupId' is not null
          and ${backupJobs.metadata}->>'emergencyAuthorized' = 'true'
          and ${backupJobs.metadata}->>'freezeGeneration' = ${String(freezeState.generation)}
          and ${backupJobs.metadata}->>'sourceJobId' = r.backup_job_id::text
          and exists (select 1 from backup_restores incident
            where incident.id = (r.result_summary->>'emergencyRequestId')::uuid
              and incident.kind = 'PRODUCTION' and incident.status = 'REQUESTED'
              and incident.requested_by = r.requested_by
              and incident.backup_job_id = r.backup_job_id
              and incident.result_summary #>> '{emergencyGrant,drillId}' = r.id::text
              and incident.result_summary #>> '{emergencyGrant,manifest}' = r.result_summary->>'emergencyManifest'
              and incident.result_summary #>> '{emergencyGrant,target}' = r.target_identifier
              and incident.result_summary #>> '{emergencyGrant,incident}' = r.result_summary->>'emergencyIncident'
              and incident.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(freezeState.generation)})
          and exists (select 1 from backup_jobs safety
            where safety.id::text = r.result_summary->>'emergencySafetyBackupId'
              and safety.operation = 'BACKUP' and safety.trigger = 'RECOVERY_SAFETY'
              and safety.status = 'COMPLETED' and safety.verification_status = 'VERIFIED'
              and safety.deleted_at is null
              and safety.metadata->>'emergencyRestoreId' = r.result_summary->>'emergencyRequestId'
              and safety.metadata->>'incident' = r.result_summary->>'emergencyIncident'
              and safety.metadata->>'freezeGeneration' = ${String(freezeState.generation)})
      )`),
    )
    : and(
      not(eq(backupJobs.trigger, 'RECOVERY_SAFETY')),
      recoveryFreezeInactive,
      sql`${backupJobs.metadata}->>'emergencyAuthorized' is distinct from 'true'`,
    );
  const operationScope = allowedOperations ? inArray(backupJobs.operation, [...allowedOperations]) : undefined;

  for (let pass = 0; pass < 5; pass += 1) {
    const candidates = await db
      .select({ id: backupJobs.id, status: backupJobs.status })
      .from(backupJobs)
      .where(
        and(
          recoveryOnly,
          ...(operationScope ? [operationScope] : []),
          isNull(backupJobs.deletedAt),
          or(
            and(
              eq(backupJobs.status, 'QUEUED'),
              readyForAttempt(now),
            ),
            and(
              inArray(backupJobs.status, [...ACTIVE_DB_STATUSES]),
              expiredLease(now),
              sql`${backupJobs.operation} <> 'TEST_RESTORE'`,
              or(eq(backupJobs.status, 'CANCEL_REQUESTED'), sql`${backupJobs.attempt} <= ${backupJobs.maxRetries}`),
            ),
          ),
        ),
      )
      .orderBy(asc(backupJobs.createdAt))
      .limit(5);

    for (const candidate of candidates) {
      const [, claimResult] = await db.batch([
        db.execute(recoveryCoordinationLock),
        db.update(backupJobs)
          .set({
            status: candidate.status === 'CANCEL_REQUESTED' ? 'CANCEL_REQUESTED' : 'PROCESSING',
            stage: candidate.status === 'CANCEL_REQUESTED' ? 'Membatalkan job' : 'Diklaim worker',
            leaseOwner: workerId,
            leaseExpiresAt: new Date(Date.now() + leaseSeconds * 1000),
            heartbeatAt: now,
            startedAt: sql`coalesce(${backupJobs.startedAt}, now())`,
            attempt: sql`${backupJobs.attempt} + 1`,
            updatedAt: now,
          })
          .where(and(
            recoveryOnly,
            ...(operationScope ? [operationScope] : []),
            recoveryQuarantineInactive,
            eq(backupJobs.id, candidate.id),
            eq(backupJobs.status, candidate.status),
            isNull(backupJobs.deletedAt),
            candidate.status === 'QUEUED' ? readyForAttempt(now) : expiredLease(now),
          ))
          .returning({ id: backupJobs.id }),
      ]);
      const claimedId = claimResult[0]?.id;
      const claimed = claimedId ? await getBackupJob(claimedId) : null;

      if (claimed) {
        await appendJobEvent({
          jobId: claimed.id,
          status: claimed.status,
          stage: 'Diklaim worker',
          message: `Worker ${workerId} mengambil job.`,
          metadata: { workerId, attempt: claimed.attempt },
        });
        return claimed;
      }
    }
  }
  return null;
}

/** Return a claim that was acquired while shutdown began before side effects start. */
export async function returnUnstartedClaim(jobId: string, workerId: string) {
  const [returned] = await getDb().update(backupJobs).set({
    status: 'QUEUED', stage: 'Menunggu worker', leaseOwner: null, leaseExpiresAt: null,
    heartbeatAt: null, startedAt: sql`case when ${backupJobs.attempt} <= 1 then null else ${backupJobs.startedAt} end`,
    attempt: sql`greatest(${backupJobs.attempt} - 1, 0)`, updatedAt: new Date(),
  }).where(and(eq(backupJobs.id, jobId), eq(backupJobs.leaseOwner, workerId),
    eq(backupJobs.status, 'PROCESSING'), sql`${backupJobs.leaseExpiresAt} > now()`))
    .returning({ id: backupJobs.id });
  if (returned) await appendJobEvent({ jobId, status: 'QUEUED', stage: 'Menunggu worker',
    message: 'Claim dikembalikan sebelum operasi dimulai karena worker sedang shutdown.', metadata: { workerId } });
  return Boolean(returned);
}

export async function heartbeatJob(jobId: string, workerId: string, leaseSeconds = 300) {
  const quarantine = await getRecoveryQuarantineState();
  if (quarantine.status !== 'DISABLED') return false;
  const now = new Date();
  const updated = await getDb()
    .update(backupJobs)
    .set({
      heartbeatAt: now,
      leaseExpiresAt: new Date(now.getTime() + leaseSeconds * 1000),
      updatedAt: now,
    })
    .where(and(
      eq(backupJobs.id, jobId),
      eq(backupJobs.leaseOwner, workerId),
      sql`${backupJobs.leaseExpiresAt} > now()`,
      not(eq(backupJobs.status, 'COMPLETED')),
      not(eq(backupJobs.status, 'FAILED')),
      not(eq(backupJobs.status, 'CANCELLED')),
    ))
    .returning({ id: backupJobs.id });
  return updated.length === 1;
}

export async function isCancelRequested(jobId: string): Promise<boolean> {
  const job = await getBackupJob(jobId);
  return (
    job?.status === 'CANCEL_REQUESTED' || Boolean(job?.cancelRequestedAt && !isTerminal(job.status as BackupJobStatus))
  );
}

export async function requestCancel(jobId: string): Promise<{ job: BackupJob; changed: boolean }> {
  const now = new Date();
  const [updated] = await getDb()
    .update(backupJobs)
    .set({
      status: sql`case when ${backupJobs.status} = 'QUEUED' then 'CANCELLED'::backup_status else 'CANCEL_REQUESTED'::backup_status end`,
      stage: sql`case when ${backupJobs.status} = 'QUEUED' then 'Dibatalkan sebelum diproses' else 'Permintaan pembatalan' end`,
      cancelledAt: sql`case when ${backupJobs.status} = 'QUEUED' then ${now.toISOString()}::timestamptz else null end`,
      completedAt: sql`case when ${backupJobs.status} = 'QUEUED' then ${now.toISOString()}::timestamptz else null end`,
      cancelRequestedAt: now,
      updatedAt: now,
    })
    .where(and(
      eq(backupJobs.id, jobId),
      eq(backupJobs.operation, 'BACKUP'),
      isNull(backupJobs.deletedAt),
      inArray(backupJobs.status, CANCELLABLE_BACKUP_STATUSES),
    ))
    .returning();
  if (!updated) {
    const latest = await getBackupJob(jobId);
    if (!latest || latest.deletedAt) throw new Error('Backup job tidak ditemukan.');
    if (latest.operation === 'BACKUP' && latest.status === 'CANCEL_REQUESTED') {
      return { job: latest, changed: false };
    }
    throw new Error('Backup pada status atau operasi ini tidak dapat dibatalkan.');
  }
  await appendJobEvent({
    jobId,
    status: updated.status,
    stage: updated.stage,
    message: updated.status === 'CANCELLED'
      ? 'Backup dibatalkan sebelum diklaim worker.'
      : 'Pembatalan diminta; worker akan berhenti pada checkpoint berikutnya.',
  });
  return { job: updated, changed: true };
}

export async function markJobCancelled(jobId: string, workerId: string) {
  const [updated] = await getDb()
    .update(backupJobs)
    .set({
      status: 'CANCELLED',
      stage: 'Dibatalkan',
      verificationStatus: 'UNKNOWN',
      cancelledAt: new Date(),
      completedAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(backupJobs.id, jobId),
        eq(backupJobs.status, 'CANCEL_REQUESTED'),
        eq(backupJobs.leaseOwner, workerId),
        sql`${backupJobs.leaseExpiresAt} > now()`,
      ),
    )
    .returning();
  if (updated) {
    await appendJobEvent({ jobId, status: 'CANCELLED', stage: 'Dibatalkan', message: 'Job dibatalkan.' });
  }
  return updated ?? null;
}

export async function markJobFailed(
  jobId: string,
  error: unknown,
  options?: { code?: string; retryable?: boolean; leaseExpiredBefore?: Date; expectedLeaseOwner?: string },
): Promise<BackupJob | null> {
  const job = await getBackupJob(jobId);
  if (!job || isTerminal(job.status) || job.status === 'CANCEL_REQUESTED') return null;
  if (options?.expectedLeaseOwner && job.leaseOwner !== options.expectedLeaseOwner) return null;
  const currentClaim = and(
    eq(backupJobs.id, jobId),
    eq(backupJobs.status, job.status),
    job.leaseOwner ? eq(backupJobs.leaseOwner, job.leaseOwner) : isNull(backupJobs.leaseOwner),
    options?.leaseExpiredBefore ? expiredLease(options.leaseExpiredBefore) : undefined,
    options?.expectedLeaseOwner ? sql`${backupJobs.leaseExpiresAt} > now()` : undefined,
  );

  const code = options?.code ?? classifyBackupError(error);
  const sanitized = sanitizeBackupError(error);
  const retryable = options?.retryable ?? true;
  const canRetry =
    retryable && job.attempt <= job.maxRetries && job.operation === 'BACKUP';

  if (canRetry) {
    const delay = nextRetryAt(job.retryCount);
    const [updated] = await getDb()
      .update(backupJobs)
      .set({
        status: 'QUEUED',
        stage: 'Menunggu percobaan ulang',
        errorCode: code,
        errorMessage: sanitized,
        retryCount: sql`${backupJobs.retryCount} + 1`,
        nextAttemptAt: delay,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(currentClaim)
      .returning();
    if (updated) {
      await appendJobEvent({
        jobId,
        status: 'QUEUED',
        stage: 'Menunggu percobaan ulang',
        message: `Percobaan gagal (${code}). Retry dijadwalkan ${delay.toISOString()}.`,
      });
      return updated;
    }
    return null;
  }

  const [failed] = await getDb()
    .update(backupJobs)
    .set({
      status: 'FAILED',
      stage: 'Gagal',
      verificationStatus: job.verificationStatus === 'PENDING' ? 'UNKNOWN' : job.verificationStatus,
      errorCode: code,
      errorMessage: sanitized,
      completedAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(currentClaim)
    .returning();
  if (failed) {
    await appendJobEvent({
      jobId,
      status: 'FAILED',
      stage: 'Gagal',
      message: sanitized,
      metadata: { code },
    });
  }
  return failed ?? null;
}

/**
 * Release jobs whose lease expired. A stale job that has exhausted its attempts
 * is failed instead of remaining active forever.
 */
export async function releaseStaleJobs(staleAfterSeconds = 300): Promise<{ released: number; failed: number }> {
  if (await isRecoveryWriteBlocked()) return { released: 0, failed: 0 };
  const db = getDb();
  const cutoff = new Date(Date.now() - staleAfterSeconds * 1000);
  const stale = await db
    .select({ id: backupJobs.id, status: backupJobs.status, attempt: backupJobs.attempt, maxRetries: backupJobs.maxRetries, operation: backupJobs.operation })
    .from(backupJobs)
    .where(
      and(
        inArray(backupJobs.status, ACTIVE_DB_STATUSES.filter((status) => status !== 'CANCEL_REQUESTED')),
        expiredLease(cutoff),
      ),
    )
    .limit(50);

  let released = 0;
  let failed = 0;
  for (const job of stale) {
    if (job.operation === 'TEST_RESTORE') {
      const result = await db.execute(sql`
        with expired as (
          update backup_jobs set status = 'FAILED', stage = 'Gagal', error_code = 'STALE_JOB',
            error_message = 'Lease uji pemulihan kedaluwarsa.', lease_owner = null, lease_expires_at = null,
            completed_at = now(), updated_at = now()
          where id = ${job.id}::uuid and status = ${job.status}::backup_status
            and (lease_expires_at is null or lease_expires_at < ${cutoff.toISOString()}::timestamptz)
          returning id, metadata
        ), affected as (
          update backup_restores set status = 'FAILED', completed_at = now(), updated_at = now(),
            error_message = 'Lease worker kedaluwarsa. Periksa target sebelum memulai uji baru.'
          from expired where backup_restores.id::text = expired.metadata->>'restoreId'
            and backup_restores.backup_job_id::text = expired.metadata->>'sourceJobId'
            and backup_restores.kind = 'TEST' and backup_restores.status in ('REQUESTED', 'RUNNING')
          returning backup_restores.id, backup_restores.reference, backup_restores.requested_by
        ), audited as (
          insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
          select requested_by, 'restore.failed', 'backup_restore', id::text,
            jsonb_build_object('reference', reference, 'code', 'STALE_JOB')
          from affected
        )
        select id from expired
      `);
      failed += result.rows.length;
    } else if (job.attempt > job.maxRetries) {
      const result = await markJobFailed(job.id, new Error('Stale job terdeteksi; batas retry tercapai.'), {
        code: 'STALE_JOB',
        retryable: false,
        leaseExpiredBefore: cutoff,
      });
      if (result) failed += 1;
    } else {
      const [updated] = await db
        .update(backupJobs)
        .set({
          status: 'QUEUED',
          stage: 'Menunggu worker (stale lease)',
          leaseOwner: null,
          leaseExpiresAt: null,
          retryCount: sql`${backupJobs.retryCount} + 1`,
          nextAttemptAt: new Date(Date.now() + 30_000),
          updatedAt: new Date(),
        })
        .where(and(eq(backupJobs.id, job.id), eq(backupJobs.status, job.status), expiredLease(cutoff)))
        .returning();
      if (updated) {
        await appendJobEvent({
          jobId: job.id,
          status: 'QUEUED',
          stage: 'Menunggu worker (stale lease)',
          message: 'Lease worker kedaluwarsa; job dikembalikan ke antrean.',
        });
        released += 1;
      }
    }
  }
  return { released, failed };
}

export async function recordVerification(input: {
  jobId: string;
  status: BackupVerificationStatus;
  method: string;
  checksumExpected?: string | null;
  checksumActual?: string | null;
  details?: Record<string, unknown> | null;
  checkedBy?: string | null;
  leaseFence?: { jobId: string; workerId: string };
}) {
  const db = getDb();
  if (input.leaseFence) {
    const now = new Date();
    const result = await db.execute<{ id: string }>(sql`
      with fence as materialized (
        select id from backup_jobs where id = ${input.leaseFence.jobId}::uuid
          and lease_owner = ${input.leaseFence.workerId}
          and lease_expires_at > now() and status not in ('COMPLETED','FAILED','CANCELLED')
        for update
      ), updated as (
        update backup_jobs set verification_status = ${input.status}::backup_verification_status,
          verification_checked_at = ${now.toISOString()}::timestamptz,
          verified_at = ${input.status === 'VERIFIED' ? now.toISOString() : null}::timestamptz,
          updated_at = ${now.toISOString()}::timestamptz
        where id = ${input.jobId}::uuid and exists (select 1 from fence) returning id
      )
      insert into backup_verifications (job_id,status,method,checksum_expected,checksum_actual,details,checked_by)
        select id, ${input.status}::backup_verification_status, ${input.method},
          ${input.checksumExpected ?? null}, ${input.checksumActual ?? null},
          ${JSON.stringify(input.details ?? null)}::jsonb, ${input.checkedBy ?? null}::uuid
        from updated returning job_id::text as id
    `);
    if (!result.rows.length) throw new Error('BACKUP_WORKER_LEASE_LOST');
    return;
  }
  await db.insert(backupVerifications).values({
    jobId: input.jobId,
    status: input.status,
    method: input.method,
    checksumExpected: input.checksumExpected ?? null,
    checksumActual: input.checksumActual ?? null,
    details: input.details ?? null,
    checkedBy: input.checkedBy ?? null,
  });

  const now = new Date();
  await db
    .update(backupJobs)
    .set({
      verificationStatus: input.status,
      verificationCheckedAt: now,
      verifiedAt: input.status === 'VERIFIED' ? now : null,
      updatedAt: now,
    })
    .where(eq(backupJobs.id, input.jobId));
}
