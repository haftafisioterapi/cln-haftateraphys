import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError, UnauthenticatedError } from '@/lib/permissions';

const mocks = vi.hoisted(() => ({ getDocument: vi.fn(), getObject: vi.fn(), audit: vi.fn() }));
vi.mock('@/server/queries/documents', () => ({ getDocumentForDownload: mocks.getDocument }));
vi.mock('@/lib/storage/r2', () => ({ getObject: mocks.getObject }));
vi.mock('@/lib/audit', () => ({ createAuditLog: mocks.audit }));

import { GET } from '@/app/api/documents/[documentId]/route';

describe('normal document download route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getDocument.mockResolvedValue({
      id: 'document-fixture', patientId: 'patient-fixture',
      storageKey: 'patients/patient-fixture/document-fixture.pdf',
      originalFilename: 'synthetic-test.pdf', mimeType: 'application/pdf', sizeBytes: 7,
    });
    mocks.getObject.mockResolvedValue({ body: new Blob(['fixture']).stream() });
    mocks.audit.mockResolvedValue(undefined);
  });

  it('resolves the exact database storage key and serves PDF bytes with safe download headers', async () => {
    const response = await GET(new Request('http://localhost/api/documents/document-fixture'), {
      params: Promise.resolve({ documentId: 'document-fixture' }),
    });
    expect(mocks.getObject).toHaveBeenCalledWith('patients/patient-fixture/document-fixture.pdf');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe('fixture');
  });

  it.each([new UnauthenticatedError(), new ForbiddenError()])('does not access storage when document authorization fails', async (error) => {
    mocks.getDocument.mockRejectedValueOnce(error);
    const response = await GET(new Request('http://localhost/api/documents/document-fixture'), {
      params: Promise.resolve({ documentId: 'document-fixture' }),
    });
    expect(response.status).toBe(error instanceof UnauthenticatedError ? 401 : 403);
    expect(mocks.getObject).not.toHaveBeenCalled();
  });
});
