import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { emailOTP, twoFactor } from 'better-auth/plugins';
import { eq } from 'drizzle-orm';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getDb } from '@/db';
import { accounts, sessions, twoFactor as twoFactorTable, users, verifications } from '@/db/schema';
import { createAuditLog } from '@/lib/audit';
import { sendEmailWithResult } from '@/lib/email/send-email';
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
    },
    emailVerification: {
      sendOnSignUp: false,
      autoSignInAfterVerification: true,
    },
    username: {
      enabled: true,
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 5 * 60,
        allowedAttempts: 3,
        storeOTP: 'hashed',
        resendStrategy: 'rotate',
        rateLimit: { window: 60, max: 3 },
        overrideDefaultEmailVerification: true,
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== 'email-verification' && type !== 'forget-password') {
            throw new Error('Tipe Email OTP ini tidak diaktifkan.');
          }

          const [user] = await getDb()
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(eq(users.email, email))
            .limit(1);
          const isPasswordReset = type === 'forget-password';
          const message = renderHaftaEmail({
            title: isPasswordReset ? 'Kode reset kata sandi' : 'Kode verifikasi email',
            greeting: `Halo ${user?.name || 'Pengguna Hafta'},`,
            paragraphs: [isPasswordReset
              ? 'Gunakan kode berikut untuk mengatur ulang kata sandi akun Hafta Fisioterapi Anda.'
              : 'Gunakan kode berikut untuk memverifikasi alamat email akun Hafta Fisioterapi Anda.'],
            code: otp,
            note: 'Kode berlaku selama 5 menit. Jika Anda tidak meminta kode ini, abaikan email ini.',
          });
          const delivery = await sendEmailWithResult({
            to: email,
            subject: isPasswordReset ? 'Kode reset kata sandi Hafta Fisioterapi' : 'Kode verifikasi email Hafta Fisioterapi',
            template: isPasswordReset
              ? { name: 'resetPassword', params: { USER_NAME: user?.name || 'Pengguna Hafta', OTP_CODE: otp, EXPIRES_IN: '5 menit' } }
              : { name: 'verifyEmail', params: { USER_NAME: user?.name || 'Pengguna Hafta', OTP_CODE: otp, EXPIRES_IN: '5 menit' } },
            fallback: message,
          });

          if (user) {
            const recorded = await createAuditLog({
              action: isPasswordReset ? 'user.password-reset-requested' : 'user.verification-requested',
              targetType: 'user',
              targetId: user.id,
              meta: {
                emailSent: delivery.accepted,
                provider: delivery.provider,
                providerHttpStatus: delivery.httpStatus,
                providerMessageId: delivery.providerMessageId,
                failureCode: delivery.failureCode,
              },
              userId: user.id,
            });
            if (!recorded) console.error('[auth-email] audit pengiriman OTP tidak tersimpan.');
          }
        },
      }),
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
