import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { auditLogs, users } from '@/db/schema';

async function main() {
  const db = getDb();
  try {
    const rows = await db
      .select({ action: auditLogs.action, createdAt: auditLogs.createdAt, actorName: users.name })
      .from(auditLogs)
      .where(and(gte(auditLogs.createdAt, new Date(Date.now() - 7 * 86400000)), inArray(auditLogs.action, ['role.assign','user.suspend','user.session.revoke','user.session.revoke_others'])))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    console.log('security ok', rows.length);
  } catch (e) { console.error('security FAIL', e); }

  try {
    const actions = ['role.assign','user.suspend'];
    const list = sql.join(actions.map((a) => sql`${a}`), sql`, `);
    const expr = sql<string>`case when ${auditLogs.action} in (${list}) then 'security' else 'other' end`;
    const day = sql<string>`to_char((${auditLogs.createdAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
    const rows = await db.select({ day, bucket: expr, count: sql<number>`count(*)::int` }).from(auditLogs).groupBy(day, expr);
    console.log('case ok', rows.length);
  } catch (e) { console.error('case FAIL', e); }

  try {
    const day = sql<string>`to_char((${auditLogs.createdAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
    const rows = await db.select({ day, action: auditLogs.action, count: sql<number>`count(*)::int` }).from(auditLogs).groupBy(day, auditLogs.action);
    console.log('action-group ok', rows.length);
  } catch (e) { console.error('action-group FAIL', e); }
  process.exit(0);
}
main();
