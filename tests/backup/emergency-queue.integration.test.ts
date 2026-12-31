import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  operator: '44444444-4444-4444-8444-444444444444',
  session: '55555555-5555-4555-8555-555555555555',
  request: '66666666-6666-4666-8666-666666666666',
  backup: '77777777-7777-4777-8777-777777777777',
  execute: vi.fn(),
  batch: vi.fn(),
}));

vi.mock('@/db', () => ({ getDb: () => ({ execute: fixture.execute, batch: fixture.batch }) }));
vi.mock('@/lib/auth/require-session', () => ({
  requireSession: async () => ({ role: 'SUPER_ADMIN', session: {
    session: { id: fixture.session, token: 'synthetic-session', createdAt: new Date(Date.now() - 120_000) },
    user: { id: fixture.operator, email: 'operator@example.test' },
  } }),
}));
vi.mock('@/lib/auth', () => ({ getAuth: () => ({ api: { verifyPassword: vi.fn(), verifyTOTP: vi.fn() } }) }));
vi.mock('@/lib/email/send-email', () => ({ isEmailConfigured: () => true, sendEmail: vi.fn() }));
vi.mock('@/lib/security/rate-limit', () => ({ consumeRateLimit: async () => ({ allowed: true }) }));
vi.mock('@/lib/maintenance', () => ({
  getRecoveryFreezeState: async () => ({ status: 'ACTIVE', generation: 7, record: {
    version: 1, active: true, generation: 7, requestId: fixture.request, incident: 'DRILL-20261215-SANDBOX',
    reason: 'Synthetic integration fixture reason.', backupId: fixture.backup, backupReference: 'BKP-20261215-SD4JNS',
    manifestChecksum: 'a'.repeat(64), target: 'ep-drill.neon.tech:5432/hafta-emergency-drill',
    activatedBy: fixture.operator, activatedAt: new Date(0).toISOString(),
  } }),
}));
vi.mock('@/lib/backup/config', () => ({
  getProductionRecoveryPolicy: () => 'DUAL_APPROVAL',
  resolveTestRestoreTargets: () => ({
    identity: 'ep-drill.neon.tech:5432/hafta-emergency-drill',
    databaseUrl: 'postgres://disposable.invalid/hafta-emergency-drill', documents: null,
  }),
  verifyTestRestoreR2Access: vi.fn(),
  TestRestoreTargetError: class TestRestoreTargetError extends Error { code = 'RESTORE_TARGET_INVALID'; },
}));
vi.mock('@/lib/backup/jobs', () => ({ getBackupJob: async () => ({
  id: fixture.backup, reference: 'BKP-20261215-SD4JNS', type: 'DATABASE',
  manifestChecksumSha256: 'a'.repeat(64),
}) }));
vi.mock('@/lib/backup/restore', () => ({ inspectRecoverySource: async () => ({ code: 'AVAILABLE', hasSnapshotFingerprint: true }) }));
vi.mock('@/lib/backup/notifications', () => ({ notifyBackupOperators: vi.fn(async () => ({ sent: 0, deduped: 1 })) }));

import { POST } from '@/app/api/backup/emergency/route';
import { emergencyIntentDigest } from '@/lib/backup/emergency';

const socket = process.env.HAFTA_EMERGENCY_TEST_SOCKET;
const port = process.env.HAFTA_EMERGENCY_TEST_PORT ?? '54549';
const psql = promisify(execFile);
const schema = 'emergency_queue_regression';
const env = { ...process.env, PGOPTIONS: `-c search_path=${schema}` };
const args = ['-XqAt', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-h', socket ?? '', '-p', port, '-d', 'postgres'];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const base = {
  restoreId: fixture.request,
  backup: 'BKP-20261215-SD4JNS',
  target: 'ep-drill.neon.tech:5432/hafta-emergency-drill',
  rollbackPlan: 'Keep the isolated target fenced and retain the original source configuration.',
  reason: 'Synthetic disposable database queue regression test only.',
  estimatedDataLossMinutes: 0,
  incident: 'DRILL-20261215-SANDBOX',
  grant: 'a'.repeat(43),
};

function render(statement: SQL) {
  const query = new PgDialect().sqlToQuery(statement);
  return query.sql.replace(/\$(\d+)/g, (_match, index: string) => {
    const value = query.params[Number(index) - 1];
    if (value === null || value === undefined) return 'null';
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return `'${String(value).replaceAll("'", "''")}'`;
  });
}

async function run(query: string) {
  return (await psql('/opt/local/lib/postgresql18/bin/psql', [...args, '-c', query], { env })).stdout.trim();
}

beforeAll(async () => {
  if (!socket) return;
  if (!socket.startsWith('/tmp/hafta-emergency-qa.')) throw new Error('Disposable PostgreSQL socket required');
  await psql('/opt/local/lib/postgresql18/bin/psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', port, '-d', 'postgres', '-c', `create schema ${schema}`], { env: process.env });
  await run(`
    create type backup_type as enum ('DATABASE','DOCUMENTS','FULL_SYSTEM');
    create type backup_restore_status as enum ('REQUESTED','APPROVED','RUNNING','COMPLETED','FAILED','CANCELLED');
    create table users(id uuid primary key, suspended_at timestamptz, two_factor_enabled boolean);
    create table profiles(user_id uuid primary key, account_type text);
    create table accounts(user_id uuid, provider_id text, password text);
    create table sessions(id uuid primary key, user_id uuid, expires_at timestamptz);
    create table "twoFactor"(id uuid primary key, user_id uuid, verified boolean, updated_at timestamptz, locked_until timestamptz);
    create table backup_jobs(
      id uuid primary key, reference text not null, idempotency_key text unique, type backup_type not null,
      operation text, trigger text, status text, stage text, requested_by uuid, max_retries int,
      metadata jsonb default '{}'::jsonb, manifest_checksum_sha256 text, verification_status text,
      deleted_at timestamptz, recovery_point_at timestamptz
    );
    create table backup_restores(
      id uuid primary key, reference text unique, kind text, status backup_restore_status, backup_job_id uuid,
      requested_by uuid, target_identifier text, result_summary jsonb, request_reason text, target_type text,
      updated_at timestamptz, started_at timestamptz, approved_at timestamptz, requested_at timestamptz default now(), completed_at timestamptz
    );
    create table audit_logs(actor_user_id uuid, action text, target_type text, target_id text, meta jsonb);
    create table app_settings(key text primary key, value text, updated_by uuid, updated_at timestamptz default now());
    insert into users values ('${fixture.operator}', null, true);
    insert into profiles values ('${fixture.operator}', 'SUPER_ADMIN');
    insert into accounts values ('${fixture.operator}', 'credential', 'synthetic-password-hash');
    insert into sessions values ('${fixture.session}', '${fixture.operator}', now()+interval '1 hour');
    insert into "twoFactor" values ('99999999-9999-4999-8999-999999999999', '${fixture.operator}', true, now(), null);
    insert into backup_jobs(id,reference,type,operation,trigger,status,requested_by,metadata,manifest_checksum_sha256,verification_status,recovery_point_at)
      values ('${fixture.backup}','BKP-20261215-SD4JNS','DATABASE','BACKUP','MANUAL','COMPLETED','${fixture.operator}','{}','${'a'.repeat(64)}','VERIFIED',now()-interval '10 minutes'),
      ('99999999-9999-4999-8999-999999999998','BKP-20261215-SAFETY','DATABASE','BACKUP','RECOVERY_SAFETY','COMPLETED','${fixture.operator}',
       '{"incident":"DRILL-20261215-SANDBOX"}','${'b'.repeat(64)}','VERIFIED',now());
    insert into backup_restores(id,reference,kind,status,backup_job_id,requested_by,target_identifier,requested_at,result_summary)
      values ('${fixture.request}','RST-P-20261215-DISPOSABLE','PRODUCTION','REQUESTED','${fixture.backup}','${fixture.operator}',
        'emergency-drill-sandbox',now()-interval '10 minutes','{}');
    insert into app_settings(key,value,updated_by) values ('recovery_write_freeze_state',
      '{"active":true,"generation":7,"requestId":"${fixture.request}","incident":"DRILL-20261215-SANDBOX"}','${fixture.operator}');
    update backup_jobs set idempotency_key='recovery-safety:${fixture.request}' where trigger='RECOVERY_SAFETY';
    update backup_restores r set result_summary=jsonb_build_object('emergencyGrant',jsonb_build_object(
      'digest','${hash(base.grant)}','intent','${emergencyIntentDigest({ restoreId: base.restoreId, backup: base.backup,
        target: base.target, rollbackPlan: base.rollbackPlan, reason: base.reason,
        estimatedDataLossMinutes: base.estimatedDataLossMinutes, incident: base.incident })}',
      'operator','${fixture.operator}','session','${fixture.session}','manifest','${'a'.repeat(64)}',
      'target','ep-drill.neon.tech:5432/hafta-emergency-drill','ownerApprovalDigest','${hash('OWNER-DRILL-SYNTHETIC')}',
      'credentialStamp',(select encode(sha256(convert_to(jsonb_build_array(a.password,m.id,m.updated_at)::text,'UTF8')),'hex')
        from accounts a join "twoFactor" m on m.user_id=a.user_id where a.user_id='${fixture.operator}'),
      'incident','DRILL-20261215-SANDBOX','freezeGeneration','7','expiresAt',now()+interval '5 minutes'))
      where r.id='${fixture.request}';
  `);
});

afterAll(async () => {
  if (socket?.startsWith('/tmp/hafta-emergency-qa.')) await psql('/opt/local/lib/postgresql18/bin/psql',
    ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', port, '-d', 'postgres', '-c', `drop schema if exists ${schema} cascade`], { env: process.env });
});

it.skipIf(!socket)('API QUEUE_DRILL atomically reuses verified safety backup and prevents duplicate enqueue', async () => {
  vi.stubEnv('BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED', 'true');
  vi.stubEnv('BACKUP_EMERGENCY_OWNER_APPROVAL', 'OWNER-DRILL-SYNTHETIC');
  vi.stubEnv('BACKUP_EMERGENCY_TARGET', 'ep-drill.neon.tech:5432/hafta-emergency-drill');
  vi.stubEnv('BACKUP_EMERGENCY_TARGET_IDENTIFIER', 'emergency-drill-sandbox');
  vi.stubEnv('BACKUP_EMERGENCY_TARGET_LABEL', 'Emergency Drill disposable target');
  vi.stubEnv('BACKUP_EMERGENCY_INCIDENT_EMAIL', 'security@example.test');
  vi.stubEnv('BETTER_AUTH_SECRET', 'synthetic-secret-for-disposable-integration-test');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3001');

  fixture.execute.mockImplementation((statement: SQL) => ({
    statement,
    then: async (resolve: (value: { rows: unknown[] }) => void, reject: (reason: unknown) => void) => {
      try {
        const query = render(statement).trim();
        const wrapped = query.startsWith('select') ? `select row_to_json(result) from (${query}) result` : query;
        const output = await run(wrapped);
        resolve({ rows: output ? output.split('\n').map((line) => JSON.parse(line) as unknown) : [] });
      } catch (error) { reject(error); }
    },
  }));
  fixture.batch.mockImplementation(async (statements: { statement: SQL }[]) => {
    const rendered = statements.map(({ statement }) => render(statement));
    if (!rendered.length) throw new Error('Emergency queue transaction is empty.');
    let output: string;
    try {
      output = await run(`begin; ${rendered.join('; ')}; commit`);
    } catch (error) {
      const stderr = error && typeof error === 'object' && 'stderr' in error ? String((error as { stderr: unknown }).stderr) : '';
      const wrapped = new Error('Disposable PostgreSQL transaction failed.') as Error & { code?: string; position?: string };
      wrapped.code = stderr.match(/^ERROR:\s+([0-9A-Z]{5}):/m)?.[1];
      wrapped.position = stderr.match(/POSITION:\s*(\d+)/)?.[1];
      throw wrapped;
    }
    const resultLine = output.split('\n').find((line) => /^[0-9a-f-]{36}\|RST-T-/.test(line));
    const [id, reference] = resultLine?.split('|') ?? [];
    return [...rendered.slice(0, -1).map(() => ({})), { rows: id && reference ? [{ id, reference }] : [] }];
  });

  const request = () => POST(new Request('http://localhost:3001/api/backup/emergency', {
    method: 'POST', headers: { origin: 'http://localhost:3001', 'content-type': 'application/json' },
    body: JSON.stringify({ ...base, action: 'QUEUE_DRILL' }),
  }));
  const first = await request();
  const firstResult = await first.json() as { status?: string; drillId?: string };
  if (first.status !== 200) throw new Error(`QUEUE_DRILL failed with ${first.status}: ${JSON.stringify(firstResult)}`);
  expect(firstResult.status).toBe('EMERGENCY_DRILL_QUEUED');
  expect(await run("select count(*) from backup_restores where kind='TEST' and status='REQUESTED'")).toBe('1');
  expect(await run("select count(*) from backup_jobs where operation='TEST_RESTORE' and status='QUEUED'")).toBe('1');
  expect(await run("select count(*) from backup_jobs where trigger='RECOVERY_SAFETY' and status='COMPLETED' and verification_status='VERIFIED'")).toBe('1');

  const second = await request();
  const secondResult = await second.json() as { code?: string };
  expect(second.status).toBe(409);
  expect(secondResult.code).toBe('EMERGENCY_GRANT_OR_EVIDENCE_INVALID');
  expect(await run("select count(*) from backup_restores where kind='TEST'")).toBe('1');
  expect(await run("select count(*) from backup_jobs where operation='TEST_RESTORE'")).toBe('1');
  vi.unstubAllEnvs();
});
