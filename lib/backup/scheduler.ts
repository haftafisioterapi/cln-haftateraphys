import { isRecoveryWriteBlocked } from '@/lib/maintenance';
import { and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { appSettings, backupJobs, backupSchedules } from '@/db/schema';
import { BACKUP_RPO_HOURS, BACKUP_TIMEZONE } from './config';
import { BackupJobCreationBlockedError, createBackupJob } from './jobs';
import type { BackupJobType } from './jobs';
import { notifyBackupOperators } from './notifications';
import { dispatchBackupWorker } from './dispatch';

export type ScheduleFrequency = (typeof backupSchedules.$inferSelect)['frequency'];
export type BackupSchedule = typeof backupSchedules.$inferSelect;

const HOUR_MS = 3_600_000;

function zonedParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  };
}

function timezoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - date.getTime();
}

function localToUtc(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): Date {
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
  let candidate = new Date(guess - timezoneOffsetMs(new Date(guess), timeZone));
  // One correction pass handles DST boundaries (Asia/Jakarta has none).
  const offset = timezoneOffsetMs(candidate, timeZone);
  candidate = new Date(guess - offset);
  return candidate;
}

const activeStatuses = [
  'QUEUED', 'PROCESSING', 'DUMPING', 'COMPRESSING', 'ENCRYPTING', 'UPLOADING', 'VERIFYING', 'CANCEL_REQUESTED',
] as const;

export function scheduleHours({ frequency, hour }: Pick<BackupSchedule, 'frequency' | 'hour'>) {
  const intervals: Partial<Record<ScheduleFrequency, number>> = {
    EVERY_4_HOURS: 4, EVERY_6_HOURS: 6, EVERY_12_HOURS: 12,
  };
  const step = intervals[frequency];
  if (!step) return [];
  const first = Math.max(0, Math.min(23, hour)) % step;
  return Array.from({ length: 24 / step }, (_, index) => first + index * step);
}

/** Next execution in UTC for the schedule's local timezone. */
export function computeNextRun(
  schedule: Pick<BackupSchedule, 'frequency' | 'hour' | 'weekday' | 'timezone'>,
  from = new Date(),
): Date {
  const timeZone = schedule.timezone || BACKUP_TIMEZONE;
  const local = zonedParts(from, timeZone);
  const hour = Math.max(0, Math.min(23, schedule.hour));
  const minute = 0;

  const hours = scheduleHours(schedule);
  if (hours.length) {
    const step = 24 / hours.length;
    let candidate = localToUtc({ ...local, hour: hours[0], minute }, timeZone);
    while (candidate.getTime() <= from.getTime()) {
      candidate = new Date(candidate.getTime() + step * HOUR_MS);
    }
    return candidate;
  }

  if (schedule.frequency === 'DAILY') {
    let candidate = localToUtc({ ...local, hour, minute }, timeZone);
    if (candidate.getTime() <= from.getTime()) {
      candidate = localToUtc({ ...local, day: local.day + 1, hour, minute }, timeZone);
      if (candidate.getTime() <= from.getTime()) {
        candidate = new Date(candidate.getTime() + 24 * HOUR_MS);
      }
    }
    return candidate;
  }

  if (schedule.frequency === 'WEEKLY') {
    const weekday = Math.max(0, Math.min(6, schedule.weekday));
    let candidate = localToUtc({ ...local, hour, minute }, timeZone);
    for (let index = 0; index < 8; index += 1) {
      const candidateParts = zonedParts(candidate, timeZone);
      // Intl weekday isn't used; derive from the UTC date of the local wall clock.
      const localDate = new Date(Date.UTC(candidateParts.year, candidateParts.month - 1, candidateParts.day));
      if (localDate.getUTCDay() === weekday && candidate.getTime() > from.getTime()) return candidate;
      const nextDay = new Date(
        Date.UTC(candidateParts.year, candidateParts.month - 1, candidateParts.day + 1, hour, minute),
      );
      candidate = localToUtc(
        {
          year: nextDay.getUTCFullYear(),
          month: nextDay.getUTCMonth() + 1,
          day: nextDay.getUTCDate(),
          hour,
          minute,
        },
        timeZone,
      );
    }
    return candidate;
  }

  throw new Error('Frekuensi jadwal CUSTOM_CRON belum diaktifkan.');
}

export async function ensureDefaultSchedules() {
  const db = getDb();
  const defaults: {
    name: string;
    type: BackupJobType;
    frequency: ScheduleFrequency;
    hour: number;
    retentionDays: number;
  }[] = [
    { name: 'Database setiap 6 jam', type: 'DATABASE', frequency: 'EVERY_6_HOURS', hour: 0, retentionDays: 30 },
    { name: 'Full system harian', type: 'FULL_SYSTEM', frequency: 'DAILY', hour: 2, retentionDays: 30 },
    { name: 'Dokumen harian', type: 'DOCUMENTS', frequency: 'DAILY', hour: 3, retentionDays: 30 },
  ];

  // An owner may rename the default when changing its interval.
  const [databaseSchedule] = await db.select({ id: backupSchedules.id }).from(backupSchedules)
    .where(eq(backupSchedules.type, 'DATABASE')).limit(1);
  for (const item of defaults) {
    if (item.type === 'DATABASE' && databaseSchedule) continue;
    await db.insert(backupSchedules).values({
      name: item.name,
      type: item.type,
      frequency: item.frequency,
      hour: item.hour,
      timezone: BACKUP_TIMEZONE,
      enabled: false,
      retentionDays: item.retentionDays,
      nextRunAt: null,
    }).onConflictDoNothing({ target: backupSchedules.name });
  }
}

export type SchedulerRunResult = {
  due: number;
  enqueued: { scheduleId: string; jobId: string; reference: string }[];
  skipped: { scheduleId: string; reason: string }[];
  missed: { scheduleId: string; scheduledFor: string | null }[];
  staleReleased: number;
  staleFailed: number;
};

export async function runBackupScheduler(options?: {
  now?: Date;
  enqueue?: (job: { id: string }) => Promise<void>;
}): Promise<SchedulerRunResult> {
  if (await isRecoveryWriteBlocked()) return { due: 0, enqueued: [], skipped: [], missed: [], staleReleased: 0, staleFailed: 0 };
  const now = options?.now ?? new Date();
  const db = getDb();

  const due = await db
    .select()
    .from(backupSchedules)
    .where(
      and(eq(backupSchedules.enabled, true), isNotNull(backupSchedules.nextRunAt), lte(backupSchedules.nextRunAt, now)),
    )
    .orderBy(backupSchedules.nextRunAt)
    .limit(25);

  const result: SchedulerRunResult = {
    due: due.length,
    enqueued: [],
    skipped: [],
    missed: [],
    staleReleased: 0,
    staleFailed: 0,
  };

  for (const schedule of due) {
    const scheduledFor = schedule.nextRunAt;
    const active = await db
      .select({ id: backupJobs.id, status: backupJobs.status })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.type, schedule.type),
          inArray(backupJobs.status, activeStatuses),
          eq(backupJobs.operation, 'BACKUP'),
        ),
      )
      .limit(1);

    if (active.length > 0) {
      result.skipped.push({ scheduleId: schedule.id, reason: 'Sudah ada job aktif untuk tipe ini.' });
      continue;
    }

    const idempotencyKey = `schedule:${schedule.id}:${scheduledFor?.toISOString() ?? 'manual'}`;
    let createdJob: Awaited<ReturnType<typeof createBackupJob>>;
    try {
      createdJob = await createBackupJob({
        type: schedule.type,
        trigger: 'SCHEDULED',
        operation: 'BACKUP',
        requestedBy: null,
        idempotencyKey,
        metadata: {
          scheduleId: schedule.id,
          scheduleName: schedule.name,
          scheduledFor: scheduledFor?.toISOString() ?? null,
        },
        maxRetries: 3,
      });
    } catch (error) {
      if (!(error instanceof BackupJobCreationBlockedError)) throw error;
      result.skipped.push({ scheduleId: schedule.id, reason: 'Freeze, quarantine, atau jadwal berubah saat enqueue.' });
      return result;
    }
    const { job, created } = createdJob;

    if (!created) {
      result.skipped.push({ scheduleId: schedule.id, reason: 'Job untuk jadwal ini sudah ada.' });
    } else {
      result.enqueued.push({ scheduleId: schedule.id, jobId: job.id, reference: job.reference });
      if (options?.enqueue) {
        await options.enqueue(job);
      } else {
        await dispatchBackupWorker(job.id);
      }
    }

    const lateness = scheduledFor ? now.getTime() - scheduledFor.getTime() : 0;
    if (lateness > 60 * 60_000) {
      result.missed.push({ scheduleId: schedule.id, scheduledFor: scheduledFor?.toISOString() ?? null });
    }

    await db
      .update(backupSchedules)
      .set({
        lastRunAt: now,
        lastEnqueuedAt: created ? now : schedule.lastEnqueuedAt,
        lastJobId: job.id,
        nextRunAt: computeNextRun(schedule, now),
        updatedAt: new Date(Math.max(Date.now(), schedule.updatedAt.getTime() + 1)),
      })
      .where(and(
        eq(backupSchedules.id, schedule.id),
        eq(backupSchedules.enabled, true),
        sql`date_trunc('milliseconds', ${backupSchedules.updatedAt}) = ${schedule.updatedAt.toISOString()}::timestamptz`,
      ));
  }

  if (result.missed.length > 0) {
    await notifyBackupOperators({
      title: 'Jadwal backup terlewat',
      message: `${result.missed.length} jadwal backup terlewat dan sudah diantrekan. Periksa kesehatan worker.`,
      dedupeWindowMs: 6 * 60 * 60_000,
    });
  }

  const { releaseStaleJobs } = await import('./jobs');
  const stale = await releaseStaleJobs();
  result.staleReleased = stale.released;
  result.staleFailed = stale.failed;

  await checkRpoCompliance(new Date());
  await recordSchedulerHeartbeat();
  return result;
}

async function checkRpoCompliance(now: Date) {
  try {
    const db = getDb();
    const [enabled] = await db
      .select({ id: backupSchedules.id })
      .from(backupSchedules)
      .where(eq(backupSchedules.enabled, true))
      .limit(1);
    if (!enabled) return;

    const [latest] = await db
      .select({ recoveryPointAt: backupJobs.recoveryPointAt, reference: backupJobs.reference })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.status, 'COMPLETED'),
          eq(backupJobs.operation, 'BACKUP'),
          inArray(backupJobs.type, ['DATABASE', 'FULL_SYSTEM']),
          eq(backupJobs.verificationStatus, 'VERIFIED'),
          isNull(backupJobs.deletedAt),
          isNotNull(backupJobs.recoveryPointAt),
          sql`not (coalesce(${backupJobs.metadata}, '{}'::jsonb) ? 'artifactDeletion')`,
        ),
      )
      .orderBy(desc(backupJobs.recoveryPointAt))
      .limit(1);

    const ageHours = latest?.recoveryPointAt ? (now.getTime() - latest.recoveryPointAt.getTime()) / 3_600_000 : null;
    if (ageHours === null || ageHours < 0 || ageHours > BACKUP_RPO_HOURS) {
      await notifyBackupOperators({
        title: 'RPO database terlampaui',
        message:
          ageHours === null
            ? `Belum ada backup terverifikasi; target RPO ${BACKUP_RPO_HOURS} jam tidak terpenuhi.`
          : ageHours < 0
            ? 'Timestamp recovery point berada di masa depan dan tidak eligible untuk RPO.'
            : `Recovery point terverifikasi terakhir ${Math.floor(ageHours)} jam lalu; target RPO ${BACKUP_RPO_HOURS} jam terlampaui.`,
        dedupeWindowMs: 6 * 60 * 60_000,
      });
    }
  } catch {
    // Monitoring must not break scheduler execution.
  }
}

export async function recordSchedulerHeartbeat() {
  if (await isRecoveryWriteBlocked()) return;
  try {
    await getDb()
      .insert(appSettings)
      .values({ key: 'backup_scheduler_heartbeat_at', value: new Date().toISOString() })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: new Date().toISOString(), updatedAt: new Date() },
      });
  } catch {
    // heartbeat is diagnostic only
  }
}

export async function getSchedulerHeartbeat(): Promise<Date | null> {
  try {
    const [row] = await getDb()
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, 'backup_scheduler_heartbeat_at'))
      .limit(1);
    if (!row) return null;
    const date = new Date(row.value);
    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

export async function getSchedules() {
  const rows = await getDb()
    .select({ schedule: backupSchedules, jobStatus: backupJobs.status })
    .from(backupSchedules)
    .leftJoin(backupJobs, and(
      eq(backupJobs.trigger, 'SCHEDULED'),
      eq(backupJobs.operation, 'BACKUP'),
      isNull(backupJobs.deletedAt),
      inArray(backupJobs.status, activeStatuses),
      sql`${backupJobs.metadata}->>'scheduleId' = ${backupSchedules.id}::text`,
    ))
    .orderBy(backupSchedules.type, desc(backupSchedules.updatedAt));
  return rows.map(({ schedule, jobStatus }) => ({
    ...schedule, jobStatus, hours: scheduleHours(schedule),
  }));
}

export async function getScheduleById(id: string) {
  const [row] = await getDb().select().from(backupSchedules).where(eq(backupSchedules.id, id)).limit(1);
  return row ?? null;
}
