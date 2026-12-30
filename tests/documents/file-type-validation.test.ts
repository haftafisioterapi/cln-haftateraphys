import { describe, expect, it } from 'vitest';
import { hasMatchingDocumentFileType } from '@/lib/documents';

const validPdf = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');

describe('document upload file type validation', () => {
  it('requires matching allowlisted extension and basic format signature', () => {
    expect(hasMatchingDocumentFileType('application/pdf', 'result.pdf', validPdf)).toBe(true);
    expect(hasMatchingDocumentFileType('application/pdf', 'result.txt', validPdf)).toBe(false);
    expect(hasMatchingDocumentFileType('application/pdf', 'result.pdf', new TextEncoder().encode('not a pdf'))).toBe(false);
    expect(hasMatchingDocumentFileType('image/png', 'result.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(hasMatchingDocumentFileType('image/jpeg', 'result.jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(true);
    expect(hasMatchingDocumentFileType('image/webp', 'short.webp', new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe(false);
    expect(hasMatchingDocumentFileType('image/webp', 'result.webp', new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]))).toBe(true);
  });
});
