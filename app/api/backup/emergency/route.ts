import { EmergencyRecoveryError, handleEmergencyRecovery } from '@/lib/backup/emergency';
import { TestRestoreTargetError } from '@/lib/backup/config';
import { ForbiddenError, UnauthenticatedError } from '@/lib/permissions/policy';
import { randomUUID } from 'node:crypto';

export const runtime = 'nodejs';

function response(payload: object, status = 200) {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const canonical = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!canonical || request.headers.get('origin') !== new URL(canonical).origin ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return response({ code: 'EMERGENCY_UNTRUSTED_REQUEST' }, 403);
  }

  try {
    const raw = await request.json().catch(() => null);
    return response(await handleEmergencyRecovery(raw, request.headers));
  } catch (error) {
    if (error instanceof EmergencyRecoveryError) return response({ code: error.code,
      ...(error.diagnosticReference ? { diagnosticReference: error.diagnosticReference } : {}) }, error.status);
    if (error instanceof TestRestoreTargetError) return response({ code: error.code }, 503);
    if (error instanceof UnauthenticatedError) return response({ code: 'EMERGENCY_LOGIN_REQUIRED' }, 401);
    if (error instanceof ForbiddenError) return response({ code: 'EMERGENCY_FORBIDDEN' }, 403);
    const diagnosticReference = randomUUID();
    const candidateCode = error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code) : '';
    const safeCode = /^[A-Z0-9_]{3,16}$/.test(candidateCode) ? candidateCode : undefined;
    const location = error instanceof Error
      ? error.stack?.match(/(?:lib\/backup\/emergency\.ts|app\/api\/backup\/emergency\/route\.ts):(\d+):(\d+)/)?.slice(1)
      : undefined;
    console.error(JSON.stringify({
      event: 'backup.emergency.route_failure',
      action: 'UNKNOWN',
      stage: 'route_dispatch',
      errorType: error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(error.name)
        ? error.name : 'UnknownError',
      ...(location ? { sourceLine: Number(location[0]), sourceColumn: Number(location[1]) } : {}),
      ...(safeCode ? { errorCode: safeCode } : {}),
      diagnosticReference,
    }));
    return response({ code: 'EMERGENCY_UNAVAILABLE', diagnosticReference }, 503);
  }
}
