export type DocumentView = {
  id: string;
  patientId: string;
  patientName: string;
  medicalRecordNumber: string | null;
  originalFilename: string | null;
  mimeType: string;
  sizeBytes: number;
  documentType: string;
  patientVisible: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  uploadedByName: string | null;
  createdAt: Date;
};

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  EXAM_RESULT: 'Hasil Pemeriksaan',
  REFERRAL: 'Surat Rujukan',
  INSURANCE: 'Asuransi',
  MEDICAL_RECORD: 'Rekam Medis',
  CONSENT: 'Persetujuan',
  OTHER: 'Lainnya',
};

export const DOCUMENT_TYPES = Object.keys(DOCUMENT_TYPE_LABELS);

export function isAllowedDocumentMime(mime: string) {
  return ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(mime);
}

const DOCUMENT_EXTENSIONS: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
};

/**
 * Verify the declared media type against both the filename suffix and a small
 * structural signature. This is an upload-type check, not malware scanning or
 * a complete parser for the document format.
 */
export function hasMatchingDocumentFileType(mime: string, filename: string, bytes: Uint8Array) {
  if (!isAllowedDocumentMime(mime) || bytes.byteLength < 4) return false;

  const basename = filename.split(/[\\/]/).pop() ?? '';
  const extension = basename.split('.').pop()?.toLowerCase() ?? '';
  if (!DOCUMENT_EXTENSIONS[mime]?.includes(extension)) return false;

  switch (mime) {
    case 'application/pdf': {
      const header = new TextDecoder().decode(bytes.subarray(0, 5));
      const tail = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.length - 1024)));
      return header === '%PDF-' && tail.includes('%%EOF');
    }
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
        bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
    case 'image/png': {
      const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      const signatureMatches = pngSignature.every((byte, index) => bytes[index] === byte);
      const tail = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.length - 16)));
      return signatureMatches && tail.includes('IEND');
    }
    case 'image/webp': {
      if (bytes.byteLength < 12) return false;
      const riff = new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF';
      const webp = new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP';
      const declaredSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) + 8;
      return riff && webp && declaredSize <= bytes.byteLength;
    }
    default:
      return false;
  }
}

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
