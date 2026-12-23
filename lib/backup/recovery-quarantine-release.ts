import type { RecoveryQuarantineRecord } from './recovery-quarantine';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';
import { sameRecoveryPointBinding, validateRecoveryPointBinding, type EmergencyRpoException, type RecoveryPointBinding } from './recovery-rpo';

export type QuarantineReleaseBinding = Pick<RecoveryQuarantineRecord,
  'operationReference' | 'restoreId' | 'backupReference' | 'databaseIdentity' | 'r2Identity'> & {
    recoveryPoint?: RecoveryPointBinding;
  };

export type QuarantineReleaseEvidence = {
  explicitAuthorization: boolean;
  freshAuthentication: boolean;
  freshMfa: boolean;
  authorizedOperator: boolean;
  successfulReconciliation: boolean;
  applicationReady: boolean;
  verifiedIntegrity: boolean;
  writerContainment: boolean;
  noActiveJobsOrLeases: boolean;
  noReusableAuthorization: boolean;
  schedulesQuarantined: boolean;
  operationReference: string;
  restoreId: string;
  backupReference: string;
  databaseIdentity: string;
  r2Identity: string;
  operatorId: string;
  reason: string;
  recoveryPoint?: RecoveryPointBinding;
  rpoException?: EmergencyRpoException;
};

export type QuarantineReleaseStoreState = {
  record: RecoveryQuarantineRecord;
  releaseState?: 'PENDING' | 'COMPLETED';
};

export type QuarantineReleaseStore = {
  readDatabaseState(): Promise<QuarantineReleaseStoreState | null>;
  readFileState(): Promise<RecoveryQuarantineRecord | null>;
  /** Atomic DB transaction: marker + audit event. Must keep active=true. */
  prepareDatabaseRelease(input: QuarantineReleaseEvidence): Promise<void>;
  /** Atomic DB transaction: marker + side-effect release + audit event. */
  completeDatabaseRelease(input: QuarantineReleaseEvidence): Promise<void>;
  advanceFile(input: {
    expectedGeneration: number;
    phase: 'PENDING' | 'COMPLETED';
    active: boolean;
    evidence: QuarantineReleaseEvidence;
  }): Promise<RecoveryQuarantineRecord>;
};

export type QuarantineReleaseResult = {
  status: 'RELEASED';
  generation: number;
  resumed: boolean;
};

const MIN_REASON = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OPERATION = /^[A-Za-z0-9-]{8,80}$/;
const BACKUP = /^BKP-\d{8}-[A-Z0-9]{6}$/;

function validateEvidence(input: QuarantineReleaseEvidence) {
  const approvals: (keyof QuarantineReleaseEvidence)[] = [
    'explicitAuthorization', 'freshAuthentication', 'freshMfa', 'authorizedOperator',
    'successfulReconciliation', 'applicationReady', 'verifiedIntegrity', 'writerContainment',
    'noActiveJobsOrLeases', 'noReusableAuthorization', 'schedulesQuarantined',
  ];
  const localE2E = isLocalRecoveryE2ERuntime();
  const localDatabase = localE2E && /^local:127\.0\.0\.1:5[5-9]\d{3}\/hafta_e2e_candidate$/.test(input.databaseIdentity);
  const localR2 = localE2E && input.r2Identity === 'local:e2e-local-account/candidate-documents';
  const databaseValid = localDatabase || /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech:5432\/[A-Za-z0-9_-]{1,63}$/.test(input.databaseIdentity);
  const r2Valid = localR2 || /^[a-f0-9]{32}(?:\/(?:eu|fedramp|us))?\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(input.r2Identity);
  if (approvals.some((key) => input[key] !== true) || !OPERATION.test(input.operationReference) ||
      !UUID.test(input.restoreId) || !UUID.test(input.operatorId) || !BACKUP.test(input.backupReference) ||
      input.reason.trim().length < MIN_REASON || input.reason.trim().length > 1000 ||
      !databaseValid || !r2Valid) {
    throw new Error('Recovery quarantine release prerequisites are incomplete or invalid.');
  }
  if (input.recoveryPoint && !validateRecoveryPointBinding(input.recoveryPoint)) {
    throw new Error('Recovery point binding is invalid.');
  }
  if (input.rpoException && (!input.recoveryPoint || input.recoveryPoint.purpose !== 'EMERGENCY_DISASTER_RECOVERY' ||
      input.rpoException.acceptedBy !== input.operatorId ||
      input.rpoException.backupReference !== input.backupReference || input.rpoException.restoreId !== input.restoreId ||
      input.rpoException.operationReference !== input.operationReference ||
      input.rpoException.databaseIdentity !== input.databaseIdentity || input.rpoException.r2Identity !== input.r2Identity ||
      input.rpoException.quarantineGeneration !== input.recoveryPoint.quarantineGeneration ||
      input.rpoException.recoveryPointAt !== input.recoveryPoint.capturedAt ||
      !Number.isFinite(Date.parse(input.rpoException.acceptedAt)) || !Number.isFinite(Date.parse(input.rpoException.expiresAt)) ||
      Date.parse(input.rpoException.acceptedAt) > Date.now() + 30_000 || Date.parse(input.rpoException.expiresAt) <= Date.now() ||
      Date.parse(input.rpoException.expiresAt) <= Date.parse(input.rpoException.acceptedAt) ||
      Date.parse(input.rpoException.expiresAt) - Date.parse(input.rpoException.acceptedAt) > 30 * 60_000 ||
      !Number.isFinite(input.rpoException.ageHours))) {
    throw new Error('Emergency RPO exception binding is invalid.');
  }
}

function matches(record: RecoveryQuarantineRecord, binding: QuarantineReleaseBinding) {
  return record.operationReference === binding.operationReference && record.restoreId === binding.restoreId &&
    record.backupReference === binding.backupReference && record.databaseIdentity === binding.databaseIdentity &&
    record.r2Identity === binding.r2Identity && (!binding.recoveryPoint ||
      sameRecoveryPointBinding(record.recoveryPoint, binding.recoveryPoint));
}

/**
 * Crash-safe two-store protocol. The independent file and database cannot be
 * updated atomically together. Both remain fail-closed until both carry the
 * terminal COMPLETED marker. Re-entry resumes only this exact bound operation.
 */
export async function releaseRecoveryQuarantine(
  evidence: QuarantineReleaseEvidence,
  store: QuarantineReleaseStore,
): Promise<QuarantineReleaseResult> {
  validateEvidence(evidence);
  const binding: QuarantineReleaseBinding = { ...evidence, recoveryPoint: evidence.recoveryPoint };
  const [fileInitial, dbInitial] = await Promise.all([store.readFileState(), store.readDatabaseState()]);
  if (!fileInitial || !dbInitial || !matches(fileInitial, binding) || !matches(dbInitial.record, binding) ||
      fileInitial.generation < 1 || dbInitial.record.generation < 1) {
    throw new Error('Recovery quarantine release state is missing, inactive, stale, or mismatched.');
  }
  if (fileInitial.releaseState === 'COMPLETED' || dbInitial.releaseState === 'COMPLETED') {
    if (fileInitial.releaseState === 'COMPLETED' && dbInitial.releaseState === 'COMPLETED' &&
        !fileInitial.active && !dbInitial.record.active) {
      return { status: 'RELEASED', generation: Math.max(fileInitial.generation, dbInitial.record.generation), resumed: true };
    }
    if ((fileInitial.releaseState === 'COMPLETED' && dbInitial.releaseState !== 'PENDING') ||
        (dbInitial.releaseState === 'COMPLETED' && fileInitial.releaseState !== 'PENDING')) {
      throw new Error('Quarantine release is partially committed in an unsafe order.');
    }
  }

  const resumed = fileInitial.releaseState === 'PENDING' || dbInitial.releaseState === 'PENDING';
  let db = dbInitial;
  let file = fileInitial;
  if (!db.releaseState) {
    if (!db.record.active) throw new Error('Inactive quarantine database marker cannot start a release.');
    await store.prepareDatabaseRelease(evidence);
    db = (await store.readDatabaseState()) ?? (() => { throw new Error('Quarantine DB marker disappeared after prepare.'); })();
  }
  if (!['PENDING', 'COMPLETED'].includes(db.releaseState ?? '') ||
      (db.releaseState === 'PENDING' && !db.record.active) ||
      (db.releaseState === 'COMPLETED' && db.record.active) || !matches(db.record, binding)) {
    throw new Error('Quarantine database release prepare state is invalid.');
  }

  if (file.releaseState !== 'PENDING' && file.releaseState !== 'COMPLETED') {
    if (!file.active) throw new Error('Inactive quarantine file cannot start a release.');
    file = await store.advanceFile({ expectedGeneration: file.generation, phase: 'PENDING', active: true, evidence });
  }
  if (!['PENDING', 'COMPLETED'].includes(file.releaseState ?? '') ||
      (file.releaseState === 'PENDING' && !matches(file, binding)) || !matches(file, binding)) {
    throw new Error('Quarantine file release prepare state is invalid.');
  }

  // Re-read immediately before finalization so operator evidence and operation
  // binding cannot be reused after a concurrent or stale transition.
  db = (await store.readDatabaseState()) ?? (() => { throw new Error('Quarantine DB marker disappeared before release.'); })();
  file = (await store.readFileState()) ?? (() => { throw new Error('Quarantine file disappeared before release.'); })();
  if (!['PENDING', 'COMPLETED'].includes(db.releaseState ?? '') || !['PENDING', 'COMPLETED'].includes(file.releaseState ?? '') ||
      (db.releaseState === 'PENDING' && !db.record.active) || (file.releaseState === 'PENDING' && !matches(file, evidence)) ||
      !matches(db.record, binding) || !matches(file, binding)) {
    throw new Error('Quarantine release state changed before finalization.');
  }

  if (file.releaseState === 'PENDING' && file.active) {
    file = await store.advanceFile({ expectedGeneration: file.generation, phase: 'PENDING', active: false, evidence });
  }
  if (file.active || !['PENDING', 'COMPLETED'].includes(file.releaseState ?? '')) {
    throw new Error('Quarantine file did not remain fail-closed during release.');
  }
  if (db.releaseState === 'PENDING') await store.completeDatabaseRelease(evidence);
  db = (await store.readDatabaseState()) ?? (() => { throw new Error('Quarantine DB marker disappeared after release.'); })();
  if (db.record.active || db.releaseState !== 'COMPLETED' || !matches(db.record, binding)) {
    throw new Error('Quarantine DB release completion is invalid.');
  }
  if (file.releaseState === 'PENDING') {
    file = await store.advanceFile({ expectedGeneration: file.generation, phase: 'COMPLETED', active: false, evidence });
  }
  if (file.active || file.releaseState !== 'COMPLETED' || !matches(file, binding)) {
    throw new Error('Quarantine file release completion is invalid.');
  }
  return { status: 'RELEASED', generation: Math.max(file.generation, db.record.generation), resumed };
}
