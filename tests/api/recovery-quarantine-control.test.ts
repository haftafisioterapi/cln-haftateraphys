import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: 'SUPER_ADMIN' as string,
  session: { user: { id: '33333333-3333-4333-8333-333333333333' }, session: {
    id: '55555555-5555-4555-8555-555555555555', token: 'session-token', createdAt: new Date('2026-12-16T00:00:00Z'),
  } },
  password: vi.fn(async () => ({ status: true })),
  totp: vi.fn(async () => ({ user: { id: '33333333-3333-4333-8333-333333333333' }, token: 'session-token' })),
  getSession: vi.fn(async () => ({ session: { id: '55555555-5555-4555-8555-555555555555', token: 'session-token' } })),
  validate: vi.fn(async () => ({ status: 'READY', generation: 5, documentCount: 2, documentTotalBytes: 1200, writerContainmentReference: 'DRILL-WRITERS-001' })),
  fingerprint: vi.fn(async () => ({ stamp: 'stamp', fingerprint: 'fingerprint' })),
  release: vi.fn(async (_input: Record<string, unknown>) => ({ status: 'RELEASED', generation: 9, resumed: false })),
  allowed: true,
  rate: vi.fn(async () => ({ allowed: true })),
}));

vi.mock('@/lib/auth/require-session', () => ({ requireSession: async () => ({ session: mocks.session, role: mocks.role }) }));
vi.mock('@/lib/auth', () => ({ getAuth: () => ({ api: {
  verifyPassword: mocks.password, verifyTOTP: mocks.totp, getSession: mocks.getSession,
} }) }));
vi.mock('@/lib/permissions', () => ({
  ForbiddenError: class ForbiddenError extends Error {},
  UnauthenticatedError: class UnauthenticatedError extends Error {},
  hasPermission: () => mocks.allowed,
  PERMISSIONS: { BACKUP_RESTORE_PRODUCTION: 'backup:restore:production' },
}));
vi.mock('@/lib/security/rate-limit', () => ({ consumeRateLimit: mocks.rate }));
vi.mock('@/lib/backup/recovery-quarantine-application', () => ({ validateApplicationReadyRecovery: mocks.validate }));
vi.mock('@/lib/backup/recovery-quarantine-release-service', () => ({
  recoveryReleaseOtpFingerprint: mocks.fingerprint,
  runAuthorizedRecoveryQuarantineRelease: mocks.release,
}));

import { POST as validatePost } from '@/app/api/backup/recovery-quarantine/validate/route';
import { POST as releasePost } from '@/app/api/backup/recovery-quarantine/release/route';

const origin = 'https://sandbox.hafta.test';
const releaseBody = {
  operationReference: 'OFFLINE-DRILL-20261216', restoreId: '11111111-1111-4111-8111-111111111111',
  backupReference: 'BKP-20261216-ABC234',
  databaseIdentity: 'ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test',
  r2Identity: '0123456789abcdef0123456789abcdef/hafta-recovery-test',
  writerContainmentReference: 'DRILL-WRITERS-001',
  writerContainmentConfirmed: true,
  applicationChecksConfirmed: true,
  reason: 'Synthetic candidate validation completed and operator approved release.',
  password: 'synthetic-password', code: '123456',
};

function post(url: string, body: unknown, requestOrigin = origin) {
  return new Request(url, { method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

describe('recovery quarantine operator control routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.role = 'SUPER_ADMIN';
    mocks.allowed = true;
    mocks.password.mockResolvedValue({ status: true });
    mocks.totp.mockResolvedValue({ user: { id: mocks.session.user.id }, token: 'session-token' });
    mocks.getSession.mockResolvedValue({ session: { id: mocks.session.session.id, token: 'session-token' } });
    mocks.rate.mockResolvedValue({ allowed: true });
    process.env.BETTER_AUTH_URL = origin;
  });

  it('rejects cross-origin operator validation before reading or writing evidence', async () => {
    const response = await validatePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/validate', {
      writerContainmentConfirmed: true, writerContainmentReference: 'DRILL-WRITERS-001',
    }, 'https://attacker.test'));
    expect(response.status).toBe(403);
    expect(mocks.validate).not.toHaveBeenCalled();
  });

  it('requires an explicit writer containment attestation and a privileged operator', async () => {
    mocks.role = 'ADMIN';
    const denied = await validatePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/validate', {
      writerContainmentConfirmed: true, writerContainmentReference: 'DRILL-WRITERS-001',
    }));
    expect(denied.status).toBe(403);
    mocks.role = 'SUPER_ADMIN';
    const invalid = await validatePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/validate', {
      writerContainmentConfirmed: false, writerContainmentReference: 'DRILL-WRITERS-001',
    }));
    expect(invalid.status).toBe(400);
    expect(mocks.validate).not.toHaveBeenCalled();
  });

  it('returns only sanitized server-verified application readiness', async () => {
    const response = await validatePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/validate', {
      writerContainmentConfirmed: true, writerContainmentReference: 'DRILL-WRITERS-001',
    }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ status: 'READY', documentCount: 2 });
    expect(mocks.validate).toHaveBeenCalledWith(expect.objectContaining({
      operatorId: mocks.session.user.id, sessionId: mocks.session.session.id,
      writerContainmentReference: 'DRILL-WRITERS-001',
    }));
  });

  it('requires password and TOTP proof and does not pass either credential to the release engine', async () => {
    mocks.password.mockResolvedValueOnce({ status: false });
    const denied = await releasePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/release', releaseBody));
    expect(denied.status).toBe(403);
    expect(mocks.release).not.toHaveBeenCalled();
    const response = await releasePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/release', releaseBody));
    expect(response.status).toBe(200);
    expect(mocks.release).toHaveBeenCalledWith(expect.objectContaining({
      operationReference: releaseBody.operationReference, operatorId: mocks.session.user.id,
      sessionId: mocks.session.session.id, credentialStamp: 'stamp', otpFingerprint: 'fingerprint',
      writerContainmentConfirmed: true, applicationChecksConfirmed: true,
    }));
    const forwarded = mocks.release.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(forwarded).not.toHaveProperty('password');
    expect(forwarded).not.toHaveProperty('code');
  });

  it('rejects when Better Auth does not bind the fresh TOTP to the current session', async () => {
    mocks.getSession.mockResolvedValueOnce({ session: { id: '66666666-6666-4666-8666-666666666666', token: 'other' } });
    const response = await releasePost(post('https://sandbox.hafta.test/api/backup/recovery-quarantine/release', releaseBody));
    expect(response.status).toBe(403);
    expect(mocks.release).not.toHaveBeenCalled();
  });
});
