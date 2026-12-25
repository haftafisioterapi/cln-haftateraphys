import { beforeEach, describe, expect, it, vi } from 'vitest';

const { values, insert } = vi.hoisted(() => ({
  values: vi.fn(),
  insert: vi.fn(),
}));

vi.mock('@/db', () => ({ getDb: () => ({ insert }) }));
vi.mock('@/db/schema', () => ({ auditLogs: {} }));
vi.mock('@/lib/ip', () => ({ getIpAddress: vi.fn().mockResolvedValue(null) }));

import { createAuditLog } from '@/lib/audit';

beforeEach(() => {
  vi.clearAllMocks();
  insert.mockReturnValue({ values });
  values.mockResolvedValue(undefined);
});

describe('createAuditLog persistence result', () => {
  it('returns true after a successful insert', async () => {
    await expect(createAuditLog({ action: 'user.password-reset-requested' })).resolves.toBe(true);
  });

  it('returns false when persistence fails without propagating the exception', async () => {
    values.mockRejectedValue(new Error('synthetic database failure'));

    await expect(createAuditLog({ action: 'user.password-reset-requested' })).resolves.toBe(false);
  });
});
