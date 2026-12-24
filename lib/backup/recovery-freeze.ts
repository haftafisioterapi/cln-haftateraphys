import { createHmac, createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db';
import { getAuth } from '@/lib/auth';
import { requireSession } from '@/lib/auth/require-session';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';
import { consumeRateLimit } from '@/lib/security/rate-limit';
import { notifyBackupOperators } from './notifications';
import { getBackupJob } from './jobs';
import { inspectRecoverySource } from './restore';
import { getEmergencyRecoveryPolicy } from './emergency';
import { BACKUP_RPO_HOURS, resolveTestRestoreTargets } from './config';
import { evaluateRecoveryPointRpo } from './readiness';
import { getRecoveryFreezeState, isRecoveryWriteFrozen } from '@/lib/maintenance';
import { getRecoveryQuarantineState } from './recovery-quarantine';
import { recoveryCoordinationLock } from './recovery-coordination';

const inputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACTIVATE'), requestId: z.uuid(), incident: z.string().regex(/^[A-Za-z0-9-]{8,80}$/), reason: z.string().trim().min(20).max(1000), acceptRpoException: z.boolean().optional().default(false), password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/) }),
  z.object({ action: z.literal('RELEASE'), requestId: z.uuid(), incident: z.string().regex(/^[A-Za-z0-9-]{8,80}$/), reason: z.string().trim().min(20).max(1000), password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/) }),
]);

export class RecoveryFreezeError extends Error {
  constructor(readonly code: string, readonly status = 409) { super(code); }
}
const reject = (code: string, status = 409): never => { throw new RecoveryFreezeError(code, status); };

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export async function transitionRecoveryFreeze(raw: unknown, headers: Headers) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return reject('RECOVERY_FREEZE_INVALID_INPUT', 400);
  const input = parsed.data;
  const policy = getEmergencyRecoveryPolicy();
  if (!policy) return reject('RECOVERY_FREEZE_POLICY_DISABLED', 403);
  if (input.action === 'RELEASE' && isRecoveryWriteFrozen()) return reject('RECOVERY_FREEZE_OVERRIDE_ACTIVE', 409);

  const quarantine = await getRecoveryQuarantineState();
  if (quarantine.status !== 'DISABLED') return reject('RECOVERY_QUARANTINE_ACTIVE', 503);
  const quarantineGenerationFloor = quarantine.generation;

  const state = await getRecoveryFreezeState();
  if (state.status === 'UNAVAILABLE') return reject('RECOVERY_FREEZE_STATE_UNAVAILABLE', 503);
  if (input.action === 'ACTIVATE' && state.status === 'ACTIVE') return reject('RECOVERY_FREEZE_ALREADY_ACTIVE');
  if (input.action === 'RELEASE' && (state.status !== 'ACTIVE' ||
    state.record.requestId !== input.requestId || state.record.incident !== input.incident)) {
    return reject('RECOVERY_FREEZE_BINDING_MISMATCH');
  }

  const { session, role } = await requireSession();
  if (role !== 'SUPER_ADMIN' || !hasPermission(role, PERMISSIONS.BACKUP_RESTORE_PRODUCTION)) {
    return reject('RECOVERY_FREEZE_FORBIDDEN', 403);
  }
  const operator = session.user.id;
  const sessionId = session.session.id;
  const limited = await consumeRateLimit(`user:${operator}:recovery-freeze`, { limit: 4, windowMs: 60_000 });
  if (!limited.allowed) return reject('RECOVERY_FREEZE_RATE_LIMITED', 429);

  const db = getDb();
  const active = await db.execute<{ count: number }>(sql`
    select count(*)::int as count from profiles p join users u on u.id = p.user_id
    where p.account_type = 'SUPER_ADMIN' and u.suspended_at is null
  `);
  if (active.rows[0]?.count !== 1) return reject('RECOVERY_FREEZE_REQUIRES_ONE_ACTIVE_ADMIN', 403);

  let backupId: string;
  let backupReference: string;
  let manifestChecksum: string;
  let target: string;
  let rpoEvidence: ReturnType<typeof evaluateRecoveryPointRpo> | null = null;
  if (input.action === 'ACTIVATE') {
    const targetInfo = resolveTestRestoreTargets('FULL_SYSTEM');
    if (targetInfo.identity !== policy.target) return reject('RECOVERY_FREEZE_TARGET_MISMATCH');
    const selected = await db.execute<{ backup_id: string; reference: string; requested_by: string }>(sql`
      select r.backup_job_id as backup_id, b.reference, r.requested_by
      from backup_restores r join backup_jobs b on b.id = r.backup_job_id
      where r.id = ${input.requestId}::uuid and r.kind = 'PRODUCTION' and r.status = 'REQUESTED'
        and r.requested_by = ${operator}::uuid and r.target_identifier = ${policy.targetIdentifier}
        and b.operation = 'BACKUP' and b.type = 'FULL_SYSTEM' and b.status = 'COMPLETED'
        and b.verification_status = 'VERIFIED' and b.manifest_checksum_sha256 is not null
        and b.deleted_at is null and not (coalesce(b.metadata, '{}'::jsonb) ? 'artifactDeletion')
    `);
    const request = selected.rows[0];
    if (!request) return reject('RECOVERY_FREEZE_REQUEST_INELIGIBLE');
    const source = await getBackupJob(request.backup_id);
    if (!source || source.reference !== request.reference || !source.manifestChecksumSha256) return reject('RECOVERY_FREEZE_BACKUP_INVALID');
    const evidence = await inspectRecoverySource(source);
    if (evidence.code !== 'AVAILABLE' || !evidence.hasSnapshotFingerprint) return reject('RECOVERY_FREEZE_BACKUP_UNVERIFIABLE');
    rpoEvidence = evaluateRecoveryPointRpo({ recoveryPointAt: evidence.recoveryPointAt, now: new Date(),
      rpoHours: BACKUP_RPO_HOURS, acceptEmergencyException: input.acceptRpoException });
    if (!rpoEvidence.eligible) return reject(rpoEvidence.code === 'RECOVERY_POINT_FUTURE'
      ? 'RECOVERY_FREEZE_RPO_TIMESTAMP_INVALID' : rpoEvidence.code === 'RECOVERY_POINT_MISSING'
        ? 'RECOVERY_FREEZE_RECOVERY_POINT_MISSING' : 'RECOVERY_FREEZE_RPO_EXCEEDED');
    backupId = source.id;
    backupReference = source.reference;
    manifestChecksum = source.manifestChecksumSha256;
    target = targetInfo.identity;
  } else {
    backupId = state.status === 'ACTIVE' ? state.record.backupId : '';
    backupReference = state.status === 'ACTIVE' ? state.record.backupReference : '';
    manifestChecksum = state.status === 'ACTIVE' ? state.record.manifestChecksum : '';
    target = state.status === 'ACTIVE' ? state.record.target : '';
  }

  const proofStarted = Date.now();
  const proof = await verifyStepUp({ headers, password: input.password, code: input.code, operator, sessionId, sessionCreatedAt: session.session.createdAt, secret: policy.secret });
  if (!proof) return reject('RECOVERY_FREEZE_STEP_UP_FAILED', 403);
  const otpFingerprint = createHmac('sha256', policy.secret).update(`recovery-freeze:${operator}:${input.code}`).digest('hex');
  const otpScope = `recovery-freeze-totp:${operator}`;
  const credentialStamp = await db.execute<{ stamp: string | null }>(sql`
    select encode(sha256(convert_to(jsonb_build_array(a.password, m.id, m.updated_at)::text, 'UTF8')), 'hex') as stamp
    from accounts a join "twoFactor" m on m.user_id = a.user_id
    where a.user_id = ${operator}::uuid and a.provider_id = 'credential' and a.password is not null and m.verified is true
    limit 1
  `);
  const stamp = credentialStamp.rows[0]?.stamp;
  if (!stamp) return reject('RECOVERY_FREEZE_STEP_UP_FAILED', 403);

  const actor = sql`
    (select count(*) from profiles p join users u on u.id = p.user_id
      where p.account_type = 'SUPER_ADMIN' and u.suspended_at is null) = 1
    and exists (select 1 from sessions s join users u on u.id = s.user_id
      join profiles p on p.user_id = u.id join "twoFactor" m on m.user_id = u.id
      where s.id = ${sessionId}::uuid and u.id = ${operator}::uuid and s.expires_at > clock_timestamp()
        and u.suspended_at is null and p.account_type = 'SUPER_ADMIN' and u.two_factor_enabled and m.verified is true
        and (m.locked_until is null or m.locked_until <= clock_timestamp()))
  `;
  const freshProof = sql`
    ${actor}
    and (select encode(sha256(convert_to(jsonb_build_array(a.password, m.id, m.updated_at)::text, 'UTF8')), 'hex')
      from accounts a join "twoFactor" m on m.user_id = a.user_id
      where a.user_id = ${operator}::uuid and a.provider_id = 'credential' and a.password is not null
        and m.verified is true limit 1) = ${stamp}
    and clock_timestamp() < to_timestamp(${proofStarted / 1000}::double precision) + interval '90 seconds'
    and not exists (select 1 from verifications where identifier = ${otpScope} and value = ${otpFingerprint}
      and expires_at > clock_timestamp())
  `;
  const recordProof = sql`
    insert into verifications (identifier, value, expires_at)
    select ${otpScope}, ${otpFingerprint}, clock_timestamp() + interval '3 minutes' from changed
  `;

  const baseRecord = JSON.stringify({
    version: 1, active: true, generation: 0, requestId: input.requestId, incident: input.incident,
    reason: input.reason, backupId, backupReference, manifestChecksum, target,
    rpoException: rpoEvidence?.code === 'EMERGENCY_RPO_EXCEPTION',
    recoveryPointAgeHours: rpoEvidence?.ageHours ?? null,
    activatedBy: operator, activatedAt: new Date().toISOString(),
  });
  const action = input.action;
  const transition = action === 'ACTIVATE' ? db.execute(sql`
    with changed as (
      insert into app_settings (key, value, updated_by, updated_at)
      select 'recovery_write_freeze_state', jsonb_set(jsonb_set(${baseRecord}::jsonb, '{generation}',
        to_jsonb(greatest(
          coalesce((select (value::jsonb->>'generation')::int from app_settings where key = 'recovery_write_freeze_state'), 0),
          coalesce((select (value::jsonb->>'generation')::int from app_settings where key = 'recovery_quarantine_state'), 0),
          ${quarantineGenerationFloor}
        ) + 1)),
        '{activatedAt}', to_jsonb(clock_timestamp()::text))::text,
        ${operator}::uuid, clock_timestamp()
      where ${freshProof}
        and exists (select 1 from backup_restores r join backup_jobs b on b.id = r.backup_job_id
          where r.id = ${input.requestId}::uuid and r.kind = 'PRODUCTION' and r.status = 'REQUESTED'
            and r.requested_by = ${operator}::uuid and r.target_identifier = ${policy.targetIdentifier}
            and b.id = ${backupId}::uuid and b.reference = ${backupReference}
            and b.manifest_checksum_sha256 = ${manifestChecksum} and b.status = 'COMPLETED'
            and b.verification_status = 'VERIFIED' and b.deleted_at is null)
      on conflict (key) do update set
        value = jsonb_set(jsonb_set(${baseRecord}::jsonb, '{generation}', to_jsonb(greatest(
          coalesce((app_settings.value::jsonb->>'generation')::int, 0),
          coalesce((select (value::jsonb->>'generation')::int from app_settings where key = 'recovery_quarantine_state'), 0),
          ${quarantineGenerationFloor}
        ) + 1)),
          '{activatedAt}', to_jsonb(clock_timestamp()::text))::text,
        updated_by = ${operator}::uuid, updated_at = clock_timestamp()
      where coalesce((app_settings.value::jsonb->>'active')::boolean, false) is false
        and ${freshProof}
        and exists (select 1 from backup_restores r join backup_jobs b on b.id = r.backup_job_id
          where r.id = ${input.requestId}::uuid and r.kind = 'PRODUCTION' and r.status = 'REQUESTED'
            and r.requested_by = ${operator}::uuid and r.target_identifier = ${policy.targetIdentifier}
            and b.id = ${backupId}::uuid and b.reference = ${backupReference}
            and b.manifest_checksum_sha256 = ${manifestChecksum} and b.status = 'COMPLETED'
            and b.verification_status = 'VERIFIED' and b.deleted_at is null)
      returning value
    ), replay_guard as (${recordProof}), audited as (
      insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
      select ${operator}::uuid, 'recovery.write_freeze_activated', 'backup_restore', ${input.requestId}::text,
        jsonb_build_object('incident', ${input.incident}::text, 'generation', value::jsonb->>'generation',
          'reason', ${input.reason}::text, 'backupReference', ${backupReference}::text,
          'manifestChecksum', ${manifestChecksum}::text, 'target', ${target}::text,
          'rpoException', ${rpoEvidence?.code === 'EMERGENCY_RPO_EXCEPTION'},
          'recoveryPointAgeHours', ${rpoEvidence?.ageHours ?? null}) from changed
    ) select value from changed
  `) : db.execute(sql`
    with changed as (
      update app_settings set
        value = jsonb_set(jsonb_set(value::jsonb || jsonb_build_object('releasedBy', ${operator}::text,
          'releasedAt', clock_timestamp(), 'releaseReason', ${input.reason}::text), '{active}', 'false'::jsonb),
          '{generation}', to_jsonb(greatest(
            (value::jsonb->>'generation')::int,
            coalesce((select (q.value::jsonb->>'generation')::int from app_settings q where q.key = 'recovery_quarantine_state'), 0),
            ${quarantineGenerationFloor}
          ) + 1))::text,
        updated_by = ${operator}::uuid, updated_at = clock_timestamp()
      where key = 'recovery_write_freeze_state' and value::jsonb->>'active' = 'true'
        and value::jsonb->>'requestId' = ${input.requestId}
        and value::jsonb->>'incident' = ${input.incident}
        and ${freshProof}
        and exists (select 1 from backup_restores r where r.id = ${input.requestId}::uuid
          and r.kind = 'PRODUCTION' and r.status in ('CANCELLED', 'FAILED')
          and r.result_summary->>'outcome' in ('ABORTED', 'ROLLED_BACK'))
      returning value
    ), replay_guard as (${recordProof}), audited as (
      insert into audit_logs (actor_user_id, action, target_type, target_id, meta)
      select ${operator}::uuid, 'recovery.write_freeze_released', 'backup_restore', ${input.requestId}::text,
        jsonb_build_object('incident', ${input.incident}::text, 'generation', value::jsonb->>'generation',
          'reason', ${input.reason}::text) from changed
    ) select value from changed
  `);

  const [, , result] = await db.batch([
    db.execute(sql`lock table accounts, profiles, sessions, "twoFactor", users in share row exclusive mode`),
    db.execute(recoveryCoordinationLock),
    transition,
  ]);
  if (!result.rows.length) return reject('RECOVERY_FREEZE_TRANSITION_CONFLICT');
  await notifyBackupOperators({
    title: input.action === 'ACTIVATE' ? `Write Freeze activated ${input.incident}` : `Write Freeze released ${input.incident}`,
    message: input.action === 'ACTIVATE'
      ? `Write Freeze generasi baru aktif untuk permintaan pemulihan ${input.requestId}.`
      : `Write Freeze generasi baru dilepas setelah permintaan ${input.requestId} ditutup tanpa cutover.`,
    actionUrl: '/dashboard/backup-recovery?tab=recovery',
    dedupeWindowMs: 24 * 60 * 60_000,
  });
  return { status: input.action === 'ACTIVATE' ? 'FREEZE_ACTIVE' : 'FREEZE_RELEASED' };
}

async function verifyStepUp(input: {
  headers: Headers; password: string; code: string; operator: string; sessionId: string; sessionCreatedAt: Date; secret: string;
}): Promise<boolean> {
  if (Date.now() - new Date(input.sessionCreatedAt).getTime() < 90_000) return false;
  try {
    const auth = getAuth();
    const password = await auth.api.verifyPassword({ headers: input.headers, body: { password: input.password } });
    if (!password.status) return false;
    const totp = await auth.api.verifyTOTP({ headers: input.headers, body: { code: input.code, trustDevice: false } });
    const current = await auth.api.getSession({ headers: input.headers });
    return totp.user.id === input.operator && current?.session.id === input.sessionId &&
      current.session.token === totp.token;
  } catch {
    return false;
  }
}
