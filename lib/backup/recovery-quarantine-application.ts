import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { getObject, listObjectsFrom, readR2ConfigFromEnv } from '@/lib/storage/r2';
import { canonicalRecoveryDatabaseIdentity, getCurrentRecoveryTargetIdentity, getRecoveryQuarantineState,
  updateExternalRecoveryQuarantinePhase } from './recovery-quarantine';
import { evaluateApplicationReadyRpo, sameRecoveryPointBinding, validateRecoveryPointBinding } from './recovery-rpo';

const MAX_OBJECT_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_DOCUMENTS = 1000;

type DocumentRow = { id: string; storage_key: string; mime_type: string; size_bytes: number; checksum: string | null };

function withReadinessDiagnosticStep(error: unknown, step: 'document-inventory' | 'quarantine-ready-phase' | 'readiness-persistence'): never {
  if (error && typeof error === 'object') {
    Object.defineProperty(error, 'recoveryDiagnosticStep', { value: step, configurable: true });
    throw error;
  }
  const wrapped = new Error('RECOVERY_VALIDATION_FAILED');
  Object.defineProperty(wrapped, 'recoveryDiagnosticStep', { value: step });
  throw wrapped;
}

function parseJson(value: string | undefined) {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function readChecksums() {
  const result = await getDb().execute<DocumentRow>(sql`
    select id::text, storage_key, mime_type, size_bytes, checksum
    from patient_documents where status = 'ACTIVE' order by storage_key, id
  `);
  if (result.rows.length > MAX_DOCUMENTS) throw new Error('RECOVERY_VALIDATION_DOCUMENT_LIMIT');
  let totalBytes = 0;
  const expectedKeys = new Set<string>();
  const verified = [] as Array<{ id: string; key: string; bytes: number; sha256: string; contentType: string }>;
  for (const document of result.rows) {
    if (!document.storage_key || document.storage_key.startsWith('/') || document.storage_key.split('/').includes('..') ||
        !document.checksum || !/^[a-f0-9]{64}$/i.test(document.checksum) || !Number.isSafeInteger(document.size_bytes) || document.size_bytes < 0) {
      throw new Error('RECOVERY_VALIDATION_DOCUMENT_METADATA_INVALID');
    }
    const response = await getObject(document.storage_key);
    const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (contentType !== document.mime_type.toLowerCase()) throw new Error('RECOVERY_VALIDATION_DOCUMENT_MIME_MISMATCH');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('RECOVERY_VALIDATION_DOCUMENT_BODY_MISSING');
    const hash = createHash('sha256');
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        totalBytes += chunk.value.byteLength;
        if (bytes > MAX_OBJECT_BYTES || totalBytes > MAX_TOTAL_BYTES) throw new Error('RECOVERY_VALIDATION_SIZE_LIMIT');
        hash.update(chunk.value);
      }
    } finally {
      reader.releaseLock();
    }
    const sha256 = hash.digest('hex');
    if (bytes !== document.size_bytes || sha256 !== document.checksum.toLowerCase()) {
      throw new Error('RECOVERY_VALIDATION_DOCUMENT_CHECKSUM_MISMATCH');
    }
    if (expectedKeys.has(document.storage_key)) throw new Error('RECOVERY_VALIDATION_DUPLICATE_STORAGE_KEY');
    expectedKeys.add(document.storage_key);
    verified.push({ id: document.id, key: document.storage_key, bytes, sha256, contentType });
  }

  const storage = readR2ConfigFromEnv('R2_');
  if (!storage) throw new Error('RECOVERY_VALIDATION_STORAGE_UNAVAILABLE');
  const actualKeys = new Set<string>();
  let token: string | undefined;
  do {
    const page = await listObjectsFrom(storage, { continuationToken: token, maxKeys: 1000 });
    for (const object of page.objects) {
      actualKeys.add(object.key);
      if (actualKeys.size > MAX_DOCUMENTS) throw new Error('RECOVERY_VALIDATION_OBJECT_LIMIT');
    }
    token = page.isTruncated ? page.nextContinuationToken ?? undefined : undefined;
  } while (token);
  const missing = [...expectedKeys].filter((key) => !actualKeys.has(key));
  const orphan = [...actualKeys].filter((key) => !expectedKeys.has(key));
  if (missing.length || orphan.length) throw new Error('RECOVERY_VALIDATION_OBJECT_REFERENCE_MISMATCH');
  return { count: verified.length, totalBytes, documents: verified };
}

/** Server-side operator validation; returns only sanitized check summaries. */
export async function validateApplicationReadyRecovery(input: {
  operatorId: string;
  sessionId: string;
  sessionCreatedAt: Date;
  writerContainmentReference: string;
}) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{7,119}$/.test(input.writerContainmentReference)) {
    throw new Error('RECOVERY_VALIDATION_WRITER_REFERENCE_INVALID');
  }
  const quarantine = await getRecoveryQuarantineState();
  if (quarantine.status !== 'ACTIVE' || !quarantine.record || quarantine.record.phase === 'RESTORE_IN_PROGRESS') {
    throw new Error('RECOVERY_VALIDATION_QUARANTINE_UNAVAILABLE');
  }
  const target = getCurrentRecoveryTargetIdentity();
  const applicationDatabaseUrl = process.env.DATABASE_URL?.trim();
  if (!target || !applicationDatabaseUrl || canonicalRecoveryDatabaseIdentity(applicationDatabaseUrl) !== target.databaseIdentity ||
      target.databaseIdentity !== quarantine.record.databaseIdentity || target.r2Identity !== quarantine.record.r2Identity) {
    throw new Error('RECOVERY_VALIDATION_TARGET_MISMATCH');
  }
  const db = getDb();
  const markerRows = await db.execute<{ key: string; value: string }>(sql`
    select key, value from app_settings where key in ('recovery_application_restore','recovery_reconciliation_state')
  `);
  const markers = new Map(markerRows.rows.map((row) => [row.key, parseJson(row.value)]));
  const snapshot = markers.get('recovery_application_restore');
  const reconciliation = markers.get('recovery_reconciliation_state');
  if (snapshot?.intent !== 'APPLICATION_READY' || snapshot.snapshotVerified !== true ||
      snapshot.operationReference !== quarantine.record.operationReference || snapshot.restoreId !== quarantine.record.restoreId ||
      snapshot.backupReference !== quarantine.record.backupReference || snapshot.databaseIdentity !== target.databaseIdentity ||
      snapshot.r2Identity !== target.r2Identity || reconciliation?.status !== 'COMPLETED' ||
      reconciliation.operationReference !== quarantine.record.operationReference ||
      reconciliation.restoreId !== quarantine.record.restoreId ||
      (typeof snapshot.snapshotFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.snapshotFingerprint))) {
    throw new Error('RECOVERY_VALIDATION_SNAPSHOT_OR_RECONCILIATION_FAILED');
  }
  const recoveryPointBinding = snapshot.recoveryPoint;
  const quarantineRecoveryPoint = quarantine.record.recoveryPoint;
  if (!validateRecoveryPointBinding(recoveryPointBinding) || !sameRecoveryPointBinding(recoveryPointBinding, quarantineRecoveryPoint)) {
    throw new Error('RECOVERY_VALIDATION_RPO_METADATA_INVALID');
  }
  const rpo = evaluateApplicationReadyRpo({ binding: recoveryPointBinding, now: new Date() });
  if (!rpo.eligible) {
    throw new Error(rpo.code === 'RPO_EXCEEDED' ? 'RECOVERY_VALIDATION_RPO_EXCEEDED' : 'RECOVERY_VALIDATION_RPO_METADATA_INVALID');
  }
  const counts = await db.execute<{ active_jobs: number; active_restores: number; enabled_schedules: number;
    active_leases: number; reusable_grants: number; operator_ready: boolean; active_freeze: boolean }>(sql`
    select
      (select count(*)::int from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')) as active_jobs,
      (select count(*)::int from backup_restores where status in ('REQUESTED','APPROVED','RUNNING')) as active_restores,
      (select count(*)::int from backup_schedules where enabled or next_run_at is not null) as enabled_schedules,
      (select count(*)::int from backup_jobs where lease_owner is not null or lease_expires_at is not null or heartbeat_at is not null) as active_leases,
      (select count(*)::int from backup_restores where jsonb_typeof(result_summary->'emergencyGrant')='object'
        and coalesce((result_summary->'emergencyGrant'->>'invalidated')::boolean,false)=false
        and nullif(result_summary->'emergencyGrant'->>'consumedAt','') is null
        and coalesce((result_summary->'emergencyGrant'->>'expiresAt')::timestamptz,'epoch'::timestamptz)>clock_timestamp()) as reusable_grants,
      exists(select 1 from sessions s join users u on u.id=s.user_id join profiles p on p.user_id=u.id
        join "twoFactor" tf on tf.user_id=u.id where s.id=${input.sessionId}::uuid and u.id=${input.operatorId}::uuid
        -- Better Auth's sessions.created_at is timestamp without time zone; it stores UTC wall time.
        -- Normalize it explicitly before comparing with the UTC timestamptz reconciliation marker.
        and s.expires_at>clock_timestamp() and (s.created_at at time zone 'UTC')>=${String(reconciliation.reconciledAt)}::timestamptz
        and u.suspended_at is null and p.account_type='SUPER_ADMIN' and u.two_factor_enabled and tf.verified
        and (tf.locked_until is null or tf.locked_until<=clock_timestamp())) as operator_ready,
      coalesce((select (value::jsonb->>'active')::boolean from app_settings where key='recovery_write_freeze_state'),false) as active_freeze
  `);
  const row = counts.rows[0];
  if (!row || row.active_jobs || row.active_restores || row.enabled_schedules || row.active_leases || row.reusable_grants ||
      !row.operator_ready || row.active_freeze || process.env.RECOVERY_WRITE_FREEZE?.trim() === 'true') {
    throw new Error('RECOVERY_VALIDATION_OPERATIONAL_STATE_FAILED');
  }
  let documents: Awaited<ReturnType<typeof readChecksums>>;
  try { documents = await readChecksums(); }
  catch (error) { withReadinessDiagnosticStep(error, 'document-inventory'); }
  if (documents.count !== Number(snapshot.documentCount) || documents.totalBytes !== Number(snapshot.documentTotalBytes)) {
    throw new Error('RECOVERY_VALIDATION_DOCUMENT_INVENTORY_MISMATCH');
  }
  const validatedAt = new Date().toISOString();
  const readiness = {
    version: 1, status: 'VERIFIED', intent: 'APPLICATION_READY', operationReference: quarantine.record.operationReference,
    restoreId: quarantine.record.restoreId, backupReference: quarantine.record.backupReference,
    databaseIdentity: target.databaseIdentity, r2Identity: target.r2Identity,
    snapshotFingerprint: snapshot.snapshotFingerprint, documentCount: documents.count, documentTotalBytes: documents.totalBytes,
    writerContainmentReference: input.writerContainmentReference,
    recoveryPoint: recoveryPointBinding,
    rpoStatus: rpo.code,
    rpoAgeHours: rpo.ageHours,
    rpoExceptionRequired: rpo.exceptionRequired,
    writerContainmentAttestedBy: input.operatorId, sessionId: input.sessionId,
    quarantineGeneration: quarantine.generation, validatedAt,
  };
  const path = process.env.RECOVERY_QUARANTINE_FILE;
  if (!path) throw new Error('RECOVERY_VALIDATION_QUARANTINE_FILE_UNAVAILABLE');
  let ready: Awaited<ReturnType<typeof updateExternalRecoveryQuarantinePhase>>;
  try {
    ready = await updateExternalRecoveryQuarantinePhase({ path, operationReference: quarantine.record.operationReference,
      restoreId: quarantine.record.restoreId, phase: 'READY' });
  } catch (error) { withReadinessDiagnosticStep(error, 'quarantine-ready-phase'); }
  readiness.quarantineGeneration = ready.generation;
  let changed: Awaited<ReturnType<typeof db.execute>>;
  try { changed = await db.execute(sql`
    with updated as (
      insert into app_settings(key,value,updated_by,updated_at)
      values ('recovery_application_readiness',${JSON.stringify(readiness)},${input.operatorId}::uuid,clock_timestamp())
      on conflict(key) do update set value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at
      where app_settings.value::jsonb->>'operationReference'=${quarantine.record.operationReference}
      returning key
    ), audited as (
      insert into audit_logs(actor_user_id,action,target_type,target_id,meta,created_at)
      select ${input.operatorId}::uuid,'recovery.application_readiness_verified','recovery',${quarantine.record.operationReference},
        jsonb_build_object('restoreId',${quarantine.record.restoreId}::text,'backupReference',${quarantine.record.backupReference}::text,
          'writerContainmentReference',${input.writerContainmentReference}::text,'databaseIdentity',${target.databaseIdentity}::text,
          'r2Identity',${target.r2Identity}::text,'documentCount',${documents.count}::integer,'documentTotalBytes',${documents.totalBytes}::bigint,
          'sessionId',${input.sessionId}::uuid,'generation',${ready.generation}::integer),clock_timestamp() from updated returning 1
    ) select count(*)::int as count from updated
  `); } catch (error) { withReadinessDiagnosticStep(error, 'readiness-persistence'); }
  if (Number(changed.rows[0]?.count) !== 1) throw new Error('RECOVERY_VALIDATION_EVIDENCE_PERSIST_FAILED');
  return { status: 'READY' as const, generation: ready.generation, documentCount: documents.count,
    documentTotalBytes: documents.totalBytes, writerContainmentReference: input.writerContainmentReference,
    rpoStatus: rpo.code, rpoAgeHours: rpo.ageHours, rpoExceptionRequired: rpo.exceptionRequired };
}
