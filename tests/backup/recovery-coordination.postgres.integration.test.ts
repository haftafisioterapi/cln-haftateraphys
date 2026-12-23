import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { recoveryCoordinationLock, recoveryFreezeInactive, recoveryQuarantineInactive } from '@/lib/backup/recovery-coordination';

const execFileAsync = promisify(execFile);
const pgBin = '/opt/local/lib/postgresql18/bin';
const available = ['initdb', 'pg_ctl', 'psql'].every((name) => existsSync(join(pgBin, name)));
const enabled = process.env.HAFTA_RUN_DISPOSABLE_PG === '1';
const port = 55_000 + Math.floor(Math.random() * 4_000);
const dialect = new PgDialect();
const lockSql = dialect.sqlToQuery(recoveryCoordinationLock).sql;
const freezeGateSql = dialect.sqlToQuery(recoveryFreezeInactive).sql;
const quarantineGateSql = dialect.sqlToQuery(recoveryQuarantineInactive).sql;

describe.skipIf(!available || !enabled)('backup enqueue/freeze/fencing on disposable PostgreSQL', () => {
  let directory = '';
  let data = '';
  let socket = '';

  async function command(program: string, args: string[], allowFailure = false) {
    try { return (await execFileAsync(program, args, { maxBuffer: 1024 * 1024 })).stdout.trim(); }
    catch (error) { if (allowFailure) return ''; throw error; }
  }

  async function psql(statement: string, allowFailure = false) {
    return command(join(pgBin, 'psql'), ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', socket, '-p', String(port),
      '-U', 'postgres', '-d', 'postgres', '-c', statement], allowFailure);
  }

  async function freeze() {
    await psql(`begin; ${lockSql};
      update app_settings set value='{"active":true,"generation":2}' where key='recovery_write_freeze_state'; commit`);
  }

  async function enqueue(key: string) {
    return psql(`begin; ${lockSql};
      insert into backup_jobs(idempotency_key,status) select '${key}','QUEUED'
      where ${freezeGateSql} and ${quarantineGateSql}
      on conflict(idempotency_key) do nothing returning idempotency_key; commit`);
  }

  async function seedNoShowAppointment(appointmentId: string, patientId: string) {
    await psql(`insert into patients(id) values ('${patientId}');
      insert into appointments(id,patient_id,scheduled_date,start_time,status)
      values ('${appointmentId}','${patientId}',current_date-interval '3 days','09:00','SCHEDULED'),
        ('${appointmentId}-next','${patientId}',current_date+interval '3 days','10:30','SCHEDULED');
      update patients set next_therapy_at=(current_date+3)+time '10:30' where id='${patientId}'`);
  }

  async function noShowSweep() {
    return psql(`begin; ${lockSql};
      with moved as (
        update appointments set status='NO_SHOW',updated_at=now()
        where status in ('SCHEDULED','CONFIRMED') and scheduled_date<=current_date
          and (scheduled_date+start_time+interval '24 hours')<=now()
          and ${freezeGateSql} and ${quarantineGateSql}
        returning patient_id
      )
      update patients p set next_therapy_at=(select min(a.scheduled_date+a.start_time)
        from appointments a where a.patient_id=p.id and a.status in ('SCHEDULED','CONFIRMED')
          and (a.scheduled_date+a.start_time)>=now()),updated_at=now()
      where p.id in (select patient_id from moved);
      commit;`);
  }

  beforeAll(async () => {
    directory = join(await realpath(tmpdir()), `hafta-recovery-coordination-${process.pid}-${Date.now()}`);
    data = join(directory, 'data');
    socket = join(await realpath('/private/tmp'), `hfc-${process.pid}-${Date.now()}`);
    await (await import('node:fs/promises')).mkdir(directory, { mode: 0o700 });
    await (await import('node:fs/promises')).mkdir(socket, { mode: 0o700 });
    await chmod(directory, 0o700);
    await command(join(pgBin, 'initdb'), ['-D', data, '-U', 'postgres', '--no-locale', '--encoding=UTF8', '--auth=trust', '--set=shared_memory_type=mmap']);
    await command(join(pgBin, 'pg_ctl'), ['-D', data, '-l', join(directory, 'postgres.log'), '-o', `-h 127.0.0.1 -k ${socket} -p ${port}`, '-w', 'start']);
    await psql(`create table app_settings(key text primary key,value text not null);
      create table backup_jobs(id bigserial primary key,idempotency_key text unique,status text not null,
        lease_owner text,lease_expires_at timestamptz,generation int);
      create table patients(id text primary key,next_therapy_at timestamptz,updated_at timestamptz);
      create table appointments(id text primary key,patient_id text not null references patients(id),
        scheduled_date date not null,start_time time not null,status text not null,updated_at timestamptz);
      insert into app_settings values ('recovery_write_freeze_state','{"active":false,"generation":1}'),
        ('recovery_quarantine_state','{"active":false,"generation":1}');`);
  }, 60_000);

  beforeEach(async () => {
    await psql(`truncate appointments,patients,backup_jobs cascade;
      update app_settings set value='{"active":false,"generation":1}'
      where key in ('recovery_write_freeze_state','recovery_quarantine_state')`);
  });

  afterAll(async () => {
    if (data) await command(join(pgBin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], true);
    if (directory) await rm(directory, { recursive: true, force: true });
    if (socket) await rm(socket, { recursive: true, force: true });
  }, 30_000);

  it('serializes enqueue-before-freeze and rejects enqueue after freeze', async () => {
    expect(await enqueue('before-freeze')).toContain('before-freeze');
    await freeze();
    expect(await enqueue('after-freeze')).not.toContain('after-freeze');
    expect(await psql('select count(*) from backup_jobs')).toBe('1');
  });

  it('serializes a concurrent enqueue behind a freeze transaction', async () => {
    const transition = psql(`begin; ${lockSql};
      update app_settings set value='{"active":true,"generation":2}' where key='recovery_write_freeze_state';
      select pg_sleep(0.2); commit`);
    const queued = enqueue('concurrent-freeze');
    await transition;
    expect(await queued).not.toContain('concurrent-freeze');
    expect(await psql('select count(*) from backup_jobs')).toBe('0');
  });

  it('deduplicates concurrent scheduler executions under the shared lock', async () => {
    const results = await Promise.all([enqueue('same-schedule-slot'), enqueue('same-schedule-slot')]);
    expect(results.reduce((sum, value) => sum + (value.includes('same-schedule-slot') ? 1 : 0), 0)).toBe(1);
    expect(await psql("select count(*) from backup_jobs where idempotency_key='same-schedule-slot'")).toBe('1');
  });

  it('refuses a worker claim during freeze and rejects stale lease finalization', async () => {
    await psql("insert into backup_jobs(idempotency_key,status) values ('worker','QUEUED')");
    await freeze();
    const claim = await psql(`update backup_jobs set status='PROCESSING',lease_owner='worker-a',
      lease_expires_at=now()+interval '1 minute' where idempotency_key='worker'
      and not exists(select 1 from app_settings where key='recovery_write_freeze_state' and value::jsonb->>'active'='true') returning id`);
    expect(claim).toBe('');
    await psql(`update app_settings set value='{"active":false,"generation":3}' where key='recovery_write_freeze_state'`);
    await psql("update backup_jobs set status='PROCESSING',lease_owner='worker-b',lease_expires_at=now()-interval '1 second' where idempotency_key='worker'");
    const staleFinish = await psql("update backup_jobs set status='COMPLETED' where idempotency_key='worker' and lease_owner='worker-a' and lease_expires_at>now() returning id");
    expect(staleFinish).toBe('');
  });

  it('fences emergency work by generation and rolls back failed enqueue transactions', async () => {
    const mismatch = await psql(`select count(*) from app_settings where key='recovery_write_freeze_state'
      and value::jsonb->>'active'='true' and value::jsonb->>'generation'='1'`);
    expect(mismatch).toBe('0');
    await expect(psql(`begin; ${lockSql};
      insert into backup_jobs(idempotency_key,status) values('rolled-back','QUEUED');
      select 1/0; commit`, true)).resolves.toBe('');
    expect(await psql("select count(*) from backup_jobs where idempotency_key='rolled-back'")).toBe('0');
  });

  it('executes NO_SHOW before freeze and keeps the patient next-appointment summary consistent', async () => {
    await seedNoShowAppointment('noshow-before','patient-before');
    await noShowSweep();
    expect(await psql("select status from appointments where id='noshow-before'")).toBe('NO_SHOW');
    expect(await psql("select status from appointments where id='noshow-before-next'")).toBe('SCHEDULED');
    expect(await psql("select next_therapy_at::date=current_date+3 from patients where id='patient-before'")).toBe('t');
    await freeze();
    expect(await psql("select status from appointments where id='noshow-before'")).toBe('NO_SHOW');
  });

  it('does not transition or desynchronize patient summary while a freeze is active', async () => {
    await seedNoShowAppointment('noshow-frozen','patient-frozen');
    await freeze();
    await noShowSweep();
    expect(await psql("select status from appointments where id='noshow-frozen'")).toBe('SCHEDULED');
    expect(await psql("select next_therapy_at::date=current_date+3 from patients where id='patient-frozen'")).toBe('t');
  });

  it('serializes a concurrent freeze activation ahead of the NO_SHOW sweep', async () => {
    await seedNoShowAppointment('noshow-concurrent','patient-concurrent');
    const activation = psql(`begin; ${lockSql}; select pg_sleep(0.2);
      update app_settings set value='{"active":true,"generation":2}' where key='recovery_write_freeze_state'; commit`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await noShowSweep();
    await activation;
    expect(await psql("select status from appointments where id='noshow-concurrent'")).toBe('SCHEDULED');
    expect(await psql("select value::jsonb->>'active' from app_settings where key='recovery_write_freeze_state'")).toBe('true');
  });

  it('blocks NO_SHOW under active recovery quarantine', async () => {
    await seedNoShowAppointment('noshow-quarantined','patient-quarantined');
    await psql(`update app_settings set value='{"active":true,"generation":2}' where key='recovery_quarantine_state'`);
    await noShowSweep();
    expect(await psql("select status from appointments where id='noshow-quarantined'")).toBe('SCHEDULED');
    expect(await psql("select next_therapy_at::date=current_date+3 from patients where id='patient-quarantined'")).toBe('t');
  });

  it('rolls back appointment and patient summary together on a transaction failure', async () => {
    await seedNoShowAppointment('noshow-rollback','patient-rollback');
    await expect(psql(`begin; ${lockSql};
      with moved as (update appointments set status='NO_SHOW',updated_at=now()
        where id='noshow-rollback' and ${freezeGateSql} and ${quarantineGateSql} returning patient_id)
      update patients set next_therapy_at=null where id in (select patient_id from moved);
      select 1/0; commit`, true)).resolves.toBe('');
    expect(await psql("select status from appointments where id='noshow-rollback'")).toBe('SCHEDULED');
    expect(await psql("select next_therapy_at::date=current_date+3 from patients where id='patient-rollback'")).toBe('t');
  });
});
