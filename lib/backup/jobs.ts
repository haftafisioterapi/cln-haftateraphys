import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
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
import { canTransition, generateBackupReference, isCancellable, isTerminal, nextRetryAt, type BackupJobStatus } from './state';

export type BackupJob = typeof backupJobs.$inferSelect;
export type BackupJobType = (typeof backupTypeEnum.enumValues)[number];
export type BackupJobTrigger = (typeof backupTriggerEnum.enumValues)[number];
export type BackupJobOperation = (typeof backupOperationEnum.enumValues)[number];
export type BackupVerificationStatus = (typeof backupVerificationStatusEnum.enumValues)[number];

const ACTIVE_DB_STATUSES = [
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
    const [job] = await db
      .insert(backupJobs)
      .values({
        id,
        reference,
        idempotencyKey: input.idempotencyKey,
        type: input.type,
        operation,
        trigger: input.trigger,
        status: 'QUEUED',
        stage: 'Menunggu worker',
        requestedBy: input.requestedBy,
        requestedByIp: input.requestedByIp ?? null,
        notes: input.notes ?? null,
        metadata: input.metadata ?? null,
        maxRetries: input.maxRetries ?? 3,
      })
      .returning();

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
    .where(and(eq(backupJobs.id, jobId), eq(backupJobs.status, from)))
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
export async function claimNextJob(workerId: string, leaseSeconds = 300): Promise<BackupJob | null> {
  const db = getDb();
  const now = new Date();

  for (let pass = 0; pass < 5; pass += 1) {
    const candidates = await db
      .select({ id: backupJobs.id, status: backupJobs.status })
      .from(backupJobs)
      .where(
        and(
          isNull(backupJobs.deletedAt),
          or(
            and(
              eq(backupJobs.status, 'QUEUED'),
              readyForAttempt(now),
            ),
            and(
              inArray(backupJobs.status, [...ACTIVE_DB_STATUSES]),
              expiredLease(now),
              or(eq(backupJobs.status, 'CANCEL_REQUESTED'), sql`${backupJobs.attempt} <= ${backupJobs.maxRetries}`),
            ),
          ),
        ),
      )
      .orderBy(asc(backupJobs.createdAt))
      .limit(5);

    for (const candidate of candidates) {
      const [claimed] = await db
        .update(backupJobs)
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
          eq(backupJobs.id, candidate.id),
          eq(backupJobs.status, candidate.status),
          isNull(backupJobs.deletedAt),
          candidate.status === 'QUEUED' ? readyForAttempt(now) : expiredLease(now),
        ))
        .returning();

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

export async function heartbeatJob(jobId: string, workerId: string, leaseSeconds = 300) {
  const now = new Date();
  await getDb()
    .update(backupJobs)
    .set({
      heartbeatAt: now,
      leaseExpiresAt: new Date(now.getTime() + leaseSeconds * 1000),
      updatedAt: now,
    })
    .where(and(eq(backupJobs.id, jobId), eq(backupJobs.leaseOwner, workerId)));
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
  const db = getDb();
  const cutoff = new Date(Date.now() - staleAfterSeconds * 1000);
  const stale = await db
    .select({ id: backupJobs.id, status: backupJobs.status, attempt: backupJobs.attempt, maxRetries: backupJobs.maxRetries })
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
    if (job.attempt > job.maxRetries) {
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
}) {
  const db = getDb();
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
