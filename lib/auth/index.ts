import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getDb } from '@/db';
import { accounts, sessions, twoFactor as twoFactorTable, users, verifications } from '@/db/schema';
import { createAuditLog } from '@/lib/audit';
import { sendEmail } from '@/lib/email/send-email';
import { renderHaftaEmail } from '@/lib/email/template';

function createAuth() {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  const authUrl = process.env.BETTER_AUTH_URL || appUrl;
  const useLocalOrigin =
    process.env.NODE_ENV === 'development' &&
    /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/.test(authUrl);

  return betterAuth({
    ...(useLocalOrigin && {
      baseURL: {
        allowedHosts: ['localhost', 'localhost:*', '127.0.0.1', '127.0.0.1:*'],
        protocol: 'http' as const,
        fallback: authUrl,
      },
    }),
    rateLimit: {
      enabled: process.env.NODE_ENV !== 'development',
      window: 60, // 60 detik per window
      max: 20,    // maksimal 20 percobaan per window
      storage: 'memory',
    },
    database: drizzleAdapter(getDb(), {
      provider: 'pg',
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        twoFactor: twoFactorTable,
      },
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        const message = renderHaftaEmail({
          title: 'Reset kata sandi',
          greeting: `Halo ${user.name || 'Pasien'},`,
          paragraphs: ['Kami menerima permintaan untuk mengatur ulang kata sandi akun Hafta Fisioterapi Anda.'],
          action: { label: 'Atur ulang kata sandi', url },
          note: 'Tautan berlaku selama 1 jam. Jika Anda tidak meminta reset, abaikan email ini.',
        });
        const sent = await sendEmail({ to: user.email, subject: 'Reset kata sandi Hafta Fisioterapi', ...message });

        await createAuditLog({
          action: 'user.password-reset-requested',
          targetType: 'user',
          targetId: user.id,
          meta: { emailSent: sent },
          userId: user.id,
        });
      },
    },
    emailVerification: {
      expiresIn: 60 * 60,
      sendOnSignUp: false,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        const message = renderHaftaEmail({
          title: 'Verifikasi email',
          greeting: `Halo ${user.name || 'Pasien'},`,
          paragraphs: ['Konfirmasi alamat email Anda untuk mengamankan akun Hafta Fisioterapi.'],
          action: { label: 'Verifikasi email', url },
          note: 'Tautan berlaku selama 1 jam.',
        });
        const sent = await sendEmail({ to: user.email, subject: 'Verifikasi email Hafta Fisioterapi', ...message });

        await createAuditLog({
          action: 'user.verification-requested',
          targetType: 'user',
          targetId: user.id,
          meta: { emailSent: sent },
          userId: user.id,
        });
      },
    },
    username: {
      enabled: true,
    },
    plugins: [
      twoFactor({
        issuer: 'Hafta',
        skipVerificationOnEnable: false,
      }),
    ],
    advanced: {
      database: {
        generateId: false,
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [account] = await getDb()
              .select({ suspendedAt: users.suspendedAt })
              .from(users)
              .where(eq(users.id, session.userId))
              .limit(1);
            if (account?.suspendedAt) {
              throw APIError.from('FORBIDDEN', {
                message: 'Akun Anda sedang ditangguhkan.',
                code: 'ACCOUNT_SUSPENDED',
              });
            }
          },
          after: async (session) => {
            await createAuditLog({
              action: 'user.login',
              targetType: 'session',
              targetId: session.id,
              meta: { userId: session.userId },
              userId: session.userId,
            });
          },
        },
        delete: {
          after: async (session) => {
            await createAuditLog({
              action: 'user.logout',
              targetType: 'session',
              targetId: session.id,
              meta: { userId: session.userId },
              userId: session.userId,
            });
          },
        },
      },
    },
    trustedOrigins: [appUrl],
  });
}

type AuthInstance = ReturnType<typeof createAuth>;

let _auth: AuthInstance | null = null;

// Lazily initialize so `next build` never evaluates a database connection.
export function getAuth(): AuthInstance {
  if (!_auth) {
    _auth = createAuth();
  }
  return _auth;
}

export type Session = AuthInstance['$Infer']['Session'];
