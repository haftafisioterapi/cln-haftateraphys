import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activateExternalRecoveryQuarantine, advanceExternalRecoveryQuarantineRelease,
  updateExternalRecoveryQuarantinePhase } from '@/lib/backup/recovery-quarantine';
import { releaseRecoveryQuarantine, type QuarantineReleaseEvidence, type QuarantineReleaseStore } from '@/lib/backup/recovery-quarantine-release';

const execFileAsync = promisify(execFile);
const pgBin = '/opt/local/lib/postgresql18/bin';
const available = ['initdb', 'pg_ctl', 'psql'].every((tool) => existsSync(join(pgBin, tool)));
const explicitlyEnabled = process.env.HAFTA_RUN_DISPOSABLE_PG === '1';
const pgPort = 55_000 + Math.floor(Math.random() * 4000);
const identity = {
  operationReference: 'OFFLINE-DRILL-20261216',
  restoreId: '11111111-1111-4111-8111-111111111111',
  backupReference: 'BKP-20261216-ABC234',
  databaseIdentity: 'ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test',
  r2Identity: '0123456789abcdef0123456789abcdef/hafta-recovery-test',
};
const operatorId = '33333333-3333-4333-8333-333333333333';
const reason = 'Synthetic operator completed every isolated readiness check before release.';
const evidence: QuarantineReleaseEvidence = {
  explicitAuthorization: true, freshAuthentication: true, freshMfa: true, authorizedOperator: true,
  successfulReconciliation: true, applicationReady: true, verifiedIntegrity: true, writerContainment: true,
  noActiveJobsOrLeases: true, noReusableAuthorization: true, schedulesQuarantined: true,
  ...identity, operatorId, reason,
};

describe.skipIf(!available || !explicitlyEnabled)('quarantine release lifecycle against disposable PostgreSQL', () => {
  let directory = '';
  let dataDirectory = '';
  let socketDirectory = '';
  let quarantinePath = '';

  async function command(program: string, args: string[], allowFailure = false) {
    try { return (await execFileAsync(program, args, { maxBuffer: 1024 * 1024 })).stdout.trim(); }
    catch (error) {
      if (allowFailure) return '';
      throw error;
    }
  }

  async function psql(statement: string) {
    return command(join(pgBin, 'psql'), ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socketDirectory, '-p', String(pgPort),
      '-U', 'postgres', '-d', 'postgres', '-c', `set search_path=recovery_release_test; ${statement}`]);
  }

  async function rawPsql(statement: string) {
    return command(join(pgBin, 'psql'), ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socketDirectory, '-p', String(pgPort),
      '-U', 'postgres', '-d', 'postgres', '-c', statement]);
  }

  async function createStore(failAt?: 'prepare' | 'file-pending' | 'file-inactive' | 'database-complete' | 'file-complete') {
    let failure = failAt;
    const store: QuarantineReleaseStore = {
      readFileState: async () => {
        const raw = await readFile(quarantinePath, 'utf8');
        return JSON.parse(raw);
      },
      readDatabaseState: async () => {
        const raw = await psql("select value from app_settings where key='recovery_quarantine_state'");
        if (!raw) return null;
        const record = JSON.parse(raw) as QuarantineReleaseEvidence & { active: boolean; generation: number; phase: 'READY'; releaseState?: 'PENDING' | 'COMPLETED' };
        return { record: record as never, releaseState: record.releaseState };
      },
      prepareDatabaseRelease: async (input) => {
        if (failure === 'prepare') throw new Error('injected prepare interruption');
        const result = await psql(`begin; select pg_advisory_xact_lock(119049324,63);
          with changed as (update app_settings set value=(value::jsonb || jsonb_build_object('releaseState','PENDING','releaseReason','${input.reason}',
            'releasedBy','${input.operatorId}','generation',(value::jsonb->>'generation')::int+1))::text
            where key='recovery_quarantine_state' and value::jsonb->>'active'='true'
              and coalesce(value::jsonb->>'releaseState','')='' returning key),
          audited as (insert into audit_logs(action,target_id) select 'recovery.quarantine_release_prepared','${input.operationReference}' from changed returning 1)
          select count(*) from changed; commit`);
        if (result !== '1') throw new Error('recovery release prepare conflict');
      },
      advanceFile: async ({ expectedGeneration, phase, active, evidence: input }) => {
        const step = phase === 'COMPLETED' ? 'file-complete' : active ? 'file-pending' : 'file-inactive';
        if (failure === step) throw new Error(`injected ${step} interruption`);
        const file = await advanceExternalRecoveryQuarantineRelease({ path: quarantinePath,
          operationReference: input.operationReference, restoreId: input.restoreId, expectedGeneration,
          phase, active, reason: input.reason, actorId: input.operatorId });
        return file;
      },
      completeDatabaseRelease: async (input) => {
        if (failure === 'database-complete') {
          await command(join(pgBin, 'psql'), ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socketDirectory, '-p', String(pgPort),
            '-U', 'postgres', '-d', 'postgres', '-c', `set search_path=recovery_release_test; begin;
            update app_settings set value=jsonb_set(value::jsonb,'{active}','false'::jsonb)::text where key='recovery_quarantine_state';
            insert into audit_logs(action,target_id) values('should.rollback','${input.operationReference}');
            do $$ begin raise exception 'injected transaction failure'; end $$; commit`], true);
          throw new Error('injected database complete interruption');
        }
        await psql(`begin;
          select pg_advisory_xact_lock(119049324,63);
          update app_settings set value=(value::jsonb || jsonb_build_object('active',false,'releaseState','COMPLETED',
            'releaseReason','${input.reason}','releasedBy','${input.operatorId}','generation',(value::jsonb->>'generation')::int+1))::text
            where key='recovery_quarantine_state' and value::jsonb->>'active'='true' and value::jsonb->>'releaseState'='PENDING';
          update app_settings set value=jsonb_set(value::jsonb,'{active}','false'::jsonb)::text where key='recovery_side_effects_suppressed';
          insert into audit_logs(action,target_id) values('recovery.quarantine_released','${input.operationReference}');
          commit`);
      },
    };
    return { store, clearFailure: () => { failure = undefined; } };
  }

  beforeAll(async () => {
    directory = join(await realpath(tmpdir()), `hafta-quarantine-pg-${process.pid}-${Date.now()}`);
    dataDirectory = join(directory, 'data');
    socketDirectory = join(await realpath('/private/tmp'), `hqr-${process.pid}-${Date.now()}`);
    await (await import('node:fs/promises')).mkdir(directory, { mode: 0o700 });
    await (await import('node:fs/promises')).mkdir(socketDirectory, { mode: 0o700 });
    await chmod(directory, 0o700);
    quarantinePath = join(directory, 'quarantine.json');
    await command(join(pgBin, 'initdb'), ['-D', dataDirectory, '-U', 'postgres', '--no-locale', '--encoding=UTF8', '--auth=trust', '--set=shared_memory_type=mmap']);
    try {
      await command(join(pgBin, 'pg_ctl'), ['-D', dataDirectory, '-l', join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -k ${socketDirectory} -p ${pgPort}`, '-w', 'start']);
    } catch (error) {
      const log = await readFile(join(directory, 'postgres.log'), 'utf8').catch(() => 'PostgreSQL startup log unavailable.');
      throw new Error(`${error instanceof Error ? error.message : 'PostgreSQL start failed'}\n${log}`);
    }
    await rawPsql('create schema recovery_release_test');
    await psql('create table app_settings(key text primary key,value text not null); create table audit_logs(action text,target_id text); create table verifications(identifier text,value text,expires_at timestamptz);');
  }, 60_000);

  beforeEach(async () => {
    await psql('truncate app_settings, audit_logs, verifications');
    await rm(quarantinePath, { force: true });
    const file = await activateExternalRecoveryQuarantine({ path: quarantinePath, ...identity });
    await updateExternalRecoveryQuarantinePhase({ path: quarantinePath,
      operationReference: identity.operationReference, restoreId: identity.restoreId, phase: 'SNAPSHOT_VERIFIED' });
    const reconciled = await updateExternalRecoveryQuarantinePhase({ path: quarantinePath,
      operationReference: identity.operationReference, restoreId: identity.restoreId, phase: 'RECONCILED' });
    await updateExternalRecoveryQuarantinePhase({ path: quarantinePath,
      operationReference: identity.operationReference, restoreId: identity.restoreId, phase: 'VALIDATING' });
    const finalFile = await updateExternalRecoveryQuarantinePhase({ path: quarantinePath,
      operationReference: identity.operationReference, restoreId: identity.restoreId, phase: 'READY' });
    await psql(`insert into app_settings values
      ('recovery_quarantine_state','${JSON.stringify({ ...reconciled, generation: Math.max(reconciled.generation, finalFile.generation) })}'),
      ('recovery_side_effects_suppressed','{"active":true}')`);
    void file;
  });

  afterAll(async () => {
    if (dataDirectory) await command(join(pgBin, 'pg_ctl'), ['-D', dataDirectory, '-m', 'fast', '-w', 'stop'], true);
    if (directory) await rm(directory, { recursive: true, force: true });
    if (socketDirectory) await rm(socketDirectory, { recursive: true, force: true });
  }, 30_000);

  it('releases the paired file/database gate and writes both audit transitions', async () => {
    const { store } = await createStore();
    const result = await releaseRecoveryQuarantine(evidence, store);
    expect(result.status).toBe('RELEASED');
    expect(JSON.parse(await psql("select value from app_settings where key='recovery_quarantine_state'")).releaseState).toBe('COMPLETED');
    expect(await psql("select count(*) from audit_logs where action like 'recovery.quarantine_%'")).toBe('2');
    expect(JSON.parse(await readFile(quarantinePath, 'utf8'))).toMatchObject({ active: false, releaseState: 'COMPLETED' });
  });

  it('survives a PostgreSQL transaction failure after the file is fail-closed and resumes safely', async () => {
    const { store, clearFailure } = await createStore('database-complete');
    await expect(releaseRecoveryQuarantine(evidence, store)).rejects.toThrow('injected database complete interruption');
    expect(JSON.parse(await psql("select value from app_settings where key='recovery_quarantine_state'")).releaseState).toBe('PENDING');
    expect(JSON.parse(await psql("select value from app_settings where key='recovery_quarantine_state'")).active).toBe(true);
    expect(JSON.parse(await readFile(quarantinePath, 'utf8'))).toMatchObject({ active: false, releaseState: 'PENDING' });
    expect(await psql("select count(*) from audit_logs where action='should.rollback'")).toBe('0');
    clearFailure();
    expect((await releaseRecoveryQuarantine(evidence, store)).status).toBe('RELEASED');
  });

  it('serializes concurrent releases and retains exactly one prepared/completed audit pair', async () => {
    const { store } = await createStore();
    const results = await Promise.allSettled([
      releaseRecoveryQuarantine(evidence, store),
      releaseRecoveryQuarantine(evidence, store),
    ]);
    expect(results.some((result) => result.status === 'fulfilled' && result.value.status === 'RELEASED')).toBe(true);
    expect(await psql("select count(*) from audit_logs where action like 'recovery.quarantine_%'")).toBe('2');
    expect(JSON.parse(await psql("select value from app_settings where key='recovery_quarantine_state'")).releaseState).toBe('COMPLETED');
    expect(JSON.parse(await readFile(quarantinePath, 'utf8'))).toMatchObject({ active: false, releaseState: 'COMPLETED' });
  });
});
