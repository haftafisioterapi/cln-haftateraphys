import { getAuth } from '@/lib/auth';
import { getDb } from '@/db';
import { profiles } from '@/db/schema/profiles';
import { sessions, users } from '@/db/schema/auth';
import { eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { ForbiddenError, UnauthenticatedError } from '@/lib/permissions/policy';
import { getTwoFactorEnabled, requiresMfaEnrollment } from '@/lib/auth/mfa';
import { requiresVerifiedEmail } from '@/lib/auth/email-verification';
import { isRecoveryWriteBlocked } from '@/lib/maintenance';
import type { Role } from '@/lib/permissions';

// Single source of truth: re-export the shared error class so every caller
// (route handlers, server actions, queries) catches the same instance type.
// See QA-SEC-31: two duplicate UnauthenticatedError classes caused API routes
// to fall through to 500/404 instead of 401.
export { UnauthenticatedError };

async function loadSession(redirectToLogin: boolean) {
  const requestHeaders = await headers();
  const pathname = requestHeaders.get('x-pathname') ?? '';
  const isServerAction = requestHeaders.has('next-action');

  if (isServerAction && await isRecoveryWriteBlocked()) {
    throw new ForbiddenError('Perubahan data dijeda selama pemulihan.');
  }

  const session = await getAuth().api.getSession({
    headers: requestHeaders,
  });

  if (!session?.user?.id) {
    if (redirectToLogin) {
      // Dashboard adalah pintu masuk pasien. Pengunjung tanpa akun diarahkan
      // untuk membuat akun terlebih dahulu, dengan tautan login tersedia di
      // halaman pendaftaran bagi pasien yang sudah memiliki akun.
      if (pathname.startsWith('/dashboard')) {
        redirect('/register?reason=portal');
      }
      redirect('/login');
    }
    throw new UnauthenticatedError();
  }

  const db = getDb();
  const [account] = await db
    .select({ accountType: profiles.accountType, suspendedAt: users.suspendedAt })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (account?.suspendedAt) {
    // Revoke active sessions immediately so a suspended account cannot keep
    // accessing clinical data with an existing cookie.
    await db.delete(sessions).where(eq(sessions.userId, session.user.id));
    if (redirectToLogin) {
      redirect('/login?reason=suspended');
    }
    throw new UnauthenticatedError();
  }

  const role = (account?.accountType as Role) ?? 'USER';

  // MFA wajib untuk akun administratif di production. Enrolment tetap bisa
  // dilakukan dari halaman profil (satu-satunya path yang dikecualikan).
  // Server action/API tidak boleh melakukan redirect HTML; gunakan 403.
  if (process.env.NODE_ENV === 'production' && (role === 'ADMIN' || role === 'SUPER_ADMIN')) {
    const twoFactorEnabled = await getTwoFactorEnabled(session.user.id);
    if (
      requiresMfaEnrollment({
        role,
        twoFactorEnabled,
        pathname,
        nodeEnv: process.env.NODE_ENV,
      })
    ) {
      if (isServerAction || pathname.startsWith('/api/')) {
        throw new ForbiddenError('Aktifkan autentikasi dua faktor sebelum melanjutkan.');
      }
      redirect('/dashboard/profile?tab=keamanan&mfa=required');
    }
  }

  if (
    requiresVerifiedEmail({
      pathname,
      isServerAction,
      emailVerified: Boolean(session.user.emailVerified),
      nodeEnv: process.env.NODE_ENV,
    })
  ) {
    if (redirectToLogin && pathname.endsWith('/print')) {
      redirect('/dashboard/profile?tab=keamanan&verify=required');
    }
    throw new ForbiddenError('Verifikasi email Anda sebelum melakukan operasi ini.');
  }

  return { session, role };
}

// Dedupe session + profile lookups across layout, page, and nested server
// components within the same request. This removes the repeated auth
// round-trips that made client-side navigation feel slow.
const getCachedSession = cache((redirectToLogin: boolean) => loadSession(redirectToLogin));

export async function requireSession(options?: { redirectToLogin?: boolean }) {
  return getCachedSession(options?.redirectToLogin ?? false);
}
