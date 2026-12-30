import { ForbiddenError, UnauthenticatedError } from '@/lib/permissions/policy';
import { RecoveryFreezeError, transitionRecoveryFreeze } from '@/lib/backup/recovery-freeze';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function response(payload: object, status = 200) {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const canonical = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!canonical || request.headers.get('origin') !== new URL(canonical).origin ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return response({ code: 'RECOVERY_FREEZE_UNTRUSTED_REQUEST' }, 403);
  }
  try {
    const raw = await request.json().catch(() => null);
    return response(await transitionRecoveryFreeze(raw, request.headers));
  } catch (error) {
    if (error instanceof RecoveryFreezeError) return response({ code: error.code }, error.status);
    if (error instanceof UnauthenticatedError) return response({ code: 'RECOVERY_FREEZE_LOGIN_REQUIRED' }, 401);
    if (error instanceof ForbiddenError) return response({ code: 'RECOVERY_FREEZE_FORBIDDEN' }, 403);
    return response({ code: 'RECOVERY_FREEZE_UNAVAILABLE' }, 503);
  }
}
