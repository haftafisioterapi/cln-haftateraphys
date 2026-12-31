import { requireSession } from '@/lib/auth/require-session';
import { ForbiddenError, hasPermission, PERMISSIONS, UnauthenticatedError } from '@/lib/permissions';
import { getDirectDatabaseDiagnostic } from '@/lib/backup/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const rateLimitWindowMs = 60_000;
const maxTrackedSessions = 1_024;
const recentRequests = new Map<string, number>();

function response(payload: object, status = 200) {
  return Response.json(payload, {
    status,
    headers: {
      'Cache-Control': 'private, no-store, max-age=0',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function isRateLimited(sessionId: string): boolean {
  const now = Date.now();
  for (const [key, requestedAt] of recentRequests) {
    if (now - requestedAt >= rateLimitWindowMs) recentRequests.delete(key);
  }
  const previousRequestAt = recentRequests.get(sessionId);
  if (previousRequestAt !== undefined && now - previousRequestAt < rateLimitWindowMs) return true;
  if (recentRequests.size >= maxTrackedSessions) return true;
  recentRequests.set(sessionId, now);
  return false;
}

export async function GET() {
  if (process.env.VERCEL_ENV !== 'production') return response({ code: 'NOT_FOUND' }, 404);

  try {
    const { session, role } = await requireSession({ redirectToLogin: false });
    if (role !== 'SUPER_ADMIN' || !hasPermission(role, PERMISSIONS.BACKUP_AUDIT_VIEW)) {
      return response({ code: 'FORBIDDEN' }, 403);
    }
    if (isRateLimited(session.session.id)) return response({ code: 'RATE_LIMITED' }, 429);

    return response(getDirectDatabaseDiagnostic());
  } catch (error) {
    if (error instanceof UnauthenticatedError) return response({ code: 'LOGIN_REQUIRED' }, 401);
    if (error instanceof ForbiddenError) return response({ code: 'FORBIDDEN' }, 403);
    return response({ code: 'DIAGNOSTIC_UNAVAILABLE' }, 500);
  }
}
