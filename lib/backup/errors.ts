import { readBackupR2Config, readDocumentR2Config, TestRestoreTargetError } from './config';

/** Remove credentials/endpoints/reset tokens before persisting or displaying. */
export function sanitizeBackupError(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  if (/failed query:|\bparams:\s/i.test(message)) return 'Operasi database backup gagal.';
  const secrets = new Set<string>();

  try {
    const backup = readBackupR2Config();
    if (backup) {
      secrets.add(backup.accessKeyId);
      secrets.add(backup.secretAccessKey);
      secrets.add(backup.endpoint);
    }
  } catch {
    // ignore invalid config during sanitization
  }
  try {
    const documents = readDocumentR2Config();
    if (documents) {
      secrets.add(documents.accessKeyId);
      secrets.add(documents.secretAccessKey);
      secrets.add(documents.endpoint);
    }
  } catch {
    // ignore
  }
  const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY?.trim();
  if (encryptionKey) secrets.add(encryptionKey);
  for (const key of ['BACKUP_WORKER_AUTH_SECRET', 'CRON_SECRET', 'BACKUP_TEST_R2_ACCESS_KEY_ID',
    'BACKUP_TEST_R2_SECRET_ACCESS_KEY', 'BACKUP_TEST_R2_ENDPOINT', 'BACKUP_TEST_DATABASE_URL']) {
    const value = process.env[key]?.trim();
    if (value) secrets.add(value);
  }

  for (const secret of secrets) {
    if (secret && secret.length >= 6) message = message.split(secret).join('[redacted]');
  }

  // postgres://user:password@host/db -> postgres://user:[redacted]@host/db
  message = message.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s/]+(@)/gi, '$1[redacted]$2');
  // Signed URL query strings can be replayed while valid.
  message = message.replace(
    /([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|token|signature)=)[^&\s]+/gi,
    '$1[redacted]',
  );
  // Very long opaque tokens/hashes are unlikely to be useful diagnostics.
  message = message.replace(/\b[A-Fa-f0-9]{64,}\b/g, '[redacted-hash]');

  return message.slice(0, 500);
}

export type BackupErrorCode =
  | TestRestoreTargetError['code']
  | 'CONFIG_MISSING'
  | 'PG_DUMP_UNAVAILABLE'
  | 'PG_DUMP_FAILED'
  | 'PG_RESTORE_UNAVAILABLE'
  | 'PG_RESTORE_VALIDATION_FAILED'
  | 'STORAGE_UNAVAILABLE'
  | 'STORAGE_UPLOAD_FAILED'
  | 'STORAGE_DOWNLOAD_FAILED'
  | 'ENCRYPTION_FAILED'
  | 'DECRYPTION_FAILED'
  | 'INTEGRITY_MISMATCH'
  | 'MANIFEST_INVALID'
  | 'CANCELLED'
  | 'STALE_JOB'
  | 'RETRY_EXHAUSTED'
  | 'UNKNOWN';

export function classifyBackupError(error: unknown): BackupErrorCode {
  if (error instanceof TestRestoreTargetError) return error.code;
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (message.includes('configuration') || message.includes('belum dikonfigurasi')) {
    return 'CONFIG_MISSING';
  }
  if (message.includes('pg_dump')) {
    return message.includes('tidak tersedia') || message.includes('enoent') ? 'PG_DUMP_UNAVAILABLE' : 'PG_DUMP_FAILED';
  }
  if (message.includes('pg_restore')) {
    return message.includes('tidak tersedia') || message.includes('enoent')
      ? 'PG_RESTORE_UNAVAILABLE'
      : 'PG_RESTORE_VALIDATION_FAILED';
  }
  if (message.includes('gagal mengunggah') || message.includes('upload')) {
    return 'STORAGE_UPLOAD_FAILED';
  }
  if (message.includes('objek tidak dapat diambil') || message.includes('download')) {
    return 'STORAGE_DOWNLOAD_FAILED';
  }
  if (message.includes('signature') || message.includes('manifest')) return 'MANIFEST_INVALID';
  if (message.includes('checksum') || message.includes('integritas')) return 'INTEGRITY_MISMATCH';
  if (message.includes('dekripsi') || message.includes('auth')) return 'DECRYPTION_FAILED';
  return 'UNKNOWN';
}
