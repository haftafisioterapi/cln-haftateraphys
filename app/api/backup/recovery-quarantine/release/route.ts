import { z } from 'zod';
import { getAuth } from '@/lib/auth';
import { requireSession } from '@/lib/auth/require-session';
import { ForbiddenError, UnauthenticatedError } from '@/lib/permissions';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { consumeRateLimit } from '@/lib/security/rate-limit';
import { recoveryReleaseOtpFingerprint, runAuthorizedRecoveryQuarantineRelease } from '@/lib/backup/recovery-quarantine-release-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  operationReference: z.string().regex(/^[A-Za-z0-9-]{8,80}$/),
  restoreId: z.uuid(),
  backupReference: z.string().regex(/^BKP-\d{8}-[A-Z0-9]{6}$/),
  databaseIdentity: z.string().max(200),
  r2Identity: z.string().max(120),
  writerContainmentReference: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{7,119}$/),
  writerContainmentConfirmed: z.literal(true),
  applicationChecksConfirmed: z.literal(true),
  acceptEmergencyRpoException: z.boolean().default(false),
  reason: z.string().trim().min(20).max(1000),
  password: z.string().min(1).max(1024),
  code: z.string().regex(/^\d{6}$/),
}).strict();

function response(payload: object, status = 200) {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const canonical = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!canonical || request.headers.get('origin') !== new URL(canonical).origin ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return response({ code: 'RECOVERY_RELEASE_UNTRUSTED_REQUEST' }, 403);
  }
  try {
    const raw = await request.text();
    if (raw.length > 8192) return response({ code: 'RECOVERY_RELEASE_INVALID_INPUT' }, 400);
    const parsed = bodySchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return response({ code: 'RECOVERY_RELEASE_INVALID_INPUT' }, 400);
    const { session, role } = await requireSession();
    if (role !== 'SUPER_ADMIN' || !hasPermission(role, PERMISSIONS.BACKUP_RESTORE_PRODUCTION)) {
      return response({ code: 'RECOVERY_RELEASE_FORBIDDEN' }, 403);
    }
    const rate = await consumeRateLimit(`user:${session.user.id}:recovery-quarantine-release`, { limit: 2, windowMs: 5 * 60_000 });
    if (!rate.allowed) return response({ code: 'RECOVERY_RELEASE_RATE_LIMITED' }, 429);
    const { password: passwordInput, code, ...releaseInput } = parsed.data;
    const auth = getAuth();
    const password = await auth.api.verifyPassword({ headers: request.headers, body: { password: passwordInput } });
    if (!password.status) return response({ code: 'RECOVERY_RELEASE_STEP_UP_FAILED' }, 403);
    const totp = await auth.api.verifyTOTP({ headers: request.headers, body: { code, trustDevice: false } });
    const current = await auth.api.getSession({ headers: request.headers });
    if (totp.user.id !== session.user.id || current?.session.id !== session.session.id ||
        current.session.token !== totp.token) return response({ code: 'RECOVERY_RELEASE_STEP_UP_FAILED' }, 403);
    const { stamp, fingerprint } = await recoveryReleaseOtpFingerprint(session.user.id, code);
    const result = await runAuthorizedRecoveryQuarantineRelease({
      ...releaseInput,
      operatorId: session.user.id,
      sessionId: session.session.id,
      credentialStamp: stamp,
      otpFingerprint: fingerprint,
    });
    return response(result);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return response({ code: 'RECOVERY_RELEASE_LOGIN_REQUIRED' }, 401);
    if (error instanceof ForbiddenError) return response({ code: 'RECOVERY_RELEASE_FORBIDDEN' }, 403);
    return response({ code: error instanceof Error && error.message.startsWith('RECOVERY_RELEASE_')
      ? error.message : 'RECOVERY_RELEASE_FAILED' }, 409);
  }
}
