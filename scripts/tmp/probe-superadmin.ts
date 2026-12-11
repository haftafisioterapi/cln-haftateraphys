import { desc, sql, eq, gte } from 'drizzle-orm';
import { getDb } from '@/db';
import { auditLogs, users } from '@/db/schema';

async function main() {
  const db = getDb();
  try {
    const rows = await db
      .select({ id: auditLogs.id, action: auditLogs.action, createdAt: auditLogs.createdAt, actorName: users.name })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(sql`${auditLogs.action} <> 'user.logout'`)
      .orderBy(desc(auditLogs.createdAt))
      .limit(5);
    console.log('activity ok', rows.length);
  } catch (error) {
    console.error('activity FAIL', error);
  }

  try {
    const dayExpression = sql<string>`to_char((${auditLogs.createdAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
    const bucketExpression = sql<string>`case when ${auditLogs.action} = 'user.login' then 'login' else 'other' end`;
    const rows = await db
      .select({ day: dayExpression, bucket: bucketExpression, count: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(gte(auditLogs.createdAt, new Date('2026-11-12T00:00:00+07:00')))
      .groupBy(dayExpression, bucketExpression);
    console.log('trend ok', rows.length, rows.slice(0, 3));
  } catch (error) {
    console.error('trend FAIL', error);
  }
  process.exit(0);
}
main();
