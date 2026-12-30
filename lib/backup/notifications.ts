import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { getRecoveryQuarantineState } from './recovery-quarantine';

/** Send in-app updates to active Super Admin accounts. */
export async function notifyBackupOperators(input: {
  title: string;
  message: string;
  actionUrl?: string;
  dedupeWindowMs?: number;
}) {
  if ((await getRecoveryQuarantineState()).status !== 'DISABLED') return { sent: 0, deduped: 0 };
  try {
    const db = getDb();
    const earliest = new Date(Date.now() - (input.dedupeWindowMs ?? 30 * 60_000));
    const [, result] = await db.batch([
      db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`backup-notification:${input.title}`}, 0))`),
      db.execute<{ sent: number; deduped: number }>(sql`
        with recipients as (
          select users.id from users inner join profiles on profiles.user_id = users.id
          where profiles.account_type = 'SUPER_ADMIN' and users.suspended_at is null
        ), inserted as (
          insert into notifications (user_id, title, message, action_url)
          select id, ${input.title}, ${input.message}, ${input.actionUrl ?? '/dashboard/backup-recovery'}
          from recipients
          where not exists (
            select 1 from notifications
            where user_id = recipients.id and title = ${input.title} and created_at >= ${earliest.toISOString()}::timestamptz
          )
          returning id
        )
        select (select count(*)::int from inserted) as sent,
          ((select count(*) from recipients) - (select count(*) from inserted))::int as deduped
      `),
    ]);
    return result.rows[0] ?? { sent: 0, deduped: 0 };
  } catch {
    return { sent: 0, deduped: 0 };
  }
}
