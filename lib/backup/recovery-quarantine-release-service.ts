import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { canonicalRecoveryDatabaseIdentity, getCurrentRecoveryTargetIdentity, getRecoveryQuarantineState,
  readRecoveryQuarantineFile, advanceExternalRecoveryQuarantineRelease } from './recovery-quarantine';
import { releaseRecoveryQuarantine, type QuarantineReleaseEvidence, type QuarantineReleaseStore } from './recovery-quarantine-release';
import { authorizeEmergencyRpoException, sameRecoveryPointBinding, validateRecoveryPointBinding } from './recovery-rpo';

function parseJson(value: string | undefined) {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

export async function runAuthorizedRecoveryQuarantineRelease(input: {
  operationReference: string;
  restoreId: string;
  backupReference: string;
  databaseIdentity: string;
  r2Identity: string;
  operatorId: string;
  sessionId: string;
  credentialStamp: string;
  otpFingerprint: string;
  reason: string;
  writerContainmentReference: string;
  writerContainmentConfirmed: true;
  applicationChecksConfirmed: true;
  acceptEmergencyRpoException: boolean;
}) {
  const path = process.env.RECOVERY_QUARANTINE_FILE;
  const databaseUrl = process.env.DATABASE_URL;
  if (!path || !databaseUrl || process.env.RECOVERY_QUARANTINE_REQUIRED?.trim() !== 'true' ||
      process.env.RECOVERY_WRITE_FREEZE?.trim() === 'true') throw new Error('RECOVERY_RELEASE_CONFIGURATION_UNAVAILABLE');
  if (input.applicationChecksConfirmed !== true || input.writerContainmentConfirmed !== true) {
    throw new Error('RECOVERY_RELEASE_APPLICATION_CHECKS_REQUIRED');
  }
  const target = getCurrentRecoveryTargetIdentity();
  const appDatabaseIdentity = canonicalRecoveryDatabaseIdentity(databaseUrl);
  if (!target || target.databaseIdentity !== appDatabaseIdentity || target.databaseIdentity !== input.databaseIdentity ||
      target.r2Identity !== input.r2Identity) throw new Error('RECOVERY_RELEASE_TARGET_MISMATCH');

  const initialFile = await readRecoveryQuarantineFile(path);
  const quarantine = await getRecoveryQuarantineState();
  if (!initialFile || initialFile.releaseState === 'COMPLETED' && initialFile.active ||
      initialFile.phase !== 'READY' || initialFile.operationReference !== input.operationReference ||
      initialFile.restoreId !== input.restoreId || initialFile.backupReference !== input.backupReference ||
      initialFile.databaseIdentity !== input.databaseIdentity || initialFile.r2Identity !== input.r2Identity) {
    throw new Error('RECOVERY_RELEASE_QUARANTINE_NOT_READY');
  }
  const db = getDb();
  const metadataRows = await db.execute<{ key: string; value: string }>(sql`
    select key,value from app_settings where key in
      ('recovery_application_restore','recovery_reconciliation_state','recovery_application_readiness',
       'recovery_write_freeze_state','recovery_quarantine_state')
  `);
  const metadata = new Map(metadataRows.rows.map((row) => [row.key, parseJson(row.value)]));
  const snapshot = metadata.get('recovery_application_restore');
  const reconciliation = metadata.get('recovery_reconciliation_state');
  const readiness = metadata.get('recovery_application_readiness');
  const freeze = metadata.get('recovery_write_freeze_state');
  const databaseQuarantine = metadata.get('recovery_quarantine_state');
  const stateBound = (state: Record<string, unknown> | null | undefined) => state?.operationReference === input.operationReference &&
    state.restoreId === input.restoreId && state.backupReference === input.backupReference &&
    state.databaseIdentity === input.databaseIdentity && state.r2Identity === input.r2Identity;
  const databaseReleaseState = databaseQuarantine?.releaseState;
  if (databaseReleaseState === 'COMPLETED' && initialFile.releaseState === 'COMPLETED' && !initialFile.active &&
      !databaseQuarantine?.active && quarantine.status === 'DISABLED' && stateBound(databaseQuarantine)) {
    return { status: 'RELEASED' as const, generation: Math.max(initialFile.generation,
      Number(databaseQuarantine?.generation) || 0), resumed: true };
  }
  const resumable = stateBound(databaseQuarantine) && (
    (databaseReleaseState === 'PENDING' && initialFile.releaseState !== 'COMPLETED') ||
    (databaseReleaseState === 'COMPLETED' && initialFile.releaseState === 'PENDING' && !initialFile.active)
  );
  const activeAndBound = quarantine.status === 'ACTIVE' && quarantine.record !== null && stateBound(quarantine.record as unknown as Record<string, unknown>);
  if ((!activeAndBound && !resumable) ||
      (!resumable && initialFile.releaseState !== 'PENDING' && !initialFile.active)) {
    throw new Error('RECOVERY_RELEASE_QUARANTINE_NOT_READY');
  }
  if (snapshot?.intent !== 'APPLICATION_READY' || snapshot.snapshotVerified !== true ||
      snapshot.operationReference !== input.operationReference || snapshot.restoreId !== input.restoreId ||
      snapshot.backupReference !== input.backupReference || snapshot.databaseIdentity !== input.databaseIdentity ||
      snapshot.r2Identity !== input.r2Identity || reconciliation?.status !== 'COMPLETED' ||
      reconciliation.operationReference !== input.operationReference || reconciliation.restoreId !== input.restoreId ||
      readiness?.status !== 'VERIFIED' || readiness.writerContainmentReference !== input.writerContainmentReference ||
      readiness.operationReference !== input.operationReference || readiness.restoreId !== input.restoreId ||
      readiness.backupReference !== input.backupReference || readiness.databaseIdentity !== input.databaseIdentity ||
      readiness.r2Identity !== input.r2Identity || readiness.snapshotFingerprint !== snapshot.snapshotFingerprint ||
      typeof readiness.validatedAt !== 'string' || !Number.isFinite(Date.parse(readiness.validatedAt)) ||
      Date.parse(readiness.validatedAt) > Date.now() + 30_000 ||
      typeof readiness.quarantineGeneration !== 'number' || readiness.quarantineGeneration > initialFile.generation || freeze?.active === true) {
    throw new Error('RECOVERY_RELEASE_READINESS_NOT_VERIFIED');
  }
  const recoveryPoint = snapshot.recoveryPoint;
  if (!validateRecoveryPointBinding(recoveryPoint) ||
      !sameRecoveryPointBinding(recoveryPoint, initialFile.recoveryPoint) ||
      !sameRecoveryPointBinding(recoveryPoint, databaseQuarantine?.recoveryPoint)) {
    throw new Error('RECOVERY_RELEASE_RPO_METADATA_INVALID');
  }
  const rpoDecision = authorizeEmergencyRpoException({
    binding: recoveryPoint, now: new Date(), accepted: input.acceptEmergencyRpoException,
    operatorId: input.operatorId, expiresAt: new Date(Date.now() + 15 * 60_000),
    backupReference: input.backupReference, restoreId: input.restoreId,
    operationReference: input.operationReference, databaseIdentity: input.databaseIdentity, r2Identity: input.r2Identity,
  });
  if (!rpoDecision.eligible) throw new Error(`RECOVERY_RELEASE_${rpoDecision.code}`);
  const health = await db.execute<{ active_jobs: number; active_restores: number; active_schedules: number;
    active_leases: number; reusable_grants: number; side_effects_suppressed: boolean }>(sql`
    select
      (select count(*)::int from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')) as active_jobs,
      (select count(*)::int from backup_restores where status in ('REQUESTED','APPROVED','RUNNING')) as active_restores,
      (select count(*)::int from backup_schedules where enabled or next_run_at is not null) as active_schedules,
      (select count(*)::int from backup_jobs where lease_owner is not null or lease_expires_at is not null or heartbeat_at is not null) as active_leases,
      (select count(*)::int from backup_restores where jsonb_typeof(result_summary->'emergencyGrant')='object'
        and coalesce((result_summary->'emergencyGrant'->>'invalidated')::boolean,false)=false
        and nullif(result_summary->'emergencyGrant'->>'consumedAt','') is null
        and coalesce((result_summary->'emergencyGrant'->>'expiresAt')::timestamptz,'epoch'::timestamptz)>clock_timestamp()) as reusable_grants,
      coalesce((select (value::jsonb->>'active')::boolean from app_settings where key='recovery_side_effects_suppressed'),false) as side_effects_suppressed
  `);
  const healthRow = health.rows[0];
  if (!healthRow || healthRow.active_jobs || healthRow.active_restores || healthRow.active_schedules ||
      healthRow.active_leases || healthRow.reusable_grants ||
      (!healthRow.side_effects_suppressed && databaseReleaseState !== 'COMPLETED')) {
    throw new Error('RECOVERY_RELEASE_OPERATIONAL_STATE_NOT_SAFE');
  }
  const proof = await db.execute(sql`
    with locked as (select pg_advisory_xact_lock(119049324,4), pg_advisory_xact_lock(119049324,63)), inserted as (
    insert into verifications(identifier,value,expires_at)
    select ${'recovery-quarantine-release:' + input.operatorId},${input.otpFingerprint},clock_timestamp()+interval '3 minutes'
    from locked
    where exists(select 1 from sessions s join users u on u.id=s.user_id join profiles p on p.user_id=u.id
      join "twoFactor" tf on tf.user_id=u.id join accounts a on a.user_id=u.id
      where s.id=${input.sessionId}::uuid and u.id=${input.operatorId}::uuid and s.expires_at>clock_timestamp()
        and (s.created_at at time zone 'UTC')>=${String(reconciliation.reconciledAt)}::timestamptz and u.suspended_at is null
        and p.account_type='SUPER_ADMIN' and u.two_factor_enabled and tf.verified
        and (tf.locked_until is null or tf.locked_until<=clock_timestamp())
        and a.provider_id='credential' and a.password is not null
        and encode(sha256(convert_to(jsonb_build_array(a.password,tf.id,tf.updated_at)::text,'UTF8')),'hex')=${input.credentialStamp})
      and not exists(select 1 from verifications where identifier=${'recovery-quarantine-release:' + input.operatorId}
        and value=${input.otpFingerprint} and expires_at>clock_timestamp())
    returning id) select count(*)::int as count from inserted
  `);
  if (Number(proof.rows[0]?.count) !== 1) throw new Error('RECOVERY_RELEASE_AUTHENTICATION_REPLAY_OR_STALE');
  const evidence: QuarantineReleaseEvidence = {
    explicitAuthorization: true, freshAuthentication: true, freshMfa: true, authorizedOperator: true,
    successfulReconciliation: true, applicationReady: true, verifiedIntegrity: true,
    writerContainment: true, noActiveJobsOrLeases: true, noReusableAuthorization: true,
    schedulesQuarantined: true,
    operationReference: input.operationReference, restoreId: input.restoreId, backupReference: input.backupReference,
    databaseIdentity: input.databaseIdentity, r2Identity: input.r2Identity, operatorId: input.operatorId,
    reason: input.reason,
    recoveryPoint,
    ...(rpoDecision.exception ? { rpoException: rpoDecision.exception } : {}),
  };
  const store: QuarantineReleaseStore = {
    readFileState: () => readRecoveryQuarantineFile(path),
    readDatabaseState: async () => {
      const result = await db.execute<{ value: string }>(sql`
        select value from app_settings where key='recovery_quarantine_state' limit 1
      `);
      const record = parseJson(result.rows[0]?.value);
      if (!record) return null;
      return { record: record as never, releaseState: record.releaseState === 'PENDING' || record.releaseState === 'COMPLETED'
        ? record.releaseState : undefined };
    },
    prepareDatabaseRelease: async (authorization) => {
      const result = await db.execute(sql`
        with locked as (select pg_advisory_xact_lock(119049324,4), pg_advisory_xact_lock(119049324, 63)),
        eligible as (
          select q.value::jsonb as q from app_settings q, locked
          where q.key='recovery_quarantine_state' and q.value::jsonb->>'active'='true'
            and q.value::jsonb->>'operationReference'=${authorization.operationReference}
            and q.value::jsonb->>'restoreId'=${authorization.restoreId}
            and q.value::jsonb->>'backupReference'=${authorization.backupReference}
            and q.value::jsonb->>'databaseIdentity'=${authorization.databaseIdentity}
            and q.value::jsonb->>'r2Identity'=${authorization.r2Identity}
            and coalesce(q.value::jsonb->>'releaseState','') = ''
            and exists(select 1 from app_settings r where r.key='recovery_application_readiness'
              and r.value::jsonb->>'status'='VERIFIED'
              and r.value::jsonb->>'operationReference'=${authorization.operationReference}
              and r.value::jsonb->>'restoreId'=${authorization.restoreId}
              and r.value::jsonb->>'writerContainmentReference'=${input.writerContainmentReference})
            and exists(select 1 from app_settings s where s.key='recovery_application_restore'
              and s.value::jsonb->>'snapshotVerified'='true' and s.value::jsonb->>'intent'='APPLICATION_READY'
              and s.value::jsonb->>'operationReference'=${authorization.operationReference}
              and s.value::jsonb->>'restoreId'=${authorization.restoreId}
              and s.value::jsonb->>'backupReference'=${authorization.backupReference}
              and s.value::jsonb->>'databaseIdentity'=${authorization.databaseIdentity}
              and s.value::jsonb->>'r2Identity'=${authorization.r2Identity})
            and exists(select 1 from app_settings x where x.key='recovery_reconciliation_state'
              and x.value::jsonb->>'status'='COMPLETED'
              and x.value::jsonb->>'operationReference'=${authorization.operationReference}
              and x.value::jsonb->>'restoreId'=${authorization.restoreId})
            and exists(select 1 from verifications v where v.identifier=${'recovery-quarantine-release:' + authorization.operatorId}
              and v.value=${input.otpFingerprint} and v.expires_at>clock_timestamp())
            and exists(select 1 from sessions s join users u on u.id=s.user_id join profiles p on p.user_id=u.id
              join "twoFactor" tf on tf.user_id=u.id join accounts a on a.user_id=u.id
              where s.id=${input.sessionId}::uuid and u.id=${authorization.operatorId}::uuid
                and s.expires_at>clock_timestamp() and (s.created_at at time zone 'UTC')>=${String(reconciliation.reconciledAt)}::timestamptz
                and u.suspended_at is null and p.account_type='SUPER_ADMIN' and u.two_factor_enabled and tf.verified
                and (tf.locked_until is null or tf.locked_until<=clock_timestamp())
                and a.provider_id='credential' and a.password is not null
                and encode(sha256(convert_to(jsonb_build_array(a.password,tf.id,tf.updated_at)::text,'UTF8')),'hex')=${input.credentialStamp})
            and not exists(select 1 from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')
              or lease_owner is not null or lease_expires_at is not null or heartbeat_at is not null)
            and not exists(select 1 from backup_restores where status in ('REQUESTED','APPROVED','RUNNING'))
            and not exists(select 1 from backup_schedules where enabled or next_run_at is not null)
            and not exists(select 1 from backup_restores where jsonb_typeof(result_summary->'emergencyGrant')='object'
              and coalesce((result_summary->'emergencyGrant'->>'invalidated')::boolean,false)=false
              and nullif(result_summary->'emergencyGrant'->>'consumedAt','') is null
              and coalesce((result_summary->'emergencyGrant'->>'expiresAt')::timestamptz,'epoch'::timestamptz)>clock_timestamp())
            and coalesce((select (value::jsonb->>'active')::boolean from app_settings where key='recovery_write_freeze_state'),false)=false
            and exists(select 1 from app_settings where key='recovery_side_effects_suppressed'
              and value::jsonb->>'active'='true')
        ), changed as (
          update app_settings s set value=(eligible.q || jsonb_build_object('releaseState','PENDING',
            'releaseReason',${authorization.reason}::text,'releasedBy',${authorization.operatorId}::uuid,
            'releasePreparedAt',clock_timestamp(),'generation',greatest((eligible.q->>'generation')::int,
              coalesce((select (value::jsonb->>'generation')::int from app_settings where key='recovery_write_freeze_state'),0))+1,
            'rpoException',${JSON.stringify(authorization.rpoException ?? null)}::jsonb,
            'updatedAt',clock_timestamp()))::text, updated_by=${authorization.operatorId}::uuid,updated_at=clock_timestamp()
          from eligible where s.key='recovery_quarantine_state' returning s.value
        ), audited as (
          insert into audit_logs(actor_user_id,action,target_type,target_id,meta,created_at)
          select ${authorization.operatorId}::uuid,'recovery.quarantine_release_prepared','recovery',${authorization.operationReference},
            jsonb_build_object('restoreId',${authorization.restoreId}::text,'backupReference',${authorization.backupReference}::text,
              'databaseIdentity',${authorization.databaseIdentity}::text,'r2Identity',${authorization.r2Identity}::text,
              'writerContainmentReference',${input.writerContainmentReference}::text,'writerContainmentConfirmed',true,
              'applicationChecksConfirmed',true,'reason',${authorization.reason}::text,
              'generation',value::jsonb->>'generation','rpoException',${JSON.stringify(authorization.rpoException ?? null)}::jsonb),clock_timestamp() from changed returning 1
        ) select count(*)::int as count from changed
      `);
      if (Number(result.rows[0]?.count) !== 1) throw new Error('RECOVERY_RELEASE_PREPARE_CONFLICT');
    },
    advanceFile: async ({ expectedGeneration, phase, active, evidence: authorization }) => advanceExternalRecoveryQuarantineRelease({
      path, operationReference: authorization.operationReference, restoreId: authorization.restoreId,
      expectedGeneration, phase, active, reason: authorization.reason, actorId: authorization.operatorId,
      rpoException: authorization.rpoException,
    }),
    completeDatabaseRelease: async (authorization) => {
      const result = await db.execute(sql`
        with locked as (select pg_advisory_xact_lock(119049324,4), pg_advisory_xact_lock(119049324, 63)),
        changed as (
          update app_settings q set value=(q.value::jsonb || jsonb_build_object('active',false,'releaseState','COMPLETED',
            'releasedAt',clock_timestamp(),'releasedBy',${authorization.operatorId}::uuid,'releaseReason',${authorization.reason}::text,
            'generation',greatest((q.value::jsonb->>'generation')::int,
              coalesce((select (value::jsonb->>'generation')::int from app_settings where key='recovery_write_freeze_state'),0))+1,
            'rpoException',${JSON.stringify(authorization.rpoException ?? null)}::jsonb,
            'updatedAt',clock_timestamp()))::text,updated_by=${authorization.operatorId}::uuid,updated_at=clock_timestamp()
          from locked where q.key='recovery_quarantine_state' and q.value::jsonb->>'active'='true'
            and q.value::jsonb->>'releaseState'='PENDING'
            and q.value::jsonb->>'operationReference'=${authorization.operationReference}
            and q.value::jsonb->>'restoreId'=${authorization.restoreId}
            and exists(select 1 from app_settings r where r.key='recovery_application_readiness'
              and r.value::jsonb->>'status'='VERIFIED'
              and r.value::jsonb->>'operationReference'=${authorization.operationReference}
              and r.value::jsonb->>'restoreId'=${authorization.restoreId}
              and r.value::jsonb->>'writerContainmentReference'=${input.writerContainmentReference})
            and exists(select 1 from app_settings s where s.key='recovery_application_restore'
              and s.value::jsonb->>'snapshotVerified'='true' and s.value::jsonb->>'intent'='APPLICATION_READY'
              and s.value::jsonb->>'operationReference'=${authorization.operationReference}
              and s.value::jsonb->>'restoreId'=${authorization.restoreId}
              and s.value::jsonb->>'backupReference'=${authorization.backupReference}
              and s.value::jsonb->>'databaseIdentity'=${authorization.databaseIdentity}
              and s.value::jsonb->>'r2Identity'=${authorization.r2Identity})
            and exists(select 1 from app_settings x where x.key='recovery_reconciliation_state'
              and x.value::jsonb->>'status'='COMPLETED'
              and x.value::jsonb->>'operationReference'=${authorization.operationReference}
              and x.value::jsonb->>'restoreId'=${authorization.restoreId})
            and exists(select 1 from verifications v where v.identifier=${'recovery-quarantine-release:' + authorization.operatorId}
              and v.value=${input.otpFingerprint} and v.expires_at>clock_timestamp())
            and exists(select 1 from sessions s join users u on u.id=s.user_id join profiles p on p.user_id=u.id
              join "twoFactor" tf on tf.user_id=u.id join accounts a on a.user_id=u.id
              where s.id=${input.sessionId}::uuid and u.id=${authorization.operatorId}::uuid
                and s.expires_at>clock_timestamp() and (s.created_at at time zone 'UTC')>=${String(reconciliation.reconciledAt)}::timestamptz
                and u.suspended_at is null and p.account_type='SUPER_ADMIN' and u.two_factor_enabled and tf.verified
                and (tf.locked_until is null or tf.locked_until<=clock_timestamp())
                and a.provider_id='credential' and a.password is not null
                and encode(sha256(convert_to(jsonb_build_array(a.password,tf.id,tf.updated_at)::text,'UTF8')),'hex')=${input.credentialStamp})
            and not exists(select 1 from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')
              or lease_owner is not null or lease_expires_at is not null or heartbeat_at is not null)
            and not exists(select 1 from backup_restores where status in ('REQUESTED','APPROVED','RUNNING'))
            and not exists(select 1 from backup_schedules where enabled or next_run_at is not null)
            and not exists(select 1 from backup_restores where jsonb_typeof(result_summary->'emergencyGrant')='object'
              and coalesce((result_summary->'emergencyGrant'->>'invalidated')::boolean,false)=false
              and nullif(result_summary->'emergencyGrant'->>'consumedAt','') is null
              and coalesce((result_summary->'emergencyGrant'->>'expiresAt')::timestamptz,'epoch'::timestamptz)>clock_timestamp())
          returning q.value
        ), suppressed as (
          update app_settings set value=jsonb_set(value::jsonb,'{active}','false'::jsonb)::text,
            updated_by=${authorization.operatorId}::uuid,updated_at=clock_timestamp()
          where key='recovery_side_effects_suppressed' and exists(select 1 from changed) returning key
        ), audited as (
          insert into audit_logs(actor_user_id,action,target_type,target_id,meta,created_at)
          select ${authorization.operatorId}::uuid,'recovery.quarantine_released','recovery',${authorization.operationReference},
            jsonb_build_object('restoreId',${authorization.restoreId}::text,'backupReference',${authorization.backupReference}::text,
              'databaseIdentity',${authorization.databaseIdentity}::text,'r2Identity',${authorization.r2Identity}::text,
              'writerContainmentReference',${input.writerContainmentReference}::text,'writerContainmentConfirmed',true,
              'applicationChecksConfirmed',true,'reason',${authorization.reason}::text,
              'generation',value::jsonb->>'generation','rpoException',${JSON.stringify(authorization.rpoException ?? null)}::jsonb),clock_timestamp() from changed,suppressed returning 1
        ) select count(*)::int as count from changed,suppressed,audited
      `);
      if (Number(result.rows[0]?.count) !== 1) throw new Error('RECOVERY_RELEASE_COMMIT_CONFLICT');
    },
  };
  return releaseRecoveryQuarantine(evidence, store);
}

export async function recoveryReleaseOtpFingerprint(operatorId: string, code: string) {
  const result = await getDb().execute<{ stamp: string }>(sql`
    select encode(sha256(convert_to(jsonb_build_array(a.password,m.id,m.updated_at)::text,'UTF8')),'hex') as stamp
    from accounts a join "twoFactor" m on m.user_id=a.user_id
    where a.user_id=${operatorId}::uuid and a.provider_id='credential' and a.password is not null and m.verified is true
    limit 1
  `);
  const stamp = result.rows[0]?.stamp;
  if (!stamp) throw new Error('RECOVERY_RELEASE_CREDENTIAL_UNAVAILABLE');
  const fingerprint = createHmac('sha256', stamp).update(`recovery-quarantine-release:${operatorId}:${code}`).digest('hex');
  return { stamp, fingerprint };
}
