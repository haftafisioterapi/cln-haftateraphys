import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAllowedDuringRecoveryFreeze } from '@/lib/maintenance';
import { restoreRequestSchema } from '@/lib/validators/backup';

const fixture = vi.hoisted(() => ({
  operator: '44444444-4444-4444-8444-444444444444',
  session: '55555555-5555-4555-8555-555555555555',
  restore: '66666666-6666-4666-8666-666666666666',
  backup: '77777777-7777-4777-8777-777777777777',
  drill: '88888888-8888-4888-8888-888888888888',
  freezeActive: true,
  role: 'SUPER_ADMIN',
  target: 'ep-fresh.us-east-2.aws.neon.tech:5432/isolated',
  stamp: 'abc',
  sessionToken: 'synthetic-session',
  password: vi.fn(async () => ({ status: true })),
  totp: vi.fn(async function () {
    return { user: { id: fixture.operator }, token: fixture.sessionToken };
  }),
  send: vi.fn(async () => true),
  audit: vi.fn(async () => true),
  verifyStorage: vi.fn(async () => {}),
  execute: vi.fn(),
  batch: vi.fn(),
}));

vi.mock('@/db', () => ({ getDb: () => ({ execute: fixture.execute, batch: fixture.batch }) }));
vi.mock('@/lib/auth/require-session', () => ({
  requireSession: async () => ({
    role: fixture.role,
    session: {
      session: { id: fixture.session, token: fixture.sessionToken, createdAt: new Date(Date.now() - 120_000) },
      user: { id: fixture.operator, email: 'operator@example.test' },
    },
  }),
}));
vi.mock('@/lib/auth', () => ({
  getAuth: () => ({ api: {
    verifyPassword: fixture.password,
    verifyTOTP: fixture.totp,
    getSession: async () => ({ session: { id: fixture.session, token: fixture.sessionToken } }),
  } }),
}));
vi.mock('@/lib/email/send-email', () => ({ isEmailConfigured: () => true, sendEmail: fixture.send }));
vi.mock('@/lib/audit', () => ({ createAuditLog: fixture.audit }));
vi.mock('@/lib/security/rate-limit', () => ({ consumeRateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/backup/notifications', () => ({ notifyBackupOperators: vi.fn(async () => ({ sent: 0, deduped: 0 })) }));
vi.mock('@/lib/maintenance', () => ({
  isAllowedDuringRecoveryFreeze: (path: string, method: string) => method === 'POST'
    ? ['/api/backup/emergency', '/api/backup/worker', '/api/backup/recovery-freeze', '/api/auth/sign-in/email', '/api/auth/two-factor/verify-totp'].includes(path)
    : method === 'GET' && path === '/dashboard/backup-recovery',
  isRecoveryWriteFrozen: () => false,
  getRecoveryFreezeState: async () => fixture.freezeActive ? ({
    status: 'ACTIVE', generation: 7,
    record: { version: 1, active: true, generation: 7, requestId: fixture.restore,
      incident: 'INC-20261213', reason: 'Synthetic freeze reason for testing only.',
      backupId: fixture.backup, backupReference: 'BKP-20261213-BAGTGR',
      manifestChecksum: 'a'.repeat(64), target: fixture.target,
      activatedBy: fixture.operator, activatedAt: new Date(0).toISOString() },
  }) : ({ status: 'DISABLED', generation: 0, record: null }),
}));
vi.mock('@/lib/backup/config', () => ({
  TestRestoreTargetError: class TestRestoreTargetError extends Error { code = 'RESTORE_TARGET_INVALID'; },
  getProductionRecoveryPolicy: () => 'DUAL_APPROVAL',
  resolveTestRestoreTargets: () => ({ identity: fixture.target, databaseUrl: 'postgres://sandbox.invalid/db', documents: null }),
  verifyTestRestoreR2Access: fixture.verifyStorage,
}));
vi.mock('@/lib/backup/jobs', () => ({
  getBackupJob: async () => ({ id: fixture.backup, reference: 'BKP-20261213-BAGTGR', type: 'DATABASE', manifestChecksumSha256: 'a'.repeat(64) }),
}));
vi.mock('@/lib/backup/restore', () => ({
  inspectRecoverySource: async () => ({ code: 'AVAILABLE', hasSnapshotFingerprint: true }),
}));

import { getEmergencyRecoveryPolicy, handleEmergencyRecovery } from '@/lib/backup/emergency';
import { transitionRecoveryFreeze } from '@/lib/backup/recovery-freeze';
import { projectRecoveryResultSummary } from '@/server/queries/backup';

const input = {
  action: 'ISSUE', restoreId: fixture.restore, backup: 'BKP-20261213-BAGTGR', target: fixture.target,
  rollbackPlan: 'Pulihkan konfigurasi asli selama write freeze.', reason: 'Gangguan data pada layanan utama.',
  estimatedDataLossMinutes: 45, incident: 'INC-20261213', password: 'synthetic-password', code: '123456',
};
const headers = new Headers();
const fingerprint = 'a'.repeat(64);

beforeEach(() => {
  vi.stubEnv('BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED', 'true');
  vi.stubEnv('RECOVERY_WRITE_FREEZE', 'true');
  vi.stubEnv('BACKUP_EMERGENCY_OWNER_APPROVAL', 'OWNER-20261213');
  vi.stubEnv('BACKUP_EMERGENCY_TARGET', fixture.target);
  vi.stubEnv('BACKUP_EMERGENCY_TARGET_IDENTIFIER', 'emergency-drill-sandbox');
  vi.stubEnv('BACKUP_EMERGENCY_TARGET_LABEL', 'Emergency Drill Sandbox + isolated target');
  vi.stubEnv('BACKUP_EMERGENCY_INCIDENT_EMAIL', 'security@example.test');
  vi.stubEnv('BETTER_AUTH_SECRET', 'synthetic-secret-for-testing-only-00000');
  fixture.role = 'SUPER_ADMIN';
  fixture.freezeActive = true;
  fixture.session = '55555555-5555-4555-8555-555555555555';
  vi.clearAllMocks();
  fixture.password.mockReset().mockResolvedValue({ status: true });
  fixture.totp.mockReset().mockResolvedValue({ user: { id: fixture.operator }, token: fixture.sessionToken });
  fixture.execute.mockReset();
  fixture.batch.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

describe('emergency recovery entry policy', () => {
  it('accepts the sandbox identifier and rejects a human-readable target label as an identifier', () => {
    const base = { backupJobId: fixture.backup, kind: 'PRODUCTION' as const,
      reason: 'Synthetic emergency drill request reason.', idempotencyKey: 'synthetic-idempotency-key-0001' };
    expect(restoreRequestSchema.safeParse({ ...base, targetIdentifier: 'emergency-drill-sandbox' }).success).toBe(true);
    expect(restoreRequestSchema.safeParse({ ...base,
      targetIdentifier: 'Emergency Drill Sandbox - hafta-emergency-drill + haftafisio-emergency-drill' }).success).toBe(false);
  });

  it('defaults off and needs explicit owner authorization', () => {
    vi.stubEnv('BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED', undefined);
    expect(getEmergencyRecoveryPolicy()).toBeNull();
    vi.stubEnv('BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED', 'true');
    vi.stubEnv('BACKUP_EMERGENCY_OWNER_APPROVAL', '');
    expect(getEmergencyRecoveryPolicy()).toBeNull();
  });

  it('keeps the canonical target identifier separate from its human-readable label', () => {
    expect(getEmergencyRecoveryPolicy()).toMatchObject({
      targetIdentifier: 'emergency-drill-sandbox',
      targetLabel: 'Emergency Drill Sandbox + isolated target',
      target: fixture.target,
    });
    vi.stubEnv('BACKUP_EMERGENCY_TARGET_IDENTIFIER', 'Emergency Drill + Target');
    expect(getEmergencyRecoveryPolicy()).toBeNull();
  });

  it('blocks users without production recovery permission before touching the database', async () => {
    fixture.role = 'ADMIN';
    await expect(handleEmergencyRecovery(input, headers)).rejects.toMatchObject({ code: 'EMERGENCY_FORBIDDEN' });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('preserves independent approval for multiple active Super Admins', async () => {
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 2 }] });
    await expect(handleEmergencyRecovery(input, headers)).rejects.toMatchObject({ code: 'EMERGENCY_REQUIRES_ONE_ACTIVE_ADMIN' });
    expect(fixture.password).not.toHaveBeenCalled();
  });

  it('requires explicit canonical target confirmation and freeze', async () => {
    vi.stubEnv('RECOVERY_WRITE_FREEZE', 'false');
    fixture.freezeActive = false;
    await expect(handleEmergencyRecovery(input, headers)).rejects.toMatchObject({ code: 'EMERGENCY_WRITE_FREEZE_REQUIRED' });
    vi.stubEnv('RECOVERY_WRITE_FREEZE', 'true');
    fixture.freezeActive = true;
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-20261213-FRESH' }] });
    await expect(handleEmergencyRecovery({ ...input, target: 'other-target' }, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_TARGET_MISMATCH' });
    const selectedRequestQuery = dialect.sqlToQuery(fixture.execute.mock.calls[1]?.[0] as SQL);
    expect(selectedRequestQuery.params).toContain('emergency-drill-sandbox');
    expect(selectedRequestQuery.params).not.toContain('Emergency Drill Sandbox + isolated target');
  });

  it('rejects invalid password or invalid MFA before issuing grants', async () => {
    const dbChecks = () => fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-20261213-FRESH' }] })
      .mockResolvedValueOnce({ rows: [{ stamp: fixture.stamp }] });
    dbChecks();
    fixture.password.mockRejectedValueOnce(new Error('invalid'));
    await expect(handleEmergencyRecovery(input, headers)).rejects.toMatchObject({ code: 'EMERGENCY_STEP_UP_FAILED' });
    expect(fixture.totp).not.toHaveBeenCalled();
    dbChecks();
    fixture.totp.mockRejectedValueOnce(new Error('invalid'));
    await expect(handleEmergencyRecovery(input, headers)).rejects.toMatchObject({ code: 'EMERGENCY_STEP_UP_FAILED' });
    expect(fixture.batch).not.toHaveBeenCalled();
    expect(fixture.send).not.toHaveBeenCalled();
  });

  it('returns the grant expiry produced by the database to the UI', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-20261213-FRESH', has_emergency_grant: false }] })
      .mockResolvedValueOnce({ rows: [{ stamp: fixture.stamp }] });
    fixture.batch.mockResolvedValueOnce([{}, {}, {}, { rows: [{ id: fixture.restore, expires_at: expiresAt }] }]);
    const result = await handleEmergencyRecovery(input, headers);
    expect(result).toMatchObject({ status: 'SAFETY_BACKUP_QUEUED', expiresAt });
    expect(fixture.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: 'recovery.notification-email-accepted',
      targetType: 'backup_restore',
      targetId: fixture.restore,
      meta: { emailSent: true },
      userId: fixture.operator,
    }));
  });

  it('does not record provider acceptance when an emergency email send fails', async () => {
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-20261213-FRESH', has_emergency_grant: false }] })
      .mockResolvedValueOnce({ rows: [{ stamp: fixture.stamp }] });
    fixture.batch.mockResolvedValueOnce([{}, {}, {}, { rows: [{ id: fixture.restore, expires_at: new Date().toISOString() }] }]);
    fixture.send.mockResolvedValueOnce(false);

    await expect(handleEmergencyRecovery(input, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_NOTIFICATION_UNAVAILABLE' });
    expect(fixture.audit).not.toHaveBeenCalled();
  });

  it('does not change a completed recovery operation when supplemental email audit fails', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-20261213-FRESH', has_emergency_grant: false }] })
      .mockResolvedValueOnce({ rows: [{ stamp: fixture.stamp }] });
    fixture.batch.mockResolvedValueOnce([{}, {}, {}, { rows: [{ id: fixture.restore, expires_at: expiresAt }] }]);
    fixture.audit.mockRejectedValueOnce(new Error('synthetic audit storage failure'));

    await expect(handleEmergencyRecovery(input, headers))
      .resolves.toMatchObject({ status: 'SAFETY_BACKUP_QUEUED', expiresAt });
  });

  it('renews an expired grant after the verified safety backup without repeating the incident email', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-20261213-FRESH', has_emergency_grant: true, grant_expired: true }] })
      .mockResolvedValueOnce({ rows: [{ stamp: fixture.stamp }] })
      .mockResolvedValueOnce({ rows: [{ verified: true }] });
    fixture.batch.mockResolvedValueOnce([{}, {}, {}, { rows: [{ id: fixture.restore, expires_at: expiresAt }] }]);
    const result = await handleEmergencyRecovery(input, headers);
    expect(result).toMatchObject({ status: 'EMERGENCY_GRANT_RENEWED', expiresAt });
    expect(fixture.send).not.toHaveBeenCalled();
    const statements = fixture.execute.mock.calls.map(([statement]) => dialect.sqlToQuery(statement as SQL).sql);
    expect(statements.some((statement) => statement.includes('on conflict (idempotency_key) do nothing'))).toBe(true);
  });

  it('blocks ordinary server actions, APIs and both cron paths during write freeze', () => {
    expect(isAllowedDuringRecoveryFreeze('/dashboard/backup-recovery', 'POST')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/dashboard/backup-recovery', 'GET')).toBe(true);
    expect(isAllowedDuringRecoveryFreeze('/dashboard/backup-recovery/schedules', 'GET')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/dashboard/backup-recovery', 'PATCH')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/api/notifications', 'PATCH')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/api/cron/backup-scheduler', 'GET')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/api/cron/appointment-reminders', 'GET')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/api/documents/id', 'GET')).toBe(false);
    expect(isAllowedDuringRecoveryFreeze('/api/backup/emergency', 'POST')).toBe(true);
    expect(isAllowedDuringRecoveryFreeze('/api/backup/worker', 'POST')).toBe(true);
  });

  it('fails closed on malformed emergency drill grants before touching the database', async () => {
    await expect(handleEmergencyRecovery({ ...input, action: 'QUEUE_DRILL', grant: 'invalid' }, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_INVALID_INPUT' });
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(fixture.batch).not.toHaveBeenCalled();
    await expect(handleEmergencyRecovery({
      ...input, action: 'CLOSE', outcome: 'CUTOVER_VERIFIED', outcomeEvidence: 'EVIDENCE-12345678',
    }, headers)).rejects.toMatchObject({ code: 'EMERGENCY_INVALID_INPUT' });
    expect(fixture.execute).not.toHaveBeenCalled();
  });

  it('binds the isolated drill enqueue to a live grant and verified safety backup', async () => {
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-SYNTHETIC', grant_digest_matches: true, grant_expired: false }] });
    fixture.batch.mockResolvedValueOnce([{}, {}, {}, { rows: [{ id: fixture.drill, reference: 'RST-T-SYNTHETIC' }] }]);
    const queueInput: Record<string, unknown> = { ...input, action: 'QUEUE_DRILL', grant: 'a'.repeat(43) };
    delete queueInput.password;
    delete queueInput.code;
    const result = await handleEmergencyRecovery({
      ...queueInput,
    }, headers);
    expect(result).toMatchObject({ status: 'EMERGENCY_DRILL_QUEUED', drillId: fixture.drill });
    expect(fixture.batch.mock.calls[0]?.[0]).toHaveLength(4);
    expect(fixture.password).not.toHaveBeenCalled();
    expect(fixture.totp).not.toHaveBeenCalled();
  });

  it('returns a correlation reference and logs no raw exception message for an unexpected dependency failure', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    fixture.execute.mockRejectedValueOnce(new Error('synthetic secret-like failure detail'));
    await expect(handleEmergencyRecovery({ ...input, action: 'QUEUE_DRILL', grant: 'a'.repeat(43) }, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_UNAVAILABLE', status: 503,
        diagnosticReference: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    const logged = String(logger.mock.calls[0]?.[0] ?? '');
    expect(logged).toContain('check_active_admins');
    expect(logged).not.toContain('synthetic secret-like failure detail');
    logger.mockRestore();
  });

  it('rejects an expired queue grant explicitly before target checks or mutations', async () => {
    fixture.execute.mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ source: fixture.backup, reference: 'RST-P-SYNTHETIC', grant_digest_matches: true, grant_expired: true }] });
    const queueInput = { action: 'QUEUE_DRILL', restoreId: fixture.restore, backup: input.backup, target: fixture.target,
      rollbackPlan: input.rollbackPlan, reason: input.reason, estimatedDataLossMinutes: input.estimatedDataLossMinutes,
      incident: input.incident, grant: 'a'.repeat(43) };
    await expect(handleEmergencyRecovery(queueInput, headers)).rejects.toMatchObject({ code: 'EMERGENCY_GRANT_EXPIRED' });
    expect(fixture.execute).toHaveBeenCalledTimes(2);
    expect(fixture.batch).not.toHaveBeenCalled();
  });
});

// Optional real-PostgreSQL test. The Unix socket must belong to a disposable local cluster.
const socket = process.env.HAFTA_EMERGENCY_TEST_SOCKET;
const pgPort = process.env.HAFTA_EMERGENCY_TEST_PORT ?? '54549';
const dialect = new PgDialect();
const postgresArgs = (): string[] => {
  if (!socket || !socket.startsWith('/tmp/hafta-emergency-qa.')) throw new Error('Disposable test socket required');
  return ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', pgPort, '-d', 'postgres'];
};

function render(statement: SQL) {
  const query = dialect.sqlToQuery(statement);
  return query.sql.replace(/\$(\d+)/g, (_, parameter: string) => {
    const value = query.params[Number(parameter) - 1];
    if (value === null || value === undefined) return 'null';
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return "'" + String(value).replaceAll("'", "''") + "'";
  });
}

function rows(value: string) {
  return value.split('\n').filter((row) => row.startsWith('{')).map((row) => JSON.parse(row) as unknown);
}

function withRows(statement: string) {
  const normalized = statement.trim();
  if (normalized.startsWith('with changed')) {
    const end = normalized.lastIndexOf('select ');
    return normalized.slice(0, end) + normalized.slice(end).replace(
      /^select (id|reference|id, expires_at|value) from changed$/,
      'select row_to_json(changed) from changed',
    );
  }
  return `select row_to_json(result) from (${normalized}) result`;
}

describe.skipIf(!socket)('emergency PostgreSQL transitions', () => {
  it('rejects replay, revoked sessions, changed roles and concurrent consumption on PostgreSQL', async () => {
    const args = postgresArgs();
    const psql = (query: string) => execFileSync('psql', [...args, '-c', query], { encoding: 'utf8' }).trim();
    // This socket is explicitly restricted to the disposable QA cluster.
    // Reset its public schema so reruns are deterministic and isolated.
    psql('drop schema public cascade; create schema public; grant all on schema public to public;');
    psql(`
      create table users (id uuid primary key, suspended_at timestamptz, two_factor_enabled boolean);
      create table profiles (user_id uuid primary key, account_type text);
      create table accounts (user_id uuid, provider_id text, password text);
      create table sessions (id uuid primary key, user_id uuid, expires_at timestamptz);
      create table "twoFactor" (id uuid default gen_random_uuid(), user_id uuid, verified boolean, updated_at timestamptz default now(), locked_until timestamptz);
      create type backup_type as enum ('DATABASE','DOCUMENTS','FULL_SYSTEM');
      create type backup_restore_status as enum ('REQUESTED','APPROVED','RUNNING','COMPLETED','FAILED','CANCELLED');
      create table backup_jobs (id uuid primary key, reference text, idempotency_key text unique, type backup_type,
        operation text, trigger text, status text, requested_by uuid, max_retries int,
        metadata jsonb, manifest_checksum_sha256 text, verification_status text, deleted_at timestamptz, recovery_point_at timestamptz);
      create table backup_restores (id uuid primary key, reference text, kind text, status backup_restore_status, backup_job_id uuid,
        requested_by uuid, target_identifier text, result_summary jsonb, updated_at timestamptz, started_at timestamptz,
        approved_at timestamptz, requested_at timestamptz, completed_at timestamptz);
      create table verifications (identifier text, value text, expires_at timestamptz);
      create table audit_logs (actor_user_id uuid, action text, target_type text, target_id text, meta jsonb);
      create table app_settings (key text primary key, value text not null, updated_by uuid, updated_at timestamptz default now());

      insert into users values ('${fixture.operator}',null,true);
      insert into profiles values ('${fixture.operator}','SUPER_ADMIN');
      insert into accounts values ('${fixture.operator}','credential','synthetic');
      insert into sessions values ('${fixture.session}','${fixture.operator}',now()+interval '1 hour');
      insert into "twoFactor" (user_id,verified) values ('${fixture.operator}',true);
      insert into backup_jobs (id,reference,type,operation,status,manifest_checksum_sha256,verification_status)
      values ('${fixture.backup}','${input.backup}','DATABASE','BACKUP','COMPLETED','${fingerprint}','VERIFIED');
      insert into backup_restores (id,reference,kind,status,backup_job_id,requested_by,target_identifier,requested_at,completed_at,result_summary)
      values ('${fixture.restore}','RST-P-SYNTHETIC','PRODUCTION','REQUESTED','${fixture.backup}','${fixture.operator}','emergency-drill-sandbox',now()-interval '1 hour',null,'{}'),
        ('${fixture.drill}','RST-T-SYNTHETIC','TEST','COMPLETED','${fixture.backup}','${fixture.operator}','${fixture.target}',now()-interval '1 hour',now(),
        '{"components":{"database":{"snapshotEquivalenceVerified":true}}}');
      insert into app_settings (key, value, updated_by)
      values ('recovery_write_freeze_state', jsonb_build_object('version',1,'active',true,'generation',7,
        'requestId','${fixture.restore}','incident','INC-20261213','reason','Synthetic integration freeze reason.',
        'backupId','${fixture.backup}','backupReference','${input.backup}','manifestChecksum','${fingerprint}',
        'target','${fixture.target}','activatedBy','${fixture.operator}','activatedAt',clock_timestamp())::text,'${fixture.operator}');
    `);
    const readFreezeFromProcess = () => psql(`select (value::jsonb->>'active') || '|' || (value::jsonb->>'generation')
      from app_settings where key='recovery_write_freeze_state'`);
    expect(readFreezeFromProcess()).toBe('true|7');
    expect(readFreezeFromProcess()).toBe('true|7');
    psql(`update app_settings set value=jsonb_set(value::jsonb,'{generation}','8'::jsonb)::text
      where key='recovery_write_freeze_state'`);
    expect(readFreezeFromProcess()).toBe('true|8');
    psql(`update app_settings set value=jsonb_set(value::jsonb,'{generation}','7'::jsonb)::text
      where key='recovery_write_freeze_state'`);
    // Drizzle's Neon HTTP queries are lazy until awaited or sent in a batch.
    fixture.execute.mockImplementation((statement: SQL) => ({
      statement,
      then: (resolve: (value: { rows: unknown[] }) => void) => resolve({ rows: rows(psql(withRows(render(statement)))) }),
    }));
    fixture.batch.mockImplementation(async (statements: { statement: SQL }[]) => {
      const rendered = statements.map(({ statement }) => render(statement));
      const mutation = rendered.at(-1);
      if (!mutation) throw new Error('Emergency transaction did not contain a mutation.');
      const result = await promisify(execFile)('psql', [...args, '-c',
        `begin; ${rendered.slice(0, -1).join('; ')}; ${withRows(mutation)}; commit`]);
      return [...rendered.slice(0, -1).map(() => ({})), { rows: rows(result.stdout) }];
    });
    const issued = await handleEmergencyRecovery(input, headers);
    expect(issued).toHaveProperty('grant');
    const consume = { ...input, action: 'CONSUME', grant: 'grant' in issued ? issued.grant : null, drillId: fixture.drill };
    await expect(handleEmergencyRecovery(input, headers)).rejects.toMatchObject({ code: 'EMERGENCY_STEP_UP_CONFLICT' });
    await expect(handleEmergencyRecovery(consume, headers)).rejects.toMatchObject({ code: 'EMERGENCY_GRANT_OR_EVIDENCE_INVALID' });
    psql(`update backup_jobs set status='COMPLETED', verification_status='VERIFIED', manifest_checksum_sha256='${fingerprint}',
       recovery_point_at=now() where trigger='RECOVERY_SAFETY'`);
    psql(`update backup_restores set result_summary = result_summary || jsonb_build_object(
        'emergencyAuthorized',true,'emergencyTarget','${fixture.target}','emergencyManifest','${fingerprint}',
        'emergencySafetyBackupId',(select id::text from backup_jobs where trigger='RECOVERY_SAFETY'),
        'emergencyIncident','INC-20261213','emergencyRequestId','${fixture.restore}','emergencyFreezeGeneration',7)
      where id='${fixture.drill}';
      update backup_restores set result_summary = jsonb_set(result_summary,'{emergencyGrant,drillId}',to_jsonb('${fixture.drill}'::text),true)
      where id='${fixture.restore}';`);
    await expect(handleEmergencyRecovery(consume, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_GRANT_OR_EVIDENCE_INVALID' });
    psql(`update backup_restores set result_summary = result_summary || '{"candidateManifestChecksum":"stale"}'::jsonb
      where id='${fixture.drill}'`);
    await expect(handleEmergencyRecovery(consume, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_GRANT_OR_EVIDENCE_INVALID' });
    psql(`update backup_restores set result_summary = result_summary || '{"candidateManifestChecksum":"${fingerprint}"}'::jsonb
      where id='${fixture.drill}'`);
    await expect(handleEmergencyRecovery({ ...consume, estimatedDataLossMinutes: 0 }, headers))
      .rejects.toMatchObject({ code: 'EMERGENCY_GRANT_OR_EVIDENCE_INVALID' });
    psql(`update sessions set expires_at=now()-interval '1 second'`);
    await expect(handleEmergencyRecovery(consume, headers)).rejects.toMatchObject({ code: 'EMERGENCY_GRANT_OR_EVIDENCE_INVALID' });
    psql(`update sessions set expires_at=now()+interval '1 hour'; update profiles set account_type='ADMIN'`);
    await expect(handleEmergencyRecovery(consume, headers)).rejects.toMatchObject({ code: 'EMERGENCY_REQUIRES_ONE_ACTIVE_ADMIN' });
    psql(`update profiles set account_type='SUPER_ADMIN'`);
    const executeBatch = fixture.batch.getMockImplementation();
    if (!executeBatch) throw new Error('Test batch was not configured');
    fixture.batch.mockImplementationOnce((...args) => {
      psql(`insert into users values ('99999999-9999-4999-8999-999999999999',null,true);
        insert into profiles values ('99999999-9999-4999-8999-999999999999','SUPER_ADMIN')`);
      return executeBatch(...args);
    });
    await expect(handleEmergencyRecovery(consume, headers)).rejects.toMatchObject({ code: 'EMERGENCY_GRANT_OR_EVIDENCE_INVALID' });
    psql(`update users set suspended_at=now() where id='99999999-9999-4999-8999-999999999999'`);
    const concurrent = await Promise.allSettled([handleEmergencyRecovery(consume, headers), handleEmergencyRecovery(consume, headers)]);
    const concurrentOutcomes = concurrent.map((result) => result.status === 'fulfilled' ? 'fulfilled' :
      result.reason instanceof Error && 'code' in result.reason ? String(result.reason.code) : 'rejected');
    expect(concurrent.filter((result) => result.status === 'fulfilled'), concurrentOutcomes.join(',')).toHaveLength(1);
    expect(psql("select count(*) from audit_logs where action='restore.emergency_authorized'")).toBe('1');
    expect(psql("select count(*) from backup_jobs where operation <> 'BACKUP'")).toBe('0');
    expect(psql("select count(*) from backup_restores where result_summary ? 'emergencyGrant'")).toBe('0');
    const close = { ...input, action: 'CLOSE', outcome: 'ABORTED', outcomeEvidence: 'EVIDENCE-20261213' };
    fixture.role = 'ADMIN';
    await expect(handleEmergencyRecovery(close, headers)).rejects.toMatchObject({ code: 'EMERGENCY_FORBIDDEN' });
    await expect(transitionRecoveryFreeze({ action: 'RELEASE', requestId: fixture.restore,
      incident: 'INC-20261213', reason: 'Synthetic unauthorized release attempt.',
      password: 'synthetic-password', code: '123456' }, headers)).rejects.toMatchObject({ code: 'RECOVERY_FREEZE_FORBIDDEN' });
    expect(psql("select (value::jsonb->>'active') || '|' || (value::jsonb->>'generation') from app_settings where key='recovery_write_freeze_state'")).toBe('true|7');
    fixture.role = 'SUPER_ADMIN';
    await expect(handleEmergencyRecovery(close, headers)).rejects.toMatchObject({ code: 'EMERGENCY_OUTCOME_CONFLICT' });
    await expect(handleEmergencyRecovery({ ...close, code: '123457' }, headers)).resolves.toMatchObject({ status: 'MANUAL_OUTCOME_RECORDED' });
    expect(psql("select count(*) from audit_logs where action='restore.emergency_outcome_recorded'")).toBe('1');
    expect(psql("select status from backup_restores where kind='PRODUCTION'")).toBe('CANCELLED');
    const stored = JSON.parse(psql(`select result_summary::text from backup_restores where id='${fixture.restore}'`)) as Record<string, unknown>;
    expect(stored).toMatchObject({
      authorizationMode: 'SINGLE_ADMIN_EMERGENCY', outcome: 'ABORTED',
      reason: input.reason, rollbackPlan: input.rollbackPlan,
    });
    const projected = projectRecoveryResultSummary(stored);
    expect(projected).toMatchObject({
      authorizationMode: 'SINGLE_ADMIN_EMERGENCY', outcome: 'ABORTED',
      reason: input.reason, rollbackPlan: input.rollbackPlan,
    });
    expect(projected).not.toHaveProperty('emergencyGrant');
    expect(projected).not.toHaveProperty('ownerApprovalDigest');
    expect(psql("select (value::jsonb->>'active') || '|' || (value::jsonb->>'generation') from app_settings where key='recovery_write_freeze_state'")).toBe('true|7');

    await expect(transitionRecoveryFreeze({ action: 'RELEASE', requestId: fixture.restore,
      incident: 'INC-20261213', reason: 'Synthetic disposable test closure release rationale.',
      password: 'synthetic-password', code: '123456' }, headers)).resolves.toMatchObject({ status: 'FREEZE_RELEASED' });
    expect(psql("select (value::jsonb->>'active') || '|' || (value::jsonb->>'generation') from app_settings where key='recovery_write_freeze_state'")).toBe('false|8');
    expect(psql("select count(*) from audit_logs where action='recovery.write_freeze_released'")).toBe('1');
  }, 25_000);
});
