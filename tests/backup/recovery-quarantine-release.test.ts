import { describe, expect, it } from 'vitest';
import type { RecoveryQuarantineRecord } from '@/lib/backup/recovery-quarantine';
import {
  releaseRecoveryQuarantine,
  type QuarantineReleaseEvidence,
  type QuarantineReleaseStore,
} from '@/lib/backup/recovery-quarantine-release';

const record = (): RecoveryQuarantineRecord => ({
  version: 1, active: true, generation: 3,
  operationReference: 'OFFLINE-DRILL-20261215', restoreId: '11111111-1111-4111-8111-111111111111',
  backupReference: 'BKP-20261215-ABC234',
  databaseIdentity: 'ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test',
  r2Identity: '0123456789abcdef0123456789abcdef/hafta-recovery-test',
  phase: 'READY', activatedAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
});

const evidence: QuarantineReleaseEvidence = {
  explicitAuthorization: true, freshAuthentication: true, freshMfa: true, authorizedOperator: true,
  successfulReconciliation: true, applicationReady: true, verifiedIntegrity: true, writerContainment: true,
  noActiveJobsOrLeases: true, noReusableAuthorization: true, schedulesQuarantined: true,
  operationReference: 'OFFLINE-DRILL-20261215', restoreId: '11111111-1111-4111-8111-111111111111',
  backupReference: 'BKP-20261215-ABC234',
  databaseIdentity: 'ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test',
  r2Identity: '0123456789abcdef0123456789abcdef/hafta-recovery-test',
  operatorId: '33333333-3333-4333-8333-333333333333',
  reason: 'Disposable integration operator completed validation and requested release.',
};

function storeFixture(initialFailure?: 'prepare-db' | 'pending-file' | 'deactivate-file' | 'complete-db' | 'complete-file') {
  let file = record();
  let db = { record: { ...record() } };
  let failAt = initialFailure;
  const events: string[] = [];
  const store: QuarantineReleaseStore = {
    readFileState: async () => ({ ...file }),
    readDatabaseState: async () => ({ record: { ...db.record }, releaseState: db.record.releaseState }),
    prepareDatabaseRelease: async () => {
      events.push('prepare-db');
      if (failAt === 'prepare-db') throw new Error('injected database prepare failure');
      db.record = { ...db.record, releaseState: 'PENDING', generation: db.record.generation + 1 };
    },
    advanceFile: async ({ expectedGeneration, phase, active, evidence: request }) => {
      if (file.generation !== expectedGeneration) throw new Error('stale file generation');
      const nextEvent = phase === 'PENDING' && active ? 'pending-file' : phase === 'PENDING' ? 'deactivate-file' : 'complete-file';
      events.push(nextEvent);
      if (failAt === nextEvent) throw new Error(`injected ${nextEvent} failure`);
      file = { ...file, active, generation: file.generation + 1, releaseState: phase,
        releaseReason: request.reason, releasedBy: request.operatorId, releasedAt: new Date().toISOString() };
      return { ...file };
    },
    completeDatabaseRelease: async () => {
      events.push('complete-db');
      if (failAt === 'complete-db') throw new Error('injected complete database failure');
      db.record = { ...db.record, active: false, releaseState: 'COMPLETED', generation: db.record.generation + 1 };
    },
  };
  return { store, events, state: () => ({ file, db: db.record }), clearFailure: () => { failAt = undefined; } };
}

describe('authorized recovery quarantine release protocol', () => {
  it('uses pending markers and opens only after both stores are complete', async () => {
    const fixture = storeFixture();
    const result = await releaseRecoveryQuarantine(evidence, fixture.store);
    expect(result.status).toBe('RELEASED');
    expect(fixture.state().file).toMatchObject({ active: false, releaseState: 'COMPLETED' });
    expect(fixture.state().db).toMatchObject({ active: false, releaseState: 'COMPLETED' });
    expect(fixture.events).toEqual(['prepare-db', 'pending-file', 'deactivate-file', 'complete-db', 'complete-file']);
  });

  it.each(['prepare-db', 'pending-file', 'deactivate-file', 'complete-db', 'complete-file'] as const)(
    'never opens on partial failure at %s', async (stage) => {
      const fixture = storeFixture(stage);
      await expect(releaseRecoveryQuarantine(evidence, fixture.store)).rejects.toThrow('injected');
      const { file, db } = fixture.state();
      expect(file.releaseState === 'COMPLETED' && db.releaseState === 'COMPLETED' && !file.active && !db.active).toBe(false);
    },
  );

  it.each(['prepare-db', 'pending-file', 'deactivate-file', 'complete-db', 'complete-file'] as const)(
    'resumes safely after a process interruption at %s', async (stage) => {
      const fixture = storeFixture(stage);
      await expect(releaseRecoveryQuarantine(evidence, fixture.store)).rejects.toThrow('injected');
      fixture.clearFailure();
      const result = await releaseRecoveryQuarantine(evidence, fixture.store);
      expect(result.status).toBe('RELEASED');
      expect(result.resumed).toBe(stage !== 'prepare-db');
      expect(fixture.state().file).toMatchObject({ active: false, releaseState: 'COMPLETED' });
      expect(fixture.state().db).toMatchObject({ active: false, releaseState: 'COMPLETED' });
    },
  );

  it('rejects any missing authorization, fresh MFA, readiness, reconciliation or writer fence', async () => {
    const fixture = storeFixture();
    await expect(releaseRecoveryQuarantine({ ...evidence, writerContainment: false }, fixture.store))
      .rejects.toThrow('prerequisites');
    expect(fixture.events).toEqual([]);
  });

  it('rejects stale operation binding and malformed reason without modifying either store', async () => {
    const fixture = storeFixture();
    await expect(releaseRecoveryQuarantine({ ...evidence, operationReference: 'OFFLINE-DRILL-OTHER' }, fixture.store))
      .rejects.toThrow('missing, inactive, stale, or mismatched');
    await expect(releaseRecoveryQuarantine({ ...evidence, reason: 'short' }, fixture.store))
      .rejects.toThrow('prerequisites');
    expect(fixture.events).toEqual([]);
  });
});
