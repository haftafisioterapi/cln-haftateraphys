import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'SUPER_ADMIN' as string,
  allowed: true,
  sessionId: 'session-direct-diagnostic-001',
  requireSession: vi.fn(async () => ({
    role: mocks.role,
    session: { user: { id: 'synthetic-superadmin' }, session: { id: mocks.sessionId } },
  })),
}));

vi.mock('@/lib/auth/require-session', () => ({ requireSession: mocks.requireSession }));
vi.mock('@/lib/permissions', () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  UnauthenticatedError: class UnauthenticatedError extends Error {},
  hasPermission: () => mocks.allowed,
  PERMISSIONS: { BACKUP_AUDIT_VIEW: 'backup:audit:view' },
}));

import { GET } from '@/app/api/backup/direct-database-diagnostic/route';
import { UnauthenticatedError } from '@/lib/permissions';

const originalVercelEnvironment = process.env.VERCEL_ENV;
const originalDirectUrl = process.env.DIRECT_URL;
let sessionSequence = 0;

describe('direct database diagnostic route', () => {
  beforeEach(() => {
    process.env.VERCEL_ENV = 'production';
    process.env.DIRECT_URL = 'postgresql://qa_user:qa_secret@ep-primary.ap-southeast-1.aws.neon.tech/hafta?sslmode=require';
    mocks.role = 'SUPER_ADMIN';
    mocks.allowed = true;
    sessionSequence += 1;
    mocks.sessionId = `session-direct-diagnostic-${sessionSequence}`;
    mocks.requireSession.mockClear();
  });

  afterEach(() => {
    if (originalVercelEnvironment === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = originalVercelEnvironment;
    if (originalDirectUrl === undefined) delete process.env.DIRECT_URL;
    else process.env.DIRECT_URL = originalDirectUrl;
  });

  it('is unavailable outside the Vercel Production environment', async () => {
    process.env.VERCEL_ENV = 'preview';

    const response = await GET();

    expect(response.status).toBe(404);
    expect(mocks.requireSession).not.toHaveBeenCalled();
  });

  it('rejects roles other than Super Admin and missing backup audit permission', async () => {
    mocks.role = 'ADMIN';
    const roleResponse = await GET();
    expect(roleResponse.status).toBe(403);

    mocks.role = 'SUPER_ADMIN';
    mocks.allowed = false;
    const permissionResponse = await GET();
    expect(permissionResponse.status).toBe(403);
  });

  it('returns an unauthenticated response without a redirect', async () => {
    mocks.requireSession.mockRejectedValueOnce(new UnauthenticatedError());
    const response = await GET();
    expect(response.status).toBe(401);
    expect(response.headers.get('location')).toBeNull();
  });

  it('returns only safe category metadata with no-store headers', async () => {
    const response = await GET();
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(text).toContain('"status":"CONFIG_VALID"');
    expect(text).toContain('"selectedVariable":"DIRECT_URL"');
    expect(text).not.toContain('qa_secret');
    expect(text).not.toContain('neon.tech');
    expect(text).not.toContain('hafta');
  });

  it('rate limits repeated requests for the same authenticated session in-process', async () => {
    const first = await GET();
    const second = await GET();

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
  });
});
