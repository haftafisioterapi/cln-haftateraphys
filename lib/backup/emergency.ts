import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db';
import { getAuth } from '@/lib/auth';
import { requireSession } from '@/lib/auth/require-session';
import { createAuditLog } from '@/lib/audit';
import { isEmailConfigured, sendEmailWithResult } from '@/lib/email/send-email';
import { renderHaftaEmail } from '@/lib/email/template';
import { getRecoveryFreezeState } from '@/lib/maintenance';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { consumeRateLimit } from '@/lib/security/rate-limit';
import { getProductionRecoveryPolicy, resolveTestRestoreTargets, TestRestoreTargetError, verifyTestRestoreR2Access } from './config';
import { getBackupJob } from './jobs';
import { recoveryCoordinationLock } from './recovery-coordination';
import { inspectRecoverySource } from './restore';
import { generateBackupReference } from './state';

const reference = z.string().regex(/^BKP-\d{8}-[A-Z0-9]{6}$/);
const confirmation = z.object({
  restoreId: z.uuid(),
  backup: reference,
  target: z.string().trim().min(1).max(512),
  rollbackPlan: z.string().trim().min(20).max(1000),
  reason: z.string().trim().min(20).max(1000),
  estimatedDataLossMinutes: z.number().int().nonnegative().max(5_256_000),
  incident: z.string().regex(/^[A-Za-z0-9-]{8,80}$/),
});

const inputSchema = z.discriminatedUnion('action', [
  confirmation.extend({ action: z.literal('ISSUE'), password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/) }),
  confirmation.extend({ action: z.literal('QUEUE_DRILL'), grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
  confirmation.extend({ action: z.literal('CONSUME'), grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/), drillId: z.uuid() }),
  confirmation.extend({ action: z.literal('CLOSE'), password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/),
    outcome: z.enum(['ABORTED', 'ROLLED_BACK']),
    outcomeEvidence: z.string().regex(/^[A-Za-z0-9-]{8,80}$/) }),
]);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export class EmergencyRecoveryError extends Error {
  constructor(readonly code: string, readonly status = 409, readonly diagnosticReference?: string) {
    super(code);
  }
}
const reject = (code: string, status?: number): never => { throw new EmergencyRecoveryError(code, status); };

export function getEmergencyRecoveryPolicy() {
  const ownerApproval = process.env.BACKUP_EMERGENCY_OWNER_APPROVAL?.trim();
  const target = process.env.BACKUP_EMERGENCY_TARGET?.trim();
  const targetIdentifier = process.env.BACKUP_EMERGENCY_TARGET_IDENTIFIER?.trim();
  const targetLabel = process.env.BACKUP_EMERGENCY_TARGET_LABEL?.trim();
  const recipient = process.env.BACKUP_EMERGENCY_INCIDENT_EMAIL?.trim();
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (process.env.BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED !== 'true' ||
      getProductionRecoveryPolicy() !== 'DUAL_APPROVAL' ||
      !ownerApproval || !/^[A-Za-z0-9-]{8,80}$/.test(ownerApproval) ||
      !target || !targetIdentifier || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(targetIdentifier) ||
      !targetLabel || !z.email().safeParse(recipient).success || !recipient ||
      !secret || secret.length < 32 || !isEmailConfigured()) {
    return null;
  }
  return { ownerApproval, target, targetIdentifier, targetLabel, recipient, secret };
}

export function emergencyIntentDigest(value: z.infer<typeof confirmation>) {
  return sha256(JSON.stringify([
    value.restoreId, value.backup, value.target, value.rollbackPlan, value.reason,
    value.estimatedDataLossMinutes, value.incident,
  ]));
}

async function handleEmergencyRecoveryInternal(raw: unknown, headers: Headers, setStage: (stage: string) => void) {
  setStage('validate_input');
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return reject('EMERGENCY_INVALID_INPUT', 400);
  const input = parsed.data;
  setStage('load_policy');
  const policy = getEmergencyRecoveryPolicy();
  if (!policy) return reject('EMERGENCY_POLICY_DISABLED', 403);
  setStage('read_freeze_state');
  const freezeState = await getRecoveryFreezeState();
  if (freezeState.status !== 'ACTIVE') {
    return reject(freezeState.status === 'UNAVAILABLE' ? 'RECOVERY_FREEZE_STATE_UNAVAILABLE' : 'EMERGENCY_WRITE_FREEZE_REQUIRED', 503);
  }
  if (freezeState.record.requestId !== input.restoreId || freezeState.record.incident !== input.incident) {
    return reject('EMERGENCY_FREEZE_BINDING_MISMATCH');
  }

  setStage('authorize_session');
  const { session, role } = await requireSession();
  if (role !== 'SUPER_ADMIN' || !hasPermission(role, PERMISSIONS.BACKUP_RESTORE_PRODUCTION)) {
    return reject('EMERGENCY_FORBIDDEN', 403);
  }
  const operator = session.user.id;
  const sessionId = session.session.id;
  if (policy.recipient.toLowerCase() === session.user.email.toLowerCase()) {
    return reject('EMERGENCY_INDEPENDENT_RECIPIENT_REQUIRED', 403);
  }
  setStage('consume_rate_limit');
  const limited = await consumeRateLimit(`user:${operator}:backup:emergency`, { limit: 6, windowMs: 60_000 });
  if (!limited.allowed) return reject('EMERGENCY_RATE_LIMITED', 429);

  const db = getDb();
  setStage('check_active_admins');
  const active = await db.execute<{ count: number }>(sql`
    select count(*)::int as count from profiles p join users u on u.id = p.user_id
    where p.account_type = 'SUPER_ADMIN' and u.suspended_at is null
  `);
  if (active.rows[0]?.count !== 1) return reject('EMERGENCY_REQUIRES_ONE_ACTIVE_ADMIN', 403);

  setStage('load_recovery_request');
  const selected = await db.execute<{
    source: string; reference: string; has_emergency_grant: boolean; grant_expired: boolean; grant_digest_matches: boolean;
  }>(sql`
    select backup_job_id as source, reference,
      coalesce(result_summary ? 'emergencyGrant', false) as has_emergency_grant,
      coalesce((result_summary #>> '{emergencyGrant,expiresAt}')::timestamptz <= clock_timestamp(), false) as grant_expired,
      coalesce(result_summary #>> '{emergencyGrant,digest}' = ${input.action === 'QUEUE_DRILL' ? sha256(input.grant) : ''}, false) as grant_digest_matches
    from backup_restores
    where id = ${input.restoreId}::uuid and kind = 'PRODUCTION'
      and status = ${input.action === 'CLOSE' ? 'APPROVED' : 'REQUESTED'}::backup_restore_status
      and requested_by = ${operator}::uuid and target_identifier = ${policy.targetIdentifier}
  `);
  const request = selected.rows[0];
  if (!request) return reject('EMERGENCY_REQUEST_INELIGIBLE');
  if (input.action === 'QUEUE_DRILL') {
    if (!request.grant_digest_matches) return reject('EMERGENCY_GRANT_INVALID');
    if (request.grant_expired) return reject('EMERGENCY_GRANT_EXPIRED');
  }
  setStage('load_backup');
  const source = await getBackupJob(request.source);
  if (!source || source.reference !== input.backup || !source.manifestChecksumSha256) {
    return reject('EMERGENCY_BACKUP_MISMATCH');
  }
  setStage('verify_backup_manifest');
  const evidence = input.action === 'CLOSE' ? null : await inspectRecoverySource(source);
  if (evidence && (evidence.code !== 'AVAILABLE' || (source.type !== 'DOCUMENTS' && !evidence.hasSnapshotFingerprint))) {
    return reject('EMERGENCY_BACKUP_NOT_VERIFIABLE');
  }
  setStage('resolve_recovery_target');
  const target = resolveTestRestoreTargets(source.type);
  if (target.identity !== policy.target || target.identity !== input.target) return reject('EMERGENCY_TARGET_MISMATCH');
  if (freezeState.record.backupId !== source.id || freezeState.record.backupReference !== source.reference ||
      freezeState.record.manifestChecksum !== source.manifestChecksumSha256 || freezeState.record.target !== target.identity) {
    return reject('EMERGENCY_FREEZE_BINDING_MISMATCH');
  }
  if (target.documents && input.action !== 'CLOSE') {
    setStage('verify_target_storage');
    await verifyTestRestoreR2Access(target.documents);
  }

  const intent = emergencyIntentDigest(input);
  if (input.action === 'QUEUE_DRILL') {
    if (!target.databaseUrl && !target.documents) return reject('EMERGENCY_TARGET_UNAVAILABLE', 503);
    const drillId = randomUUID();
    const queueId = randomUUID();
    const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const drillReference = `RST-T-${day}-${randomBytes(3).toString('hex').toUpperCase()}`;
    setStage('queue_drill_transaction');
    const [, , , queued] = await getDb().batch([
      getDb().execute(sql`lock table accounts, profiles, sessions, "twoFactor", users in share row exclusive mode`),
      getDb().execute(recoveryCoordinationLock),
      getDb().execute(sql`select pg_advisory_xact_lock(119049324, 3), pg_advisory_xact_lock(119049324, 2),
        pg_advisory_xact_lock(hashtextextended(${`backup-artifacts:${source.id}`}, 0))`),
      getDb().execute<{ id: string; reference: string }>(sql`
        with changed as (
          update backup_restores r set updated_at = now(),
            result_summary = jsonb_set(coalesce(r.result_summary, '{}'::jsonb), '{emergencyGrant}',
              (r.result_summary->'emergencyGrant') || jsonb_build_object('drillId', ${drillId}::text, 'drillQueuedAt', clock_timestamp()), true)
          where r.id = ${input.restoreId}::uuid and r.kind = 'PRODUCTION' and r.status = 'REQUESTED'
            and r.requested_by = ${operator}::uuid and r.target_identifier = ${policy.targetIdentifier}
            and r.backup_job_id = ${source.id}::uuid
            and r.result_summary #>> '{emergencyGrant,digest}' = ${sha256(input.grant)}
            and r.result_summary #>> '{emergencyGrant,intent}' = ${intent}
            and r.result_summary #>> '{emergencyGrant,operator}' = ${operator}
            and r.result_summary #>> '{emergencyGrant,session}' = ${sessionId}
            and r.result_summary #>> '{emergencyGrant,manifest}' = ${source.manifestChecksumSha256}
            and r.result_summary #>> '{emergencyGrant,target}' = ${target.identity}
            and r.result_summary #>> '{emergencyGrant,ownerApprovalDigest}' = ${sha256(policy.ownerApproval)}
            and r.result_summary #>> '{emergencyGrant,incident}' = ${input.incident}
            and r.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(freezeState.generation)}
            and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
              and fs.value::jsonb->>'active' = 'true'
              and fs.value::jsonb->>'generation' = ${String(freezeState.generation)}
              and fs.value::jsonb->>'requestId' = ${input.restoreId}::text
              and fs.value::jsonb->>'incident' = ${input.incident})
            and r.result_summary #>> '{emergencyGrant,credentialStamp}' = (select encode(sha256(convert_to(
              jsonb_build_array(a.password, m.id, m.updated_at)::text, 'UTF8')), 'hex')
              from accounts a join "twoFactor" m on m.user_id = a.user_id
              where a.user_id = ${operator}::uuid and a.provider_id = 'credential' and a.password is not null
                and m.verified is true limit 1)
            and (select count(*) from profiles p join users u on u.id = p.user_id
              where p.account_type = 'SUPER_ADMIN' and u.suspended_at is null) = 1
            and exists (select 1 from sessions s join users u on u.id = s.user_id
              join profiles p on p.user_id = u.id join "twoFactor" m on m.user_id = u.id
              where s.id = ${sessionId}::uuid and u.id = ${operator}::uuid
                and s.expires_at > clock_timestamp() and u.suspended_at is null
                and p.account_type = 'SUPER_ADMIN' and u.two_factor_enabled and m.verified is true
                and (m.locked_until is null or m.locked_until <= clock_timestamp()))
            and (r.result_summary #>> '{emergencyGrant,expiresAt}')::timestamptz > clock_timestamp()
            and r.result_summary #>> '{emergencyGrant,consumedAt}' is null
            and r.result_summary #>> '{emergencyGrant,drillId}' is null
            and exists (select 1 from backup_jobs safety where safety.idempotency_key = 'recovery-safety:' || r.id::text
              and safety.operation = 'BACKUP' and safety.trigger = 'RECOVERY_SAFETY'
              and safety.status = 'COMPLETED' and safety.verification_status = 'VERIFIED'
              and safety.deleted_at is null and safety.manifest_checksum_sha256 is not null
              and safety.metadata->>'incident' = ${input.incident})
            and not exists (select 1 from backup_restores other where other.kind = 'TEST'
              and other.status in ('REQUESTED', 'RUNNING') and other.target_identifier = ${target.identity})
          returning r.id, r.backup_job_id, r.requested_by,
            (select safety.id from backup_jobs safety where safety.idempotency_key = 'recovery-safety:' || r.id::text) as safety_id
        ), created as (
          insert into backup_restores (id, reference, backup_job_id, kind, status, requested_by,
            request_reason, target_type, target_identifier, result_summary)
          select ${drillId}::uuid, ${drillReference}, backup_job_id, 'TEST', 'REQUESTED', requested_by,
            ${`Emergency drill ${input.incident}`}::text, ${`ISOLATED_TEST_${source.type}`}, ${target.identity},
            jsonb_build_object('emergencyAuthorized', true, 'emergencyTarget', ${target.identity}::text,
              'emergencyManifest', ${source.manifestChecksumSha256}::text, 'emergencySafetyBackupId', safety_id::text,
              'emergencyIncident', ${input.incident}::text, 'emergencyRequestId', id::text,
              'emergencyFreezeGeneration', ${freezeState.generation}::int)
          from changed returning id, reference, backup_job_id, requested_by
        ), queued_job as (
          insert into backup_jobs (id, reference, idempotency_key, type, operation, trigger, status, stage,
            requested_by, max_retries, metadata)
          select ${queueId}::uuid, ${generateBackupReference()}, ${`emergency-drill:${drillId}`},
            ${source.type}::backup_type, 'TEST_RESTORE', 'MANUAL', 'QUEUED', 'Menunggu worker', requested_by, 0,
            jsonb_build_object('sourceJobId', backup_job_id::text, 'restoreId', id::text,
              'emergencyAuthorized', true, 'freezeGeneration', ${freezeState.generation}::int)
          from created returning id
        ), audited as (
          insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
          select ${operator}::uuid, 'restore.emergency_drill_queued', 'backup_restore', id::text,
            jsonb_build_object('reference', reference, 'incident', ${input.incident}::text,
              'backup', ${source.reference}::text, 'target', ${target.identity}::text) from created
        )
        select id::text, reference from created where exists (select 1 from queued_job)
      `),
    ]);
    const result = queued.rows[0];
    if (!result) return reject('EMERGENCY_GRANT_OR_EVIDENCE_INVALID');
    setStage('notify_drill_queued');
    const { notifyBackupOperators } = await import('./notifications');
    await notifyBackupOperators({
      title: `Emergency drill queued ${result.reference}`,
      message: `Uji pemulihan emergency untuk insiden ${input.incident} telah diantrekan ke target terisolasi.`,
      actionUrl: '/dashboard/backup-recovery?tab=recovery',
      dedupeWindowMs: 24 * 60 * 60_000,
    });
    return { status: 'EMERGENCY_DRILL_QUEUED', drillId: result.id, reference: result.reference };
  }
  // Lock role, suspension, MFA, and session records before evaluating the transition.
  // Role changes take ordinary write locks on these tables, including bulk edits.
  const lockAuthorizationRows = () => db.execute(sql`lock table accounts, profiles, sessions, "twoFactor", users in share row exclusive mode`);
  const actor = sql`
    (select count(*) from profiles p join users u on u.id = p.user_id
      where p.account_type = 'SUPER_ADMIN' and u.suspended_at is null) = 1
    and exists (select 1 from sessions s join users u on u.id = s.user_id
      join profiles p on p.user_id = u.id join "twoFactor" m on m.user_id = u.id
      where s.id = ${sessionId}::uuid and u.id = ${operator}::uuid
      and s.expires_at > clock_timestamp() and u.suspended_at is null
      and p.account_type = 'SUPER_ADMIN' and u.two_factor_enabled and m.verified is true
      and (m.locked_until is null or m.locked_until <= clock_timestamp()))
  `;
  // Check the versions of both factors again under the same locks as the grant.
  const credentialStamp = sql`(select encode(sha256(convert_to(jsonb_build_array(a.password, m.id, m.updated_at)::text, 'UTF8')), 'hex')
    from accounts a join "twoFactor" m on m.user_id = a.user_id
    where a.user_id = ${operator}::uuid and a.provider_id = 'credential'
      and a.password is not null and m.verified is true limit 1)`;
  const eligible = sql`
    r.id = ${input.restoreId}::uuid and r.kind = 'PRODUCTION' and r.status = 'REQUESTED'
    and r.requested_by = ${operator}::uuid and r.target_identifier = ${policy.targetIdentifier}
    and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
      and fs.value::jsonb->>'active' = 'true'
      and fs.value::jsonb->>'generation' = ${String(freezeState.generation)}
      and fs.value::jsonb->>'requestId' = ${input.restoreId}::text
      and fs.value::jsonb->>'incident' = ${input.incident})
    and exists (select 1 from backup_jobs b where b.id = r.backup_job_id and b.id = ${source.id}::uuid
      and b.reference = ${source.reference} and b.manifest_checksum_sha256 = ${source.manifestChecksumSha256}
      and b.operation = 'BACKUP' and b.status = 'COMPLETED' and b.verification_status = 'VERIFIED'
      and b.deleted_at is null and not (coalesce(b.metadata, '{}'::jsonb) ? 'artifactDeletion'))
    and ${actor}
  `;

  const recipient = policy.recipient;
  async function notifyRecovery(inputEmail: Parameters<typeof sendEmailWithResult>[0]) {
    const delivery = await sendEmailWithResult(inputEmail);
    const recorded = await createAuditLog({
      action: delivery.accepted ? 'recovery.notification-email-accepted' : 'recovery.notification-email-failed',
      targetType: 'backup_restore',
      targetId: input.restoreId,
      userId: operator,
      meta: {
        emailSent: delivery.accepted,
        provider: delivery.provider,
        providerHttpStatus: delivery.httpStatus,
        providerMessageId: delivery.providerMessageId,
        failureCode: delivery.failureCode,
      },
    });
    if (!recorded) console.error('[recovery-email] audit pengiriman notifikasi tidak tersimpan.');
    return delivery.accepted;
  }

  async function notify(stage: string) {
    const message = `Insiden ${input.incident}, permintaan ${request.reference}, backup ${input.backup}. ${stage}`;
    const email = renderHaftaEmail({
      title: 'Pembaruan insiden pemulihan',
      paragraphs: [message],
      note: 'Pemberitahuan ini bukan konfirmasi bahwa pemulihan atau cutover produksi telah selesai.',
    });
    if (!await notifyRecovery({
      to: recipient,
      subject: 'Hafta · insiden pemulihan',
      template: { name: 'recoveryIncident', params: { INCIDENT_MESSAGE: message } },
      fallback: email,
    })) {
      return reject('EMERGENCY_NOTIFICATION_UNAVAILABLE', 503);
    }
  }

  if (input.action === 'ISSUE' || input.action === 'CLOSE') {
    // Check verified enrollment first: Better Auth's TOTP route also supports enrollment.
    const authenticated = await db.execute<{ stamp: string | null }>(sql`select ${credentialStamp} as stamp where ${actor}`);
    const stamp = authenticated.rows[0]?.stamp;
    if (!stamp) return reject('EMERGENCY_MFA_REQUIRED', 403);
    // A recently opened session may already have used a TOTP for login.
    if (Date.now() - new Date(session.session.createdAt).getTime() < 90_000) {
      return reject('EMERGENCY_WAIT_FOR_NEW_TOTP', 403);
    }
    const auth = getAuth();
    const proofStarted = Date.now();
    try {
      const password = await auth.api.verifyPassword({ headers, body: { password: input.password } });
      if (!password.status) return reject('EMERGENCY_STEP_UP_FAILED', 403);
      const totp = await auth.api.verifyTOTP({ headers, body: { code: input.code, trustDevice: false } });
      if (totp.user.id !== operator || totp.token !== session.session.token) return reject('EMERGENCY_STEP_UP_FAILED', 403);
    } catch {
      return reject('EMERGENCY_STEP_UP_FAILED', 403);
    }

    const fingerprint = createHmac('sha256', policy.secret).update(`break-glass:${operator}:${input.code}`).digest('hex');
    const otpScope = `backup-emergency-totp:${operator}`;
    const freshProof = sql`
      ${credentialStamp} = ${stamp}
      and clock_timestamp() < to_timestamp(${proofStarted / 1000}::double precision) + interval '90 seconds'
      and not exists (select 1 from verifications where identifier = ${otpScope} and value = ${fingerprint}
        and expires_at > clock_timestamp())
    `;
    const recordProof = sql`
      insert into verifications (identifier, value, expires_at)
      select ${otpScope}, ${fingerprint}, clock_timestamp() + interval '3 minutes' from changed
    `;
    if (input.action === 'CLOSE') {
      await notify('Pencatatan hasil manual diminta. Cocokkan dengan bukti di kanal insiden.');
      const [, , , closed] = await db.batch([
        lockAuthorizationRows(),
        db.execute(recoveryCoordinationLock),
        db.execute(sql`select pg_advisory_xact_lock(119049324, 3), pg_advisory_xact_lock(119049324, 2)`),
        db.execute(sql`
          with changed as (
            update backup_restores r set updated_at = now(), completed_at = now(),
              status = ${input.outcome === 'ABORTED' ? 'CANCELLED' : 'FAILED'}::backup_restore_status,
              result_summary = result_summary || jsonb_build_object('outcome', ${input.outcome}::text,
                'evidenceReference', ${input.outcomeEvidence}::text, 'closedBy', ${operator}::text)
            where r.id = ${input.restoreId}::uuid and r.kind = 'PRODUCTION' and r.status = 'APPROVED'
              and r.backup_job_id = ${source.id}::uuid and r.requested_by = ${operator}::uuid
              and r.result_summary->>'authorizationMode' = 'SINGLE_ADMIN_EMERGENCY'
              and r.result_summary->>'ownerApprovalDigest' = ${sha256(policy.ownerApproval)}
              and r.result_summary->>'canonicalTarget' = ${target.identity}
              and r.result_summary->>'manifest' = ${source.manifestChecksumSha256}
              and r.result_summary->>'incident' = ${input.incident}
              and r.result_summary->>'authorizedFreezeGeneration' = ${String(freezeState.generation)}
              and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
                and fs.value::jsonb->>'active' = 'true'
                and fs.value::jsonb->>'generation' = ${String(freezeState.generation)}
                and fs.value::jsonb->>'requestId' = ${input.restoreId}::text
                and fs.value::jsonb->>'incident' = ${input.incident})
              and ${actor} and ${freshProof}
            returning id, reference, result_summary
          ), replay_guard as (${recordProof}), audited as (
            insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
            select ${operator}::uuid, 'restore.emergency_outcome_recorded', 'backup_restore', id::text,
              jsonb_build_object('reference', reference, 'outcome', ${input.outcome}::text,
                'incident', ${input.incident}::text, 'evidenceReference', ${input.outcomeEvidence}::text)
            from changed
          )
          select reference from changed
        `),
      ]);
      if (!closed.rows.length) return reject('EMERGENCY_OUTCOME_CONFLICT');
      const { notifyBackupOperators } = await import('./notifications');
      await notifyBackupOperators({
        title: `Emergency request closed ${request.reference}`,
        message: `Permintaan insiden ${input.incident} ditutup dengan hasil ${input.outcome}; tidak ada cutover yang dijalankan.`,
        actionUrl: '/dashboard/backup-recovery?tab=recovery',
        dedupeWindowMs: 24 * 60 * 60_000,
      });
      return { status: 'MANUAL_OUTCOME_RECORDED', reference: request.reference };
    }
    const grantRenewal = input.action === 'ISSUE' && request.has_emergency_grant && request.grant_expired &&
      (await db.execute<{ verified: boolean }>(sql`
        select exists (select 1 from backup_jobs safety
          where safety.idempotency_key = 'recovery-safety:' || ${input.restoreId}::text
            and safety.operation = 'BACKUP' and safety.trigger = 'RECOVERY_SAFETY'
            and safety.status = 'COMPLETED' and safety.verification_status = 'VERIFIED'
            and safety.deleted_at is null and safety.metadata->>'incident' = ${input.incident}
            and safety.manifest_checksum_sha256 is not null) as verified
      `)).rows[0]?.verified === true;
    if (!grantRenewal) await notify('Verifikasi operator diterima. Otorisasi cutover belum diberikan.');
    const grant = randomBytes(32).toString('base64url');
    const [, , , issued] = await db.batch([
      lockAuthorizationRows(),
      db.execute(recoveryCoordinationLock),
      db.execute(sql`select pg_advisory_xact_lock(119049324, 3), pg_advisory_xact_lock(119049324, 2),
      pg_advisory_xact_lock(hashtextextended(${`backup-artifacts:${source.id}`}, 0))`),
      db.execute(sql`
        with changed as (
          update backup_restores r set updated_at = now(),
            result_summary = coalesce(r.result_summary, '{}'::jsonb) || jsonb_build_object('emergencyGrant',
              jsonb_build_object('digest', ${sha256(grant)}::text, 'operator', ${operator}::text,
                'session', ${sessionId}::text, 'manifest', ${source.manifestChecksumSha256}::text,
                'target', ${target.identity}::text, 'intent', ${intent}::text, 'ownerApprovalDigest', ${sha256(policy.ownerApproval)}::text,
                'credentialStamp', ${stamp}::text,
                'incident', ${input.incident}::text,
                'freezeGeneration', ${freezeState.generation}::int,
                'drillId', r.result_summary #>> '{emergencyGrant,drillId}',
                'drillQueuedAt', r.result_summary #>> '{emergencyGrant,drillQueuedAt}',
                'expiresAt', clock_timestamp() + interval '10 minutes'))
          where ${eligible}
            and ${freshProof}
            and not exists (select 1 from backup_jobs safety
              where safety.idempotency_key = 'recovery-safety:' || r.id::text and safety.metadata->>'incident' <> ${input.incident})
            and not exists (select 1 from backup_restores other where other.kind = 'PRODUCTION'
              and (other.status in ('APPROVED', 'RUNNING') or
                (other.id <> r.id and other.status = 'REQUESTED'
                  and (other.result_summary #>> '{emergencyGrant,expiresAt}')::timestamptz > clock_timestamp())))
          returning id, reference, result_summary #>> '{emergencyGrant,expiresAt}' as expires_at
        ), replay_guard as (${recordProof}), expired as (
          delete from verifications where identifier = ${otpScope} and expires_at <= clock_timestamp()
        ), safety as (
          insert into backup_jobs (id, reference, idempotency_key, type, operation, trigger, status,
            requested_by, max_retries, metadata)
          select ${randomUUID()}::uuid, ${generateBackupReference()}, 'recovery-safety:' || id::text,
            ${source.type}::backup_type, 'BACKUP', 'RECOVERY_SAFETY', 'QUEUED', ${operator}::uuid, 0,
            jsonb_build_object('emergencyRestoreId', id, 'incident', ${input.incident}::text,
              'freezeGeneration', ${freezeState.generation}::int)
          from changed on conflict (idempotency_key) do nothing
        ), audited as (
          insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
          select ${operator}::uuid, 'restore.emergency_step_up', 'backup_restore', id::text,
            jsonb_build_object('incident', ${input.incident}::text, 'ownerApprovalDigest', ${sha256(policy.ownerApproval)}::text,
              'reference', reference, 'backup', ${source.reference}::text) from changed
        )
          select id, expires_at from changed
      `),
    ]);
    if (!issued.rows.length) return reject('EMERGENCY_STEP_UP_CONFLICT');
    const { notifyBackupOperators } = await import('./notifications');
    await notifyBackupOperators({
      title: `Emergency safety backup queued ${request.reference}`,
      message: `Safety backup untuk insiden ${input.incident} telah diantrekan. Emergency Test Restore menunggu status VERIFIED.`,
      actionUrl: '/dashboard/backup-recovery?tab=recovery',
      dedupeWindowMs: 24 * 60 * 60_000,
    });
    return {
      grant,
      expiresAt: issued.rows[0]?.expires_at ?? null,
      status: grantRenewal ? 'EMERGENCY_GRANT_RENEWED' : 'SAFETY_BACKUP_QUEUED',
    };
  }

  await notify('Permintaan penggunaan otorisasi cutover diterima. Tunggu hasil verifikasi dan audit.');
  const [, , , completed] = await db.batch([
    lockAuthorizationRows(),
    db.execute(recoveryCoordinationLock),
    db.execute(sql`select pg_advisory_xact_lock(119049324, 3), pg_advisory_xact_lock(119049324, 2),
      pg_advisory_xact_lock(hashtextextended(${`backup-artifacts:${source.id}`}, 0))`),
    db.execute(sql`
      with changed as (
        update backup_restores r set updated_at = now(), status = 'APPROVED', approved_at = now(),
          result_summary = (coalesce(r.result_summary, '{}'::jsonb) - 'emergencyGrant') ||
            jsonb_build_object('authorizationMode', 'SINGLE_ADMIN_EMERGENCY', 'incident', ${input.incident}::text,
              'authorizedBy', ${operator}::text, 'ownerApprovalDigest', ${sha256(policy.ownerApproval)}::text,
              'authorizedFreezeGeneration', ${freezeState.generation}::int,
              'manifest', ${source.manifestChecksumSha256}::text, 'canonicalTarget', ${target.identity}::text,
              'estimatedDataLossMinutes', ${input.estimatedDataLossMinutes}::int, 'reason', ${input.reason}::text,
              'rollbackPlan', ${input.rollbackPlan}::text, 'verificationDrill', ${input.drillId}::text,
              'safetyBackup', (select safety.reference from backup_jobs safety where safety.idempotency_key = 'recovery-safety:' || r.id::text))
        where ${eligible}
          and r.result_summary #>> '{emergencyGrant,digest}' = ${sha256(input.grant)}
          and r.result_summary #>> '{emergencyGrant,drillId}' = ${input.drillId}
          and r.result_summary #>> '{emergencyGrant,intent}' = ${intent}
          and r.result_summary #>> '{emergencyGrant,operator}' = ${operator}
          and r.result_summary #>> '{emergencyGrant,session}' = ${sessionId}
          and r.result_summary #>> '{emergencyGrant,manifest}' = ${source.manifestChecksumSha256}
          and r.result_summary #>> '{emergencyGrant,target}' = ${target.identity}
          and r.result_summary #>> '{emergencyGrant,ownerApprovalDigest}' = ${sha256(policy.ownerApproval)}
          and r.result_summary #>> '{emergencyGrant,freezeGeneration}' = ${String(freezeState.generation)}
          and exists (select 1 from app_settings fs where fs.key = 'recovery_write_freeze_state'
            and fs.value::jsonb->>'active' = 'true'
            and fs.value::jsonb->>'generation' = ${String(freezeState.generation)}
            and fs.value::jsonb->>'requestId' = ${input.restoreId}::text
            and fs.value::jsonb->>'incident' = ${input.incident})
          and r.result_summary #>> '{emergencyGrant,credentialStamp}' = ${credentialStamp}
          and (r.result_summary #>> '{emergencyGrant,expiresAt}')::timestamptz > clock_timestamp()
          and not exists (select 1 from backup_restores other where other.id <> r.id and other.kind = 'PRODUCTION'
            and other.status in ('APPROVED', 'RUNNING'))
          and exists (select 1 from backup_jobs safety where safety.idempotency_key = 'recovery-safety:' || r.id::text
            and safety.operation = 'BACKUP' and safety.trigger = 'RECOVERY_SAFETY' and safety.type = ${source.type}::backup_type
            and safety.status = 'COMPLETED' and safety.verification_status = 'VERIFIED' and safety.deleted_at is null
            and safety.metadata->>'incident' = ${input.incident}
            and safety.manifest_checksum_sha256 is not null and safety.recovery_point_at >= r.requested_at
            and not (coalesce(safety.metadata, '{}'::jsonb) ? 'artifactDeletion'))
          and exists (select 1 from backup_restores drill where drill.id = ${input.drillId}::uuid
            and drill.kind = 'TEST' and drill.status = 'COMPLETED' and drill.backup_job_id = r.backup_job_id
            and drill.target_identifier = ${target.identity} and drill.completed_at >= r.requested_at
            and drill.result_summary->>'candidateManifestChecksum' = ${source.manifestChecksumSha256}
            and (${source.type === 'DOCUMENTS'} or drill.result_summary #>> '{components,database,snapshotEquivalenceVerified}' = 'true')
            and (${source.type === 'DATABASE'} or (drill.result_summary #>> '{components,documents,checksumVerified}' = 'true'
              and drill.result_summary #>> '{components,documents,bytesVerified}' = 'true'
              and drill.result_summary #>> '{components,documents,objectMetadataVerified}' = 'true'
              and drill.result_summary #>> '{components,documents,originalMimeFidelity}' = 'true'
              and drill.result_summary #>> '{components,documents,complete}' = 'true'))
            and (${source.type !== 'FULL_SYSTEM'} or drill.result_summary #>> '{components,references,missingCount}' = '0')
            and not exists (select 1 from backup_restores other where other.kind = 'TEST' and other.id <> drill.id
              and string_to_array(other.target_identifier, ' + ') && string_to_array(drill.target_identifier, ' + ')
              and (other.status in ('REQUESTED', 'RUNNING') or other.started_at >= drill.completed_at)))
        returning id, reference, result_summary
      ), audited as (
        insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
        select ${operator}::uuid, 'restore.emergency_authorized', 'backup_restore', id::text,
          (result_summary - 'requestKey') || jsonb_build_object('reference', reference, 'backup', ${source.reference}::text)
        from changed
      )
      select reference from changed
    `),
  ]);
  if (!completed.rows.length) return reject('EMERGENCY_GRANT_OR_EVIDENCE_INVALID');
  const message = `Insiden ${input.incident}. Otorisasi manual ${request.reference} tercatat. Verifikasi cutover tetap wajib.`;
  const email = renderHaftaEmail({
    title: 'Otorisasi pemulihan tercatat',
    paragraphs: [message],
    note: 'Pencatatan otorisasi tidak mengeksekusi atau mengonfirmasi cutover produksi.',
  });
  const notified = await notifyRecovery({
    to: recipient,
    subject: 'Hafta · otorisasi pemulihan tercatat',
    template: { name: 'recoveryAuthorized', params: { AUTHORIZATION_MESSAGE: message } },
    fallback: email,
  });
  return { status: 'AUTHORIZED_MANUAL_CUTOVER_ONLY', reference: request.reference,
    securityNotification: notified ? 'ACCEPTED' : 'MANUAL_NOTIFICATION_REQUIRED' };
}

/** Unexpected failures get a correlation ID and sanitized stage diagnostics. */
export async function handleEmergencyRecovery(raw: unknown, headers: Headers) {
  let stage = 'request_received';
  const requestedAction = raw && typeof raw === 'object' && 'action' in raw &&
    ['ACTIVATE_FREEZE', 'RELEASE_FREEZE', 'ISSUE', 'QUEUE_DRILL', 'CONSUME', 'CLOSE'].includes(String((raw as { action: unknown }).action))
    ? String((raw as { action: unknown }).action) : 'UNKNOWN';
  try {
    return await handleEmergencyRecoveryInternal(raw, headers, (nextStage) => { stage = nextStage; });
  } catch (error) {
    if (error instanceof EmergencyRecoveryError || error instanceof TestRestoreTargetError) {
      const status = error instanceof EmergencyRecoveryError ? error.status : 503;
      if (status >= 500) {
        console.error(JSON.stringify({
          event: 'backup.emergency.expected_failure',
          action: requestedAction,
          stage,
          errorCode: error.code,
        }));
      }
      throw error;
    }
    const diagnosticReference = randomUUID();
    const candidateCode = error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code) : '';
    const safeCode = /^[A-Z0-9_]{3,16}$/.test(candidateCode) ? candidateCode : undefined;
    const candidatePosition = error && typeof error === 'object' && 'position' in error
      ? Number((error as { position: unknown }).position) : NaN;
    console.error(JSON.stringify({
      event: 'backup.emergency.unexpected_failure',
      action: requestedAction,
      stage,
      errorType: error instanceof Error && ['Error', 'NeonDbError', 'PostgresError'].includes(error.name)
        ? error.name : 'UnknownError',
      ...(safeCode ? { errorCode: safeCode } : {}),
      ...(Number.isSafeInteger(candidatePosition) && candidatePosition > 0 ? { errorPosition: candidatePosition } : {}),
      diagnosticReference,
    }));
    throw new EmergencyRecoveryError('EMERGENCY_UNAVAILABLE', 503, diagnosticReference);
  }
}
