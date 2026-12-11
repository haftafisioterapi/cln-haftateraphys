import { getDb } from '@/db';
import { users, profiles } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
async function main() {
  const rows = await getDb()
    .select({ email: users.email, role: sql<string>`coalesce(${profiles.accountType}::text,'TANPA_ROLE')` })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id));
  console.log(rows.map((r) => `${r.email} [${r.role}]`).join('\n'));
  process.exit(0);
}
main();
