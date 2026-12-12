import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { profiles, sessions, users } from '@/db/schema';

const EMAIL = 'e2e-verify-superadmin@dummy.hafta.test';

async function main() {
  const mode = process.argv[2] ?? 'create';
  const db = getDb();
  if (mode === 'cleanup') {
    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, EMAIL)).limit(1);
    if (user) {
      await db.delete(sessions).where(eq(sessions.userId, user.id));
      await db.delete(profiles).where(eq(profiles.userId, user.id));
      await db.delete(users).where(eq(users.id, user.id));
    }
    console.log('synthetic superadmin removed');
    process.exit(0);
  }

  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET missing');
  await db.delete(sessions).where(eq(sessions.token, 'placeholder-not-used'));
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, EMAIL)).limit(1);
  if (existing) {
    await db.delete(sessions).where(eq(sessions.userId, existing.id));
    await db.delete(profiles).where(eq(profiles.userId, existing.id));
    await db.delete(users).where(eq(users.id, existing.id));
  }
  const [created] = await db
    .insert(users)
    .values({ email: EMAIL, name: 'E2E Verify Superadmin', emailVerified: true, twoFactorEnabled: true })
    .returning({ id: users.id });
  await db.insert(profiles).values({ userId: created.id, accountType: 'SUPER_ADMIN', displayName: 'E2E Verify Superadmin' });
  const token = crypto.randomBytes(24).toString('base64url');
  await db.insert(sessions).values({ userId: created.id, token, expiresAt: new Date(Date.now() + 3600_000) });
  const signature = crypto.createHmac('sha256', secret).update(token).digest('base64');
  writeFileSync('/tmp/hafta-session.json', JSON.stringify({ token, value: encodeURIComponent(`${token}.${signature}`) }));
  console.log('synthetic superadmin + session ready');
  process.exit(0);
}
main();
