import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { open, lstat, readFile, realpath, rename, unlink, mkdir, rm } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { hostname } from 'node:os';
import { getDb } from '@/db';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';
import { parsePostgresConnection } from './postgres';
import { executeIsolatedPostgresScript } from './postgres';
import { readR2ConfigFromEnv } from '@/lib/storage/r2';
import { validateRecoveryPointBinding, type EmergencyRpoException, type RecoveryPointBinding } from './recovery-rpo';

export type RecoveryQuarantinePhase = 'RESTORE_IN_PROGRESS' | 'SNAPSHOT_VERIFIED' | 'RECONCILED' | 'VALIDATING' | 'READY';
export type RecoveryQuarantineRecord = {
  version: 1;
  active: boolean;
  generation: number;
  operationReference: string;
  restoreId: string;
  backupReference: string;
  databaseIdentity: string;
  r2Identity: string;
  phase: RecoveryQuarantinePhase;
  recoveryPoint?: RecoveryPointBinding;
  rpoException?: EmergencyRpoException;
  activatedAt: string;
  updatedAt: string;
  /** A pending release always remains a closed gate until both stores complete. */
  releaseState?: 'PENDING' | 'COMPLETED';
  releaseReason?: string;
  releasedBy?: string;
  releasedAt?: string;
};

export type RecoveryQuarantineStatus =
  | { status: 'DISABLED'; generation: number; record: null }
  | { status: 'ACTIVE'; generation: number; record: RecoveryQuarantineRecord }
  | { status: 'UNAVAILABLE'; generation: null; record: null };

const RESTORE_REFERENCE = /^BKP-\d{8}-[A-Z0-9]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OPERATION_REFERENCE = /^[A-Za-z0-9-]{8,80}$/;

function validIdentity(value: unknown, kind: 'database' | 'r2'): value is string {
  const localE2E = isLocalRecoveryE2ERuntime();
  if (localE2E && typeof value === 'string') {
    if (kind === 'database' && /^local:127\.0\.0\.1:5[5-9]\d{3}\/hafta_e2e_(?:source|candidate)$/.test(value)) return true;
    if (kind === 'r2' && /^local:e2e-local-account\/(?:source|candidate)-documents$/.test(value)) return true;
  }
  return typeof value === 'string' && (kind === 'database'
    ? /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech:5432\/[A-Za-z0-9_-]{1,63}$/.test(value)
    : /^[a-f0-9]{32}(?:\/(?:eu|fedramp|us))?\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value));
}

function parseRecord(value: unknown): RecoveryQuarantineRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Partial<RecoveryQuarantineRecord>;
  if (item.version !== 1 || typeof item.active !== 'boolean' || !Number.isSafeInteger(item.generation) ||
      (item.generation ?? 0) < 1 || !OPERATION_REFERENCE.test(item.operationReference ?? '') ||
      !UUID.test(item.restoreId ?? '') || !RESTORE_REFERENCE.test(item.backupReference ?? '') ||
      !validIdentity(item.databaseIdentity, 'database') || !validIdentity(item.r2Identity, 'r2') ||
      !['RESTORE_IN_PROGRESS', 'SNAPSHOT_VERIFIED', 'RECONCILED', 'VALIDATING', 'READY'].includes(item.phase ?? '') ||
      typeof item.activatedAt !== 'string' || Number.isNaN(Date.parse(item.activatedAt)) ||
      typeof item.updatedAt !== 'string' || Number.isNaN(Date.parse(item.updatedAt)) ||
      (item.recoveryPoint !== undefined && !validateRecoveryPointBinding(item.recoveryPoint)) ||
      (item.rpoException !== undefined && (!item.recoveryPoint ||
        item.rpoException.backupReference !== item.backupReference || item.rpoException.restoreId !== item.restoreId ||
        item.rpoException.operationReference !== item.operationReference ||
        item.rpoException.databaseIdentity !== item.databaseIdentity || item.rpoException.r2Identity !== item.r2Identity ||
        item.rpoException.quarantineGeneration !== item.recoveryPoint.quarantineGeneration ||
        item.rpoException.recoveryPointAt !== item.recoveryPoint.capturedAt ||
        !UUID.test(item.rpoException.acceptedBy) || Number.isNaN(Date.parse(item.rpoException.acceptedAt)) ||
        Number.isNaN(Date.parse(item.rpoException.expiresAt)) || !Number.isFinite(item.rpoException.ageHours) ||
        item.recoveryPoint.purpose !== 'EMERGENCY_DISASTER_RECOVERY')) ||
      (item.releaseState !== undefined && !['PENDING', 'COMPLETED'].includes(item.releaseState)) ||
      (item.releasedAt !== undefined && (typeof item.releasedAt !== 'string' || Number.isNaN(Date.parse(item.releasedAt)))) ||
      (item.releaseReason !== undefined && (typeof item.releaseReason !== 'string' || item.releaseReason.length < 20 || item.releaseReason.length > 1000)) ||
      (item.releasedBy !== undefined && !UUID.test(item.releasedBy))) return null;
  return item as RecoveryQuarantineRecord;
}

function required() {
  return process.env.RECOVERY_QUARANTINE_REQUIRED?.trim() === 'true';
}

async function readPrivateState(path: string): Promise<RecoveryQuarantineRecord | null> {
  if (!isAbsolute(path) || resolve(path) !== path) throw new Error('Quarantine path must be canonical and absolute.');
  const canonical = await realpath(path);
  if (canonical !== path) throw new Error('Quarantine path resolves through a symlink.');
  const file = await lstat(path);
  if (!file.isFile() || file.isSymbolicLink() || (file.mode & 0o077) !== 0 ||
      (typeof process.getuid === 'function' && file.uid !== process.getuid())) {
    throw new Error('Quarantine file must be an owner-only regular file.');
  }
  const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
  const record = parseRecord(parsed);
  if (!record) throw new Error('Quarantine record is invalid.');
  return record;
}

export async function readRecoveryQuarantineFile(path: string) {
  return readPrivateState(path);
}

function currentRuntimeTarget() {
  const databaseUrl = process.env.DIRECT_DATABASE_URL?.trim() || process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.DATABASE_URL?.trim();
  const r2 = readR2ConfigFromEnv('R2_');
  if (!databaseUrl || !r2) return null;
  const parsed = parsePostgresConnection(databaseUrl);
  const host = parsed.host.toLowerCase().replace(/-pooler(?=\.)/, '').replace(/\.$/, '');
  if (isLocalRecoveryE2ERuntime() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(host) && parsed.port === process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT &&
      /^hafta_e2e_(?:source|candidate)$/.test(parsed.database)) {
    const endpoint = new URL(r2.endpoint);
    if (endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname) &&
        r2.accountId === 'e2e-local-account' && /^(?:source|candidate)-documents$/.test(r2.bucket)) {
      return { databaseIdentity: `local:${host}:${parsed.port}/${parsed.database}`, r2Identity: `local:${r2.accountId}/${r2.bucket}` };
    }
  }
  if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) || parsed.port !== '5432' ||
      !/^[A-Za-z0-9_-]{1,63}$/.test(parsed.database)) return null;
  const endpoint = new URL(r2.endpoint);
  const r2Host = endpoint.hostname.toLowerCase().replace(/\.$/, '');
  const account = /^([a-f0-9]{32})(?:\.(eu|fedramp|us))?\.r2\.cloudflarestorage\.com$/.exec(r2Host);
  if (!account || account[1] !== r2.accountId.toLowerCase()) return null;
  return {
    databaseIdentity: `${host}:5432/${parsed.database}`,
    r2Identity: [account[1], account[2], r2.bucket].filter(Boolean).join('/'),
  };
}

export function getCurrentRecoveryTargetIdentity() {
  return currentRuntimeTarget();
}

export function canonicalRecoveryDatabaseIdentity(databaseUrl: string) {
  const parsed = parsePostgresConnection(databaseUrl);
  const host = parsed.host.toLowerCase().replace(/-pooler(?=\.)/, '').replace(/\.$/, '');
  if (isLocalRecoveryE2ERuntime() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(host) && parsed.port === process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT &&
      /^hafta_e2e_(?:source|candidate)$/.test(parsed.database)) {
    return `local:${host}:${parsed.port}/${parsed.database}`;
  }
  if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) || parsed.port !== '5432') {
    throw new Error('Recovery database identity is not canonical.');
  }
  return `${host}:5432/${parsed.database}`;
}

export async function persistVerifiedApplicationRecoveryMarker(input: {
  databaseUrl: string;
  databaseIdentity: string;
  r2Identity: string;
  operationReference: string;
  restoreId: string;
  backupReference: string;
  snapshotFingerprint: string;
  documentInventoryFingerprint: string;
  documentCount: number;
  documentTotalBytes: number;
  recoveryPoint: RecoveryPointBinding;
  validateTarget: (databaseUrl: string) => unknown;
}) {
  if (!validateRecoveryPointBinding(input.recoveryPoint)) throw new Error('Application-ready recovery point metadata is invalid.');
  const payload = {
    version: 1, intent: 'APPLICATION_READY', snapshotVerified: true,
    operationReference: input.operationReference, restoreId: input.restoreId,
    backupReference: input.backupReference, databaseIdentity: input.databaseIdentity,
    r2Identity: input.r2Identity, snapshotFingerprint: input.snapshotFingerprint,
    documentInventoryFingerprint: input.documentInventoryFingerprint,
    documentCount: input.documentCount, documentTotalBytes: input.documentTotalBytes,
    recoveryPoint: input.recoveryPoint,
    verifiedAt: new Date().toISOString(),
  };
  const script = `INSERT INTO app_settings(key,value,updated_at) VALUES ('recovery_application_restore', :'payload', now()) ` +
    `ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at;`;
  await executeIsolatedPostgresScript({ databaseUrl: input.databaseUrl, script,
    variables: { payload: JSON.stringify(payload) }, validateTarget: input.validateTarget });
}

async function persistedRecord(): Promise<RecoveryQuarantineRecord | null> {
  const result = await getDb().execute<{ value: string }>(sql`
    select value from app_settings where key = 'recovery_quarantine_state' limit 1
  `);
  const raw = result.rows[0]?.value;
  if (raw === undefined) return null;
  const record = parseRecord(JSON.parse(raw));
  if (!record) throw new Error('Persisted recovery quarantine state is invalid.');
  return record;
}

/** Read both independent gates on every call; there is deliberately no process cache. */
export async function getRecoveryQuarantineState(): Promise<RecoveryQuarantineStatus> {
  const configuredPath = process.env.RECOVERY_QUARANTINE_FILE?.trim();
  let external: RecoveryQuarantineRecord | null = null;
  if (!configuredPath) {
    if (required()) return { status: 'UNAVAILABLE', generation: null, record: null };
  } else {
    try {
      external = await readPrivateState(configuredPath);
    } catch {
      if (required()) return { status: 'UNAVAILABLE', generation: null, record: null };
      // Once the gate is configured, an unreadable file fails closed regardless of the optional flag.
      return { status: 'UNAVAILABLE', generation: null, record: null };
    }
  }

  let persisted: RecoveryQuarantineRecord | null;
  try {
    persisted = await persistedRecord();
  } catch {
    if (external?.active || required()) return { status: 'UNAVAILABLE', generation: null, record: null };
    return { status: 'DISABLED', generation: 0, record: null };
  }
  const records = [external, persisted].filter((record): record is RecoveryQuarantineRecord => Boolean(record?.active));
  if ([external, persisted].some((record) => record?.releaseState === 'PENDING')) {
    return { status: 'UNAVAILABLE', generation: null, record: null };
  }
  if ([external, persisted].some((record) => record?.releaseState === 'COMPLETED')) {
    const completePair = external?.releaseState === 'COMPLETED' && persisted?.releaseState === 'COMPLETED' &&
      !external.active && !persisted.active && external.operationReference === persisted.operationReference &&
      external.restoreId === persisted.restoreId && external.backupReference === persisted.backupReference &&
      external.databaseIdentity === persisted.databaseIdentity && external.r2Identity === persisted.r2Identity &&
      external.releasedBy === persisted.releasedBy && external.releaseReason === persisted.releaseReason;
    if (!external || !persisted || !completePair) return { status: 'UNAVAILABLE', generation: null, record: null };
    return { status: 'DISABLED', generation: Math.max(external.generation, persisted.generation), record: null };
  }
  if (!records.length) {
    const generation = Math.max(external?.generation ?? 0, persisted?.generation ?? 0);
    return { status: 'DISABLED', generation, record: null };
  }
  const operation = records[0];
  if (records.some((record) => record.operationReference !== operation.operationReference ||
      record.restoreId !== operation.restoreId || record.backupReference !== operation.backupReference ||
      record.databaseIdentity !== operation.databaseIdentity || record.r2Identity !== operation.r2Identity)) {
    return { status: 'UNAVAILABLE', generation: null, record: null };
  }
  const target = currentRuntimeTarget();
  if (!target || target.databaseIdentity !== operation.databaseIdentity || target.r2Identity !== operation.r2Identity) {
    return { status: 'UNAVAILABLE', generation: null, record: null };
  }
  const record = records.reduce((latest, current) => current.generation > latest.generation ? current : latest);
  return { status: 'ACTIVE', generation: record.generation, record };
}

/**
 * Writes one monotonic release phase under the external-file lock. PENDING is
 * intentionally fail-closed; only the application release coordinator may
 * advance it to COMPLETED after both independent stores have committed.
 */
export async function advanceExternalRecoveryQuarantineRelease(input: {
  path: string;
  operationReference: string;
  restoreId: string;
  expectedGeneration: number;
  phase: 'PENDING' | 'COMPLETED';
  active: boolean;
  reason: string;
  actorId: string;
  rpoException?: EmergencyRpoException;
}) {
  return withQuarantineLock(input.path, async () => {
    const current = await readPrivateState(input.path);
    if (!current || current.operationReference !== input.operationReference || current.restoreId !== input.restoreId ||
        current.generation !== input.expectedGeneration || !UUID.test(input.actorId) ||
        input.reason.trim().length < 20 || input.reason.trim().length > 1000) {
      throw new Error('Recovery quarantine release binding is stale or invalid.');
    }
    if (input.phase === 'PENDING' && current.releaseState === 'COMPLETED') {
      throw new Error('A completed quarantine release cannot move backwards.');
    }
    if (input.phase === 'COMPLETED' && current.releaseState !== 'PENDING') {
      throw new Error('Quarantine release must be pending before completion.');
    }
    if (input.active && input.phase === 'COMPLETED') throw new Error('Completed release must be inactive.');
    const next: RecoveryQuarantineRecord = {
      ...current,
      active: input.active,
      generation: current.generation + 1,
      releaseState: input.phase,
      releaseReason: input.reason.trim(),
      releasedBy: input.actorId,
      ...(input.rpoException ? { rpoException: input.rpoException } : {}),
      releasedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await writeRecoveryQuarantineRecord(input.path, next);
    return next;
  });
}

async function assertPrivateParent(path: string) {
  if (!isAbsolute(path) || resolve(path) !== path) throw new Error('Quarantine path must be canonical and absolute.');
  const parentPath = dirname(path);
  if (await realpath(parentPath) !== parentPath) throw new Error('Quarantine parent path resolves through a symlink.');
  const parent = await lstat(parentPath);
  if (!parent.isDirectory() || parent.isSymbolicLink() || (parent.mode & 0o077) !== 0 ||
      (typeof process.getuid === 'function' && parent.uid !== process.getuid())) {
    throw new Error('Quarantine parent must be an owner-only directory.');
  }
}

async function writeRecoveryQuarantineRecord(path: string, record: RecoveryQuarantineRecord) {
  await assertPrivateParent(path);
  if (!parseRecord(record)) throw new Error('Quarantine record is invalid.');
  const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(tempPath, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tempPath, path);
    const parentHandle = await open(dirname(path), 'r');
    try { await parentHandle.sync(); } finally { await parentHandle.close(); }
  } finally {
    await handle?.close().catch(() => undefined);
    await unlink(tempPath).catch(() => undefined);
  }
}

async function withQuarantineLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
  await assertPrivateParent(path);
  const lockPath = `${path}.lock`;
  const owner = { pid: process.pid, host: hostname(), acquiredAt: new Date().toISOString() };
  try {
    await mkdir(lockPath, { mode: 0o700 });
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
    const lockInfo = await lstat(lockPath).catch(() => null);
    if (!lockInfo?.isDirectory() || lockInfo.isSymbolicLink() || Date.now() - lockInfo.mtimeMs < 30_000) {
      throw new Error('Recovery quarantine operation is already in progress.');
    }
    let prior: { pid?: number; host?: string } | null = null;
    try { prior = JSON.parse(await readFile(`${lockPath}/owner.json`, 'utf8')) as { pid?: number; host?: string }; }
    catch { /* An old lock without owner metadata is reclaimable after the stale threshold. */ }
    if (prior?.host === hostname() && Number.isSafeInteger(prior.pid) && (prior.pid ?? 0) > 0) {
      try {
        process.kill(prior.pid!, 0);
        throw new Error('Recovery quarantine operation is still owned by a live process.');
      } catch (probe) {
        if (probe instanceof Error && 'code' in probe && (probe as NodeJS.ErrnoException).code !== 'ESRCH') throw probe;
        if (probe instanceof Error && probe.message === 'Recovery quarantine operation is still owned by a live process.') throw probe;
      }
    } else if (prior?.host && prior.host !== hostname()) {
      throw new Error('Recovery quarantine lock belongs to another host and cannot be reclaimed automatically.');
    }
    const stalePath = `${lockPath}.stale.${process.pid}.${randomUUID()}`;
    await rename(lockPath, stalePath);
    await rm(stalePath, { recursive: true, force: true });
    await mkdir(lockPath, { mode: 0o700 });
  }
  const ownerFile = await open(`${lockPath}/owner.json`, 'wx', 0o600);
  try { await ownerFile.writeFile(JSON.stringify(owner), 'utf8'); await ownerFile.sync(); }
  finally { await ownerFile.close(); }
  try {
    return await operation();
  } finally {
    const current = await readFile(`${lockPath}/owner.json`, 'utf8').catch(() => '');
    if (current === JSON.stringify(owner)) await rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function activateExternalRecoveryQuarantine(input: {
  path: string;
  operationReference: string;
  restoreId: string;
  backupReference: string;
  databaseIdentity: string;
  r2Identity: string;
  recoveryPoint?: Omit<RecoveryPointBinding, 'quarantineGeneration'>;
}) {
  return withQuarantineLock(input.path, async () => {
    const existing = await readPrivateState(input.path).catch((error: unknown) => {
      if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT') return null;
      throw error;
    });
    if (existing?.active) {
      if (existing.operationReference === input.operationReference && existing.restoreId === input.restoreId &&
          existing.backupReference === input.backupReference && existing.databaseIdentity === input.databaseIdentity &&
          existing.r2Identity === input.r2Identity) {
        if (!input.recoveryPoint || JSON.stringify(existing.recoveryPoint) === JSON.stringify({
          ...input.recoveryPoint, quarantineGeneration: existing.generation,
        })) return existing;
        if (existing.recoveryPoint || existing.phase !== 'RESTORE_IN_PROGRESS') {
          throw new Error('Recovery quarantine RPO binding cannot be changed after activation.');
        }
        const bound: RecoveryQuarantineRecord = { ...existing,
          recoveryPoint: { ...input.recoveryPoint, quarantineGeneration: existing.generation }, updatedAt: new Date().toISOString() };
        if (!parseRecord(bound)) throw new Error('Recovery quarantine RPO binding is invalid.');
        await writeRecoveryQuarantineRecord(input.path, bound);
        return bound;
      }
      throw new Error('Another recovery quarantine is already active.');
    }
    const now = new Date().toISOString();
    const generation = (existing?.generation ?? 0) + 1;
    const recoveryPoint = input.recoveryPoint ? { ...input.recoveryPoint, quarantineGeneration: generation } : undefined;
    const record: RecoveryQuarantineRecord = {
      version: 1, active: true, generation,
      operationReference: input.operationReference, restoreId: input.restoreId, backupReference: input.backupReference,
      databaseIdentity: input.databaseIdentity, r2Identity: input.r2Identity,
      ...(recoveryPoint ? { recoveryPoint } : {}),
      phase: 'RESTORE_IN_PROGRESS', activatedAt: now, updatedAt: now,
    };
    if (!parseRecord(record)) throw new Error('Recovery quarantine activation identity is invalid.');
    await writeRecoveryQuarantineRecord(input.path, record);
    return record;
  });
}

export async function updateExternalRecoveryQuarantinePhase(input: {
  path: string; operationReference: string; restoreId: string; phase: RecoveryQuarantinePhase;
}) {
  return withQuarantineLock(input.path, async () => {
    const current = await readPrivateState(input.path);
    if (!current || !current.active || current.operationReference !== input.operationReference || current.restoreId !== input.restoreId) {
      throw new Error('Recovery quarantine binding changed.');
    }
    const phases: RecoveryQuarantinePhase[] = ['RESTORE_IN_PROGRESS', 'SNAPSHOT_VERIFIED', 'RECONCILED', 'VALIDATING', 'READY'];
    if (phases.indexOf(input.phase) < phases.indexOf(current.phase)) throw new Error('Recovery quarantine phase cannot move backwards.');
    const next = { ...current, phase: input.phase, generation: current.generation + 1, updatedAt: new Date().toISOString() };
    await writeRecoveryQuarantineRecord(input.path, next);
    return next;
  });
}

/** Rebinds maintenance to source or candidate while it stays active across restart/rollback. */
export async function rebindExternalRecoveryQuarantine(input: {
  path: string; operationReference: string; expectedGeneration: number; databaseIdentity: string; r2Identity: string;
}) {
  return withQuarantineLock(input.path, async () => {
    const current = await readPrivateState(input.path);
    if (!current || !current.active || current.operationReference !== input.operationReference || current.generation !== input.expectedGeneration ||
        !validIdentity(input.databaseIdentity, 'database') || !validIdentity(input.r2Identity, 'r2')) {
      throw new Error('Recovery quarantine rebind is not authorized or state is stale.');
    }
    const next = { ...current, databaseIdentity: input.databaseIdentity, r2Identity: input.r2Identity,
      generation: current.generation + 1, updatedAt: new Date().toISOString() };
    await writeRecoveryQuarantineRecord(input.path, next);
    return next;
  });
}
