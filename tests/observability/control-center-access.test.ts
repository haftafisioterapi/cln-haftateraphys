import { describe, expect, it, vi } from 'vitest';
import { assertSuperadminControlCenterRole } from '@/server/queries/superadmin-dashboard';
import { ForbiddenError } from '@/lib/permissions';

vi.mock('server-only', () => ({}));

describe('System Control Center access guard', () => {
  it('allows SUPER_ADMIN', () => {
    expect(() => assertSuperadminControlCenterRole('SUPER_ADMIN')).not.toThrow();
  });

  it('denies every other role by default', () => {
    for (const role of ['ADMIN', 'THERAPIST', 'STAFF', 'USER', '', 'super_admin']) {
      expect(() => assertSuperadminControlCenterRole(role), role).toThrow(ForbiddenError);
    }
  });

  it('does not treat an unknown role as privileged', () => {
    expect(() => assertSuperadminControlCenterRole('ROOT')).toThrow(ForbiddenError);
  });
});
