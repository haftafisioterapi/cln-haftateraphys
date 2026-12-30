import { z } from 'zod';
import { requireSession } from '@/lib/auth/require-session';
import { ForbiddenError, UnauthenticatedError } from '@/lib/permissions';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { consumeRateLimit } from '@/lib/security/rate-limit';
import { validateApplicationReadyRecovery } from '@/lib/backup/recovery-quarantine-application';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  writerContainmentConfirmed: z.literal(true),
  writerContainmentReference: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{7,119}$/),
}).strict();

function response(payload: object, status = 200) {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const canonical = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!canonical || request.headers.get('origin') !== new URL(canonical).origin ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return response({ code: 'RECOVERY_VALIDATION_UNTRUSTED_REQUEST' }, 403);
  }
  try {
    const limitedBody = await request.text();
    if (limitedBody.length > 4096) return response({ code: 'RECOVERY_VALIDATION_INVALID_INPUT' }, 400);
    const parsed = bodySchema.safeParse(JSON.parse(limitedBody));
    if (!parsed.success) return response({ code: 'RECOVERY_VALIDATION_INVALID_INPUT' }, 400);
    const { session, role } = await requireSession();
    if (role !== 'SUPER_ADMIN' || !hasPermission(role, PERMISSIONS.BACKUP_RESTORE_PRODUCTION)) {
      return response({ code: 'RECOVERY_VALIDATION_FORBIDDEN' }, 403);
    }
    const limited = await consumeRateLimit(`user:${session.user.id}:recovery-quarantine-validation`, { limit: 3, windowMs: 60_000 });
    if (!limited.allowed) return response({ code: 'RECOVERY_VALIDATION_RATE_LIMITED' }, 429);
    const result = await validateApplicationReadyRecovery({
      operatorId: session.user.id,
      sessionId: session.session.id,
      sessionCreatedAt: session.session.createdAt,
      writerContainmentReference: parsed.data.writerContainmentReference,
    });
    return response(result);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return response({ code: 'RECOVERY_VALIDATION_LOGIN_REQUIRED' }, 401);
    if (error instanceof ForbiddenError) return response({ code: 'RECOVERY_VALIDATION_FORBIDDEN' }, 403);
    const diagnosticCode = error instanceof Error && /^RECOVERY_VALIDATION_[A-Z0-9_]+$/.test(error.message)
      ? error.message : 'RECOVERY_VALIDATION_FAILED';
    const errorRecord = error && typeof error === 'object' ? error as Record<string, unknown> : {};
    const causeRecord = errorRecord.cause && typeof errorRecord.cause === 'object' ? errorRecord.cause as Record<string, unknown> : {};
    const databaseCodeValue = typeof errorRecord.code === 'string' ? errorRecord.code : causeRecord.code;
    const databaseCode = typeof databaseCodeValue === 'string' && /^[0-9A-Z]{5}$/.test(databaseCodeValue) ? databaseCodeValue : undefined;
    const constraintValue = typeof errorRecord.constraint === 'string' ? errorRecord.constraint : causeRecord.constraint;
    const databaseConstraint = typeof constraintValue === 'string' && /^[a-z0-9_]{1,80}$/i.test(constraintValue) ? constraintValue : undefined;
    const errorType = error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(error.name) ? error.name : 'UnknownError';
    const readinessStep = error && typeof error === 'object' && 'recoveryDiagnosticStep' in error &&
      typeof error.recoveryDiagnosticStep === 'string' && ['document-inventory','quarantine-ready-phase','readiness-persistence'].includes(error.recoveryDiagnosticStep)
      ? error.recoveryDiagnosticStep : 'guard-or-unclassified';
    console.error(JSON.stringify({ event: 'recovery.application_readiness.failed', diagnosticCode, errorType, readinessStep,
      ...(databaseCode ? { databaseCode } : {}), ...(databaseConstraint ? { databaseConstraint } : {}) }));
    return response({ code: diagnosticCode }, 409);
  }
}
