import { afterEach, describe, expect, it, vi } from 'vitest';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { emailOTP } from 'better-auth/plugins';
import { BREVO_TRANSACTIONAL_TEMPLATE_IDS, sendEmail } from '@/lib/email/send-email';

vi.mock('@/lib/audit', () => ({ createAuditLog: vi.fn(async () => true) }));

type Delivery = { email: string; otp: string; type: 'sign-in' | 'email-verification' | 'forget-password' | 'change-email' };

function createAuthHarness(options: { expiresIn?: number; rateLimitMax?: number } = {}) {
  const deliveries: Delivery[] = [];
  let nextOtp = 120000;
  const auth = betterAuth({
    baseURL: 'http://localhost:3000',
    secret: 'email-otp-test-secret-with-more-than-thirty-two-bytes',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    rateLimit: { enabled: true, window: 60, max: 20, storage: 'memory' },
    emailAndPassword: { enabled: true, requireEmailVerification: false },
    emailVerification: { sendOnSignUp: false, autoSignInAfterVerification: false },
    plugins: [emailOTP({
      otpLength: 6,
      expiresIn: options.expiresIn ?? 300,
      allowedAttempts: 3,
      storeOTP: 'hashed',
      resendStrategy: 'rotate',
      rateLimit: { window: 60, max: options.rateLimitMax ?? 20 },
      overrideDefaultEmailVerification: true,
      generateOTP: () => String(nextOtp++).padStart(6, '0'),
      sendVerificationOTP: async ({ email, otp, type }) => {
        deliveries.push({ email, otp, type });
        if (type === 'forget-password') {
          await sendEmail({
            to: email,
            subject: 'Kode reset kata sandi Hafta Fisioterapi',
            template: { name: 'resetPassword', params: { USER_NAME: 'Pengguna Hafta', OTP_CODE: otp, EXPIRES_IN: '5 menit' } },
            fallback: { html: `<p>${otp}</p>`, text: otp },
          });
          return;
        }
        if (type === 'email-verification') {
          await sendEmail({
            to: email,
            subject: 'Kode verifikasi email Hafta Fisioterapi',
            template: { name: 'verifyEmail', params: { USER_NAME: 'Pengguna Hafta', OTP_CODE: otp, EXPIRES_IN: '5 menit' } },
            fallback: { html: `<p>${otp}</p>`, text: otp },
          });
        }
      },
    })],
  });
  return { auth, deliveries };
}

type TestAuth = ReturnType<typeof createAuthHarness>['auth'];

async function createUser(auth: TestAuth, email = 'patient@example.test') {
  await auth.api.signUpEmail({ body: { name: 'Pengguna Uji', email, password: 'Synthetic-password-123' } });
  return email;
}

function mockBrevo() {
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-brevo-key');
  vi.stubEnv('EMAIL_FROM', 'Hafta Fisioterapi <noreply@example.test>');
  const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(null, { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Better Auth Email OTP with Brevo template dispatch', () => {
  it('resets a password with a valid single-use OTP and sends no authentication URL', async () => {
    const fetchMock = mockBrevo();
    const { auth, deliveries } = createAuthHarness();
    const email = await createUser(auth);

    await expect(auth.api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } })).rejects.toThrow("Reset password isn't enabled");
    expect(deliveries).toHaveLength(0);
    await auth.api.requestPasswordResetEmailOTP({ body: { email } });
    const otp = deliveries.at(-1)?.otp;
    expect(otp).toBeDefined();
    expect(await auth.api.resetPasswordEmailOTP({ body: { email, otp: otp!, password: 'New-synthetic-Password-456' } })).toMatchObject({ success: true });
    await expect(auth.api.resetPasswordEmailOTP({ body: { email, otp: otp!, password: 'Another-synthetic-Password-789' } })).rejects.toThrow();

    const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(payload.templateId).toBe(BREVO_TRANSACTIONAL_TEMPLATE_IDS.resetPassword);
    expect(payload.params.OTP_CODE).toBe(otp);
    expect(JSON.stringify(payload)).not.toMatch(/https?:\/\/|token|RESET_URL/i);
  });

  it('verifies email only after a user submits the OTP', async () => {
    const fetchMock = mockBrevo();
    const { auth, deliveries } = createAuthHarness();
    const email = await createUser(auth);

    await auth.api.sendVerificationOTP({ body: { email, type: 'email-verification' } });
    const otp = deliveries.at(-1)?.otp;
    expect(otp).toBeDefined();
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: '999999' } })).rejects.toThrow();
    expect(await auth.api.verifyEmailOTP({ body: { email, otp: otp! } })).toMatchObject({ status: true });
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: otp! } })).rejects.toThrow();

    const payload = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(payload.templateId).toBe(BREVO_TRANSACTIONAL_TEMPLATE_IDS.verifyEmail);
    expect(payload.params.OTP_CODE).toBe(otp);
    expect(JSON.stringify(payload)).not.toMatch(/https?:\/\/|token|VERIFICATION_URL/i);
  });

  it('expires codes and locks an OTP after too many incorrect attempts', async () => {
    const { auth, deliveries } = createAuthHarness({ expiresIn: 1 });
    const email = await createUser(auth);
    await auth.api.sendVerificationOTP({ body: { email, type: 'email-verification' } });
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: deliveries.at(-1)!.otp } })).rejects.toThrow(/expired/i);

    await auth.api.sendVerificationOTP({ body: { email, type: 'email-verification' } });
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: '999999' } })).rejects.toThrow();
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: '999999' } })).rejects.toThrow();
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: '999999' } })).rejects.toThrow();
    await expect(auth.api.verifyEmailOTP({ body: { email, otp: deliveries.at(-1)!.otp } })).rejects.toThrow(/attempt/i);
  });

  it('rotates the code on resend and invalidates the previous one', async () => {
    const { auth, deliveries } = createAuthHarness();
    const email = await createUser(auth);
    await auth.api.requestPasswordResetEmailOTP({ body: { email } });
    const firstOtp = deliveries.at(-1)!.otp;
    await auth.api.requestPasswordResetEmailOTP({ body: { email } });
    const secondOtp = deliveries.at(-1)!.otp;

    expect(secondOtp).not.toBe(firstOtp);
    await expect(auth.api.resetPasswordEmailOTP({ body: { email, otp: firstOtp, password: 'New-synthetic-Password-456' } })).rejects.toThrow();
    expect(await auth.api.resetPasswordEmailOTP({ body: { email, otp: secondOtp, password: 'New-synthetic-Password-456' } })).toMatchObject({ success: true });
  });

  it('returns an enumeration-safe success for an unknown password-reset email without sending mail', async () => {
    const { auth, deliveries } = createAuthHarness();
    expect(await auth.api.requestPasswordResetEmailOTP({ body: { email: 'unknown@example.test' } })).toMatchObject({ success: true });
    expect(deliveries).toHaveLength(0);
  });

  it('rate-limits password reset code requests', async () => {
    mockBrevo();
    const { auth } = createAuthHarness({ rateLimitMax: 2 });
    const email = await createUser(auth);
    const request = () => auth.handler(new Request('http://localhost:3000/api/auth/email-otp/request-password-reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ email }),
    }));
    expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(429);
  });
});
