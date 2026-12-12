import { getDb } from '@/db';
import { profiles, users } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
async function main() {
  const rows = await getDb()
    .select({ email: users.email, role: sql<string>`coalesce(${profiles.accountType}::text,'TANPA_ROLE')`, mfa: users.twoFactorEnabled })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id));
  console.log(rows.map((r) => `${r.email} [${r.role}] mfa=${r.mfa}`).join('\n'));
  process.exit(0);
}
main();
