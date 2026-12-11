import { and, eq, gte, isNull } from 'drizzle-orm';
import { getDb } from '@/db';
import { notifications, profiles, users } from '@/db/schema';

/**
 * Operational backup notifications. Only sends to active SUPER_ADMIN accounts,
 * never contains artifacts, credentials, signed URLs, or patient data.
 */
export async function notifyBackupOperators(input: {
  title: string;
  message: string;
  actionUrl?: string;
  dedupeWindowMs?: number;
}) {
  try {
    const db = getDb();
    const recipients = await db
      .select({ id: users.id })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(and(eq(profiles.accountType, 'SUPER_ADMIN'), isNull(users.suspendedAt)));

    if (recipients.length === 0) return { sent: 0, deduped: 0 };

    const windowStart = new Date(Date.now() - (input.dedupeWindowMs ?? 30 * 60_000));
    let sent = 0;
    let deduped = 0;
    for (const recipient of recipients) {
      const [existing] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, recipient.id),
            eq(notifications.title, input.title),
            gte(notifications.createdAt, windowStart),
          ),
        )
        .limit(1);
      if (existing) {
        deduped += 1;
        continue;
      }
      await db.insert(notifications).values({
        userId: recipient.id,
        title: input.title,
        message: input.message,
        actionUrl: input.actionUrl ?? '/dashboard/backup-recovery',
      });
      sent += 1;
    }
    return { sent, deduped };
  } catch {
    return { sent: 0, deduped: 0 };
  }
}
