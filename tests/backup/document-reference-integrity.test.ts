import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('@neondatabase/serverless', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@neondatabase/serverless')>()),
  neon: () => query,
}));

import { inspectRestoredDocumentReferences, resolveRestoredDocumentMimeType } from '@/lib/backup/restore';

beforeEach(() => query.mockReset());

describe('restored document database references', () => {
  it('counts missing storage-key references without returning patient data', async () => {
    query.mockResolvedValueOnce([
      { storage_key: 'synthetic/a.pdf' },
      { storage_key: 'synthetic/missing.png' },
    ]);

    await expect(inspectRestoredDocumentReferences('postgres://sandbox.invalid/db',
      new Set(['synthetic/a.pdf']), () => undefined)).resolves.toEqual({ checkedCount: 2, missingCount: 1 });
  });

  it('resolves legacy MIME from the restored database snapshot only', async () => {
    query.mockResolvedValueOnce([{ mime_type: 'image/png' }]);

    await expect(resolveRestoredDocumentMimeType('postgres://sandbox.invalid/db',
      'synthetic/legacy.png', () => undefined)).resolves.toBe('image/png');
    expect(query).toHaveBeenCalledTimes(1);
  });
});
