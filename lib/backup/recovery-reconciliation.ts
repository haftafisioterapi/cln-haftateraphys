import { parsePostgresConnection, executeIsolatedPostgresScript } from './postgres';
import { readRecoveryQuarantineFile, updateExternalRecoveryQuarantinePhase } from './recovery-quarantine';
import type { OfflineRecoveryPolicy } from './offline-policy';
import { assertOfflineDatabaseTarget, resolveOfflineR2Target } from './offline-policy';
import { RESTORED_SNAPSHOT_JOB_TRANSITIONS, RESTORED_SNAPSHOT_RESTORE_TRANSITIONS } from './state';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BACKUP = /^BKP-\d{8}-[A-Z0-9]{6}$/;
const OPERATION = /^[A-Za-z0-9-]{8,80}$/;
const jobStatusCase = Object.entries(RESTORED_SNAPSHOT_JOB_TRANSITIONS)
  .map(([from, to]) => `WHEN '${from}' THEN '${to}'::backup_status`).join(' ');
const restoreStatusCase = Object.entries(RESTORED_SNAPSHOT_RESTORE_TRANSITIONS)
  .map(([from, to]) => `WHEN '${from}' THEN '${to}'::backup_restore_status`).join(' ');

const DRY_RUN_SQL = String.raw`
SET LOCAL default_transaction_read_only = on;
SELECT json_build_object(
  'currentDatabase', current_database(),
  'snapshotMarker', coalesce((select jsonb_build_object(
    'snapshotVerified',value::jsonb->>'snapshotVerified','intent',value::jsonb->>'intent',
    'operationReference',value::jsonb->>'operationReference','restoreId',value::jsonb->>'restoreId',
    'backupReference',value::jsonb->>'backupReference','databaseIdentity',value::jsonb->>'databaseIdentity',
    'r2Identity',value::jsonb->>'r2Identity','snapshotFingerprint',value::jsonb->>'snapshotFingerprint',
    'documentInventoryFingerprint',value::jsonb->>'documentInventoryFingerprint',
    'documentCount',value::jsonb->>'documentCount','documentTotalBytes',value::jsonb->>'documentTotalBytes',
    'recoveryPoint',value::jsonb->'recoveryPoint',
    'verifiedAt',value::jsonb->>'verifiedAt') from app_settings where key='recovery_application_restore'), '{}'::jsonb),
  'activeBackupJobs', (select count(*) from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')),
  'activeRestoreJobs', (select count(*) from backup_restores where status in ('REQUESTED','APPROVED','RUNNING')),
  'enabledSchedules', (select count(*) from backup_schedules where enabled),
  'unexpiredSessions', (select count(*) from sessions where expires_at > now()),
  'pendingVerifications', (select count(*) from verifications where expires_at > now()),
  'activeSuperAdmins', (select count(*) from profiles p join users u on u.id=p.user_id where p.account_type='SUPER_ADMIN' and u.suspended_at is null)
)::text;
`;

const APPLY_SQL = String.raw`
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '15s';
SELECT pg_advisory_xact_lock(119049324, 4);
SELECT pg_advisory_xact_lock(119049324, 36);
SELECT set_config('ha.reconcile.operator', :'operator_id', true);
SELECT set_config('ha.reconcile.restore', :'restore_id', true);
SELECT set_config('ha.reconcile.backup', :'backup_reference', true);
SELECT set_config('ha.reconcile.operation', :'operation_reference', true);
SELECT set_config('ha.reconcile.database', :'database_identity', true);
SELECT set_config('ha.reconcile.r2', :'r2_identity', true);
SELECT set_config('ha.reconcile.activated', :'activated_at', true);
SELECT set_config('ha.reconcile.quarantine_generation', :'quarantine_generation', true);
DO $reconcile$
DECLARE
  marker jsonb;
  prior_freeze jsonb;
  prior_quarantine jsonb;
  next_generation integer;
  now_utc timestamptz := clock_timestamp();
  changed_jobs integer := 0;
  changed_restores integer := 0;
  changed_schedules integer := 0;
  invalidated_sessions integer := 0;
  expired_verifications integer := 0;
  schedule_before jsonb := '[]'::jsonb;
  op_id uuid := current_setting('ha.reconcile.operator')::uuid;
  restore_ref text := current_setting('ha.reconcile.restore');
  backup_ref text := current_setting('ha.reconcile.backup');
  operation_ref text := current_setting('ha.reconcile.operation');
  database_ref text := current_setting('ha.reconcile.database');
  r2_ref text := current_setting('ha.reconcile.r2');
  quarantine_activated timestamptz := current_setting('ha.reconcile.activated')::timestamptz;
  external_generation integer := current_setting('ha.reconcile.quarantine_generation')::integer;
BEGIN
  SELECT value::jsonb INTO marker FROM app_settings WHERE key='recovery_application_restore' FOR UPDATE;
  IF marker IS NULL OR marker->>'snapshotVerified' <> 'true' OR marker->>'intent' <> 'APPLICATION_READY' OR
     NOT coalesce(marker->>'snapshotFingerprint' ~ '^[a-f0-9]{64}$',false) OR
     NOT coalesce(marker->>'documentInventoryFingerprint' ~ '^[a-f0-9]{64}$',false) OR
     coalesce((marker->>'documentCount')::integer,-1) < 0 OR
     coalesce((marker->>'documentTotalBytes')::bigint,-1) < 0 OR marker->>'verifiedAt' IS NULL OR
     jsonb_typeof(marker->'recoveryPoint') <> 'object' OR
     marker->'recoveryPoint'->>'capturedAt' IS NULL OR
     marker->'recoveryPoint'->>'quarantineGeneration' IS NULL OR
     marker->>'restoreId' <> restore_ref OR marker->>'backupReference' <> backup_ref OR
     marker->>'databaseIdentity' <> database_ref OR marker->>'r2Identity' <> r2_ref OR
     marker->>'operationReference' <> operation_ref THEN
    RAISE EXCEPTION 'verified application-ready snapshot marker mismatch';
  END IF;

  IF EXISTS (SELECT 1 FROM app_settings WHERE key='recovery_reconciliation_state'
    AND value::jsonb->>'operationReference' = operation_ref
    AND value::jsonb->>'restoreId' = restore_ref
    AND value::jsonb->>'status' = 'COMPLETED') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM app_settings WHERE key='recovery_reconciliation_state'
    AND value::jsonb->>'status' = 'COMPLETED') THEN
    RAISE EXCEPTION 'another snapshot reconciliation is already recorded';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM profiles p JOIN users u ON u.id=p.user_id
      JOIN "twoFactor" tf ON tf.user_id=u.id
      WHERE u.id = op_id AND p.account_type='SUPER_ADMIN'
        AND u.suspended_at IS NULL AND u.two_factor_enabled=true AND tf.verified=true) THEN
    RAISE EXCEPTION 'operator is not an active MFA-enrolled Super Admin';
  END IF;

  SELECT value::jsonb INTO prior_freeze FROM app_settings WHERE key='recovery_write_freeze_state';
  SELECT value::jsonb INTO prior_quarantine FROM app_settings WHERE key='recovery_quarantine_state';
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'enabled',enabled,'nextRunAt',next_run_at,
      'lastRunAt',last_run_at,'lastEnqueuedAt',last_enqueued_at) ORDER BY id),'[]'::jsonb)
    INTO schedule_before FROM backup_schedules WHERE enabled=true OR next_run_at IS NOT NULL;
  next_generation := greatest(
    coalesce((prior_freeze->>'generation')::integer, 0),
    coalesce((prior_quarantine->>'generation')::integer, 0),
    coalesce((marker->>'generation')::integer, 0),
    external_generation
  ) + 1;

  WITH changed AS (
    UPDATE backup_jobs SET
      status = CASE status ${jobStatusCase} ELSE status END,
      stage='Snapshot dipertahankan dalam quarantine pemulihan',
      cancelled_at=CASE WHEN status IN ('QUEUED','CANCEL_REQUESTED') THEN now_utc ELSE cancelled_at END,
      completed_at=now_utc,
      lease_owner=NULL, lease_expires_at=NULL, heartbeat_at=NULL, next_attempt_at=NULL,
      error_code=coalesce(error_code,'RESTORED_SNAPSHOT_QUARANTINED'),
      error_message=coalesce(error_message,'Operasi dihentikan saat rekonsiliasi snapshot pemulihan.'),
      metadata=coalesce(metadata, '{}'::jsonb) || jsonb_build_object('recoveryQuarantine',
        (CASE WHEN jsonb_typeof(metadata->'recoveryQuarantine')='object' THEN metadata->'recoveryQuarantine' ELSE '{}'::jsonb END) || jsonb_build_object(
          'operationReference', operation_ref, 'restoreId', restore_ref, 'backupReference', backup_ref,
          'reason', 'RESTORED_SNAPSHOT_QUARANTINED', 'reconciledAt', now_utc,
          'previousStatus',status::text,'previousStage',stage,'previousLeaseOwner',lease_owner,
          'previousLeaseExpiresAt',lease_expires_at,'previousHeartbeatAt',heartbeat_at)),
      updated_at=now_utc
    WHERE status IN ('QUEUED','PROCESSING','DUMPING','COMPRESSING','ENCRYPTING','UPLOADING','VERIFYING','CANCEL_REQUESTED')
    RETURNING id, status, stage
  )
  INSERT INTO backup_job_events(job_id,status,stage,message,metadata,created_at)
    SELECT id,status,stage,'State nonterminal dari snapshot dipertahankan dan dikarantina.',
      jsonb_build_object('operationReference', operation_ref, 'restoreId', restore_ref,
        'previousStatus',status::text,'reason','RESTORED_SNAPSHOT_QUARANTINED'),now_utc
    FROM changed;
  GET DIAGNOSTICS changed_jobs = ROW_COUNT;

  UPDATE backup_restores SET
    status=CASE status ${restoreStatusCase} ELSE status END,
    completed_at=now_utc,
    error_message=coalesce(error_message,'Permintaan historis dinonaktifkan saat rekonsiliasi snapshot pemulihan.'),
    result_summary=(CASE WHEN jsonb_typeof(result_summary->'emergencyGrant')='object' THEN
      jsonb_set(coalesce(result_summary,'{}'::jsonb), '{emergencyGrant}',
        coalesce(result_summary->'emergencyGrant','{}'::jsonb) || jsonb_build_object(
          'invalidated',true,'invalidatedAt',now_utc,'invalidatedReason','RESTORED_SNAPSHOT_QUARANTINED'),true)
      ELSE coalesce(result_summary,'{}'::jsonb) END) || jsonb_build_object('snapshotQuarantine', jsonb_build_object(
      'operationReference', operation_ref, 'restoreId', restore_ref, 'previousStatus',status::text,
      'reason','RESTORED_SNAPSHOT_QUARANTINED','reconciledAt',now_utc)),
    updated_at=now_utc
  WHERE status IN ('REQUESTED','APPROVED','RUNNING');
  GET DIAGNOSTICS changed_restores = ROW_COUNT;

  UPDATE backup_schedules SET enabled=false,next_run_at=NULL,updated_at=now_utc
    WHERE enabled=true OR next_run_at IS NOT NULL;
  GET DIAGNOSTICS changed_schedules = ROW_COUNT;

  UPDATE sessions SET expires_at=least(expires_at,now_utc),updated_at=now_utc WHERE expires_at>now_utc;
  GET DIAGNOSTICS invalidated_sessions = ROW_COUNT;
  UPDATE verifications SET expires_at=least(expires_at,now_utc),updated_at=now_utc WHERE expires_at>now_utc;
  GET DIAGNOSTICS expired_verifications = ROW_COUNT;

  INSERT INTO app_settings(key,value,updated_by,updated_at) VALUES
    ('recovery_quarantine_state', jsonb_build_object('version',1,'active',true,'generation',next_generation,
      'operationReference', operation_ref,'restoreId', restore_ref,'backupReference', backup_ref,
      'databaseIdentity', database_ref,'r2Identity', r2_ref,'phase','RECONCILED',
      'recoveryPoint',marker->'recoveryPoint',
      'activatedAt', quarantine_activated,'updatedAt',now_utc)::text, op_id,now_utc)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at;

  INSERT INTO app_settings(key,value,updated_by,updated_at) VALUES
    ('recovery_side_effects_suppressed', jsonb_build_object('active',true,'operationReference', operation_ref,
      'restoreId', restore_ref,'reason','RESTORED_SNAPSHOT_QUARANTINED','updatedAt',now_utc)::text, op_id,now_utc)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at;

  INSERT INTO app_settings(key,value,updated_by,updated_at) VALUES
    ('recovery_reconciliation_state', jsonb_build_object('status','COMPLETED','operationReference', operation_ref,
      'restoreId', restore_ref,'backupReference', backup_ref,'reconciledAt',now_utc,
      'jobsChanged',changed_jobs,'restoreRequestsChanged',changed_restores,
      'schedulesChanged',changed_schedules,'sessionsInvalidated',invalidated_sessions,
      'verificationsExpired',expired_verifications,'scheduleStateBefore',schedule_before,
      'generation',next_generation)::text,
      op_id,now_utc)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at;

  INSERT INTO audit_logs(actor_user_id,action,target_type,target_id,meta,created_at)
    VALUES (op_id,'recovery.snapshot_reconciled','recovery',operation_ref,
      jsonb_build_object('restoreId', restore_ref,'backupReference', backup_ref,
        'jobsChanged',changed_jobs,'restoreRequestsChanged',changed_restores,'generation',next_generation,
        'schedulesChanged',changed_schedules,'sessionsInvalidated',invalidated_sessions,
        'verificationsExpired',expired_verifications,
        'clinicalDataModified',false,'documentsModified',false),now_utc);
END
$reconcile$;
SELECT 'RECONCILIATION_APPLIED';
`;

export type ReconciliationInput = {
  databaseUrl: string;
  r2Identity: string;
  quarantineFile: string;
  policy: OfflineRecoveryPolicy;
  operationReference: string;
  restoreId: string;
  backupReference: string;
  operatorId: string;
  execute: boolean;
  authorize: boolean;
  confirmTarget: string;
  confirmBackup: string;
};

/** Test-only identity injection for the local recovery harness. Online/offline
 * CLI callers continue to use the canonical Neon and Cloudflare R2 guards. */
export type LocalRecoveryReconciliationAdapters = {
  assertDatabaseTarget: (databaseUrl: string, policy: OfflineRecoveryPolicy) => string;
  resolveR2Target: (policy: OfflineRecoveryPolicy) => { identity: string };
};

function canonicalDatabaseIdentity(databaseUrl: string) {
  const parsed = parsePostgresConnection(databaseUrl);
  const host = parsed.host.toLowerCase().replace(/-pooler(?=\.)/, '').replace(/\.$/, '');
  if (isLocalRecoveryE2ERuntime() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(host) &&
      Number(parsed.port) === Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT) &&
      /^hafta_e2e_(?:source|candidate)$/.test(parsed.database)) {
    return `local:${host}:${parsed.port}/${parsed.database}`;
  }
  return `${host}:${parsed.port}/${parsed.database}`;
}

export async function reconcileRecoverySnapshot(input: ReconciliationInput, adapters?: LocalRecoveryReconciliationAdapters) {
  if (adapters && !isLocalRecoveryE2ERuntime()) {
    throw new Error('Recovery reconciliation test adapters are restricted to local disposable E2E.');
  }
  const assertDatabaseTarget = adapters?.assertDatabaseTarget ?? assertOfflineDatabaseTarget;
  const resolveR2Target = adapters?.resolveR2Target ?? resolveOfflineR2Target;
  if (!BACKUP.test(input.backupReference) || !UUID.test(input.restoreId) || !UUID.test(input.operatorId) ||
      !OPERATION.test(input.operationReference)) throw new Error('Recovery reconciliation identity is invalid.');
  const databaseIdentity = assertDatabaseTarget(input.databaseUrl, input.policy);
  const r2Target = resolveR2Target(input.policy);
  if (input.r2Identity !== r2Target.identity || input.confirmBackup !== input.backupReference ||
      input.confirmTarget !== `${databaseIdentity} + ${r2Target.identity}`) {
    throw new Error('Recovery reconciliation target confirmation mismatch.');
  }
  const quarantine = await readRecoveryQuarantineFile(input.quarantineFile);
  if (!quarantine?.active || quarantine.phase === 'RESTORE_IN_PROGRESS' ||
      quarantine.operationReference !== input.operationReference || quarantine.restoreId !== input.restoreId ||
      quarantine.backupReference !== input.backupReference || quarantine.databaseIdentity !== databaseIdentity ||
      quarantine.r2Identity !== r2Target.identity) throw new Error('Verified application-ready quarantine binding is unavailable.');
  if (canonicalDatabaseIdentity(input.databaseUrl) !== databaseIdentity) throw new Error('Canonical database identity mismatch.');
  if (!input.execute) {
    const output = await executeIsolatedPostgresScript({ databaseUrl: input.databaseUrl, script: DRY_RUN_SQL,
      variables: {}, validateTarget: (url) => assertDatabaseTarget(url, input.policy) });
    return { mode: 'DRY_RUN' as const, output };
  }
  if (!input.authorize) throw new Error('Explicit reconciliation authorization flag is required.');
  const variables = {
    operator_id: input.operatorId, restore_id: input.restoreId, backup_reference: input.backupReference,
    operation_reference: input.operationReference, database_identity: databaseIdentity, r2_identity: r2Target.identity,
    activated_at: quarantine.activatedAt, quarantine_generation: String(quarantine.generation),
  };
  const output = await executeIsolatedPostgresScript({ databaseUrl: input.databaseUrl, script: APPLY_SQL,
    variables, validateTarget: (url) => assertDatabaseTarget(url, input.policy) });
  await updateExternalRecoveryQuarantinePhase({ path: input.quarantineFile, operationReference: input.operationReference,
    restoreId: input.restoreId, phase: 'RECONCILED' });
  return { mode: 'EXECUTED' as const, output };
}

export const recoveryReconciliationSqlForTests = { DRY_RUN_SQL, APPLY_SQL };
