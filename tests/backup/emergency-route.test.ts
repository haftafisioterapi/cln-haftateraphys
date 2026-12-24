import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ handle: vi.fn() }));

vi.mock('@/lib/backup/emergency', () => ({
  EmergencyRecoveryError: class EmergencyRecoveryError extends Error {
    constructor(readonly code: string, readonly status = 409) { super(code); }
  },
  handleEmergencyRecovery: mocks.handle,
}));

vi.mock('@/lib/backup/config', () => ({
  TestRestoreTargetError: class TestRestoreTargetError extends Error {
    constructor(readonly code: string) { super(code); }
  },
}));

import { TestRestoreTargetError } from '@/lib/backup/config';
import { POST } from '@/app/api/backup/emergency/route';

describe('emergency recovery API error mapping', () => {
  it('returns specific isolated-target preflight errors instead of EMERGENCY_UNAVAILABLE', async () => {
    vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3001');
    mocks.handle.mockRejectedValueOnce(new TestRestoreTargetError('RESTORE_STORAGE_UNREACHABLE'));
    const response = await POST(new Request('http://localhost:3001/api/backup/emergency', {
      method: 'POST', headers: { origin: 'http://localhost:3001', 'content-type': 'application/json' }, body: '{}',
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'RESTORE_STORAGE_UNREACHABLE' });
    vi.unstubAllEnvs();
  });
});
