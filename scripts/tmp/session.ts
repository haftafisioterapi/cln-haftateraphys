import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { users } from '@/db/schema';
async function main() {
  const email = process.argv[2] ?? 'superadmin@dummy.hafta.test';
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET missing');
  const [row] = await getDb().select({ id: users.id, mfa: users.twoFactorEnabled }).from(users).where(eq(users.email, email)).limit(1);
  if (!row) throw new Error('user not found');
  const token = crypto.randomBytes(24).toString('base64url');
  await getDb().insert((await import('@/db/schema')).sessions).values({ userId: row.id, token, expiresAt: new Date(Date.now() + 3600_000) });
  const signature = crypto.createHmac('sha256', secret).update(token).digest('base64');
  writeFileSync('/tmp/hafta-session.json', JSON.stringify({ token, value: encodeURIComponent(`${token}.${signature}`), email, mfa: row.mfa }));
  console.log('session ready for', email, 'mfa:', row.mfa);
  process.exit(0);
}
main();
