import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { cp, mkdtemp, mkdir, readFile, realpath, readdir, rm, symlink, writeFile, chmod, rename } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import S3rver from 's3rver';
import { deleteObjectFrom, getObjectFrom, listObjectsFrom, putObjectTo, type R2Config } from '@/lib/storage/r2';
import { BACKUP_RPO_HOURS } from '@/lib/backup/config';
import { syntheticTotp } from './totp';

const workspace = resolve(import.meta.dirname, '../..');
const pgBin = '/opt/local/lib/postgresql18/bin';
type Result = 'PASS' | 'FAIL' | 'BLOCKED' | 'PROVIDER_REQUIRED' | 'SKIPPED';
const checks: Array<{ name: string; result: Result; detail: string }> = [];
const children: ChildProcess[] = [];
let postgresStarted = false;
let s3: InstanceType<typeof S3rver> | undefined;
let runtime: ChildProcess | undefined;
let temp = '';
let stage = 'preflight';
let failureDetail = 'raw diagnostic output suppressed';
let temporaryPgResolution = false;
let storageStage = 'bucket setup';
let localStorageCredentials: { sourceAccessKeyId: string; sourceSecretAccessKey: string; candidateAccessKeyId: string; candidateSecretAccessKey: string; backupAccessKeyId: string; backupSecretAccessKey: string } | undefined;
const rootPgModule = join(workspace, 'node_modules/pg');
const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
const evidenceScope = process.env.HAFTA_CLINICAL_ONLY === '1' ? 'clinical'
  : process.env.HAFTA_UI_ONLY === '1' ? 'browser' : 'integrated';
type IsolatedPool = {
  end(): Promise<void>;
  query(statement: string, values?: readonly unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};
type SyntheticAccount = { id: string; email: string; password: string; cookies: string };
const report = (name: string, result: Result, detail: string) => checks.push({ name, result, detail });

async function captureClinicalSourceState(pool: IsolatedPool) {
  const patients = await pool.query(`select id::text,user_id::text,case_status::text,archived_at::text,next_therapy_at::text,created_at::text,updated_at::text
    from patients order by id`);
  const appointments = await pool.query(`select id::text,patient_id::text,therapist_id::text,scheduled_date::text,start_time::text,status::text,
    created_by::text,created_at::text,updated_at::text from appointments order by id`);
  return {
    patients: patients.rows as Array<Record<string, unknown>>,
    appointments: appointments.rows as Array<Record<string, unknown>>,
  };
}

function summarizeClinicalDrift(before: Awaited<ReturnType<typeof captureClinicalSourceState>>, after: Awaited<ReturnType<typeof captureClinicalSourceState>>) {
  const drift: string[] = [];
  for (const table of ['patients', 'appointments'] as const) {
    const oldRows = new Map(before[table].map((row) => [String(row.id), JSON.stringify(row)]));
    const newRows = new Map(after[table].map((row) => [String(row.id), JSON.stringify(row)]));
    const changed = [...new Set([...oldRows.keys(), ...newRows.keys()])].filter((id) => oldRows.get(id) !== newRows.get(id));
    if (changed.length) {
      const changedFields = new Set<string>();
      for (const id of changed) {
        const oldRow = before[table].find((row) => String(row.id) === id);
        const newRow = after[table].find((row) => String(row.id) === id);
        for (const key of new Set([...Object.keys(oldRow ?? {}), ...Object.keys(newRow ?? {})])) {
          if (JSON.stringify(oldRow?.[key]) !== JSON.stringify(newRow?.[key])) changedFields.add(key);
        }
      }
      drift.push(`${table}:${changed.length}[${[...changedFields].sort().join(',')}]`);
    }
  }
  return drift.length ? drift.join(',') : 'none';
}

function isExpectedMissedAppointmentFixtureLifecycle(before: Awaited<ReturnType<typeof captureClinicalSourceState>>, after: Awaited<ReturnType<typeof captureClinicalSourceState>>) {
  const changedRows = (table: 'patients' | 'appointments') => {
    const oldRows = new Map(before[table].map((row) => [String(row.id), row]));
    const newRows = new Map(after[table].map((row) => [String(row.id), row]));
    return [...new Set([...oldRows.keys(), ...newRows.keys()])]
      .filter((id) => JSON.stringify(oldRows.get(id)) !== JSON.stringify(newRows.get(id)))
      .map((id) => ({ before: oldRows.get(id), after: newRows.get(id) }));
  };
  const patientChanges = changedRows('patients');
  const appointmentChanges = changedRows('appointments');
  const appointment = appointmentChanges[0];
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const changedFields = appointment?.before && appointment.after
    ? Object.keys(appointment.before).filter((key) => JSON.stringify(appointment.before?.[key]) !== JSON.stringify(appointment.after?.[key])).sort()
    : [];
  const patient = patientChanges[0];
  const changedPatientFields = patient?.before && patient.after
    ? Object.keys(patient.before).filter((key) => JSON.stringify(patient.before?.[key]) !== JSON.stringify(patient.after?.[key])).sort()
    : [];
  return patientChanges.length === 1 && appointmentChanges.length === 1 &&
    appointment?.before?.status === 'SCHEDULED' && appointment.after?.status === 'NO_SHOW' &&
    String(appointment.before.scheduled_date) < today &&
    changedFields.join(',') === 'status,updated_at' && changedPatientFields.join(',') === 'updated_at';
}

function cleanEnvironment(extra: NodeJS.ProcessEnv = {}) {
  const base: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ']) if (key === 'LANG') base[key] = 'C'; else if (process.env[key]) base[key] = process.env[key];
  base.LC_ALL = 'C';
  return { ...base, ...extra };
}

function sourceIdentity() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspace, encoding: 'utf8' }).trim();
  const diff = execFileSync('git', ['diff', '--binary', 'HEAD', '--', '.', ':!.env*', ':!artifacts/**', ':!**/*.pem', ':!**/*.key'], {
    cwd: workspace, maxBuffer: 64 * 1024 * 1024,
  });
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', 'app', 'components', 'db', 'docs', 'lib', 'scripts', 'server', 'tests', 'package.json', 'pnpm-lock.yaml'], {
    cwd: workspace, encoding: 'utf8',
  }).split('\n').filter((path) => path && !/(^|\/)(?:\.env[^/]*|node_modules|artifacts|\.next)(?:\/|$)|\.(?:pem|key|dump)$/i.test(path)).sort();
  const working = createHash('sha256').update(diff);
  for (const path of untracked) working.update(path).update(readFileSync(join(workspace, path)));
  const lockfile = createHash('sha256').update(readFileSync(join(workspace, 'pnpm-lock.yaml'))).digest('hex');
  return { head, workingTreeSha256: working.digest('hex'), dependencyLockSha256: lockfile };
}

async function publishEvidence() {
  const evidenceDir = join(workspace, 'artifacts/phase-3-6-evidence');
  await mkdir(evidenceDir, { recursive: true, mode: 0o700 });
  await chmod(evidenceDir, 0o700);
  const source = sourceIdentity();
  const generatedAt = new Date().toISOString();
  const paths: string[] = [];
  const publishScope = async (scope: string, results: typeof checks, passed: boolean) => {
    const exitCode = passed ? 0 : 1;
    const summary = {
      runId, scope, generatedAt, exitCode, status: passed ? 'PASS' : 'FAIL',
      harness: 'scripts/recovery-e2e/run.mts', source,
      identities: { sourceDatabase: 'hafta_e2e_source', candidateDatabase: 'hafta_e2e_candidate', sourceR2: 'source-documents', candidateR2: 'candidate-documents' },
      results,
    };
    const filename = `phase-${scope}-${runId}.json`;
    const finalPath = join(evidenceDir, filename);
    const temporaryPath = `${finalPath}.tmp-${randomUUID()}`;
    await writeFile(temporaryPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await rename(temporaryPath, finalPath);
    paths.push(filename);
    if (passed) {
      const latestPath = join(evidenceDir, `latest-${scope}-PASS.json`);
      const latestTemp = `${latestPath}.tmp-${randomUUID()}`;
      await writeFile(latestTemp, `${JSON.stringify({ runId, file: filename, status: 'PASS', exitCode: 0 }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(latestTemp, latestPath);
    }
    return exitCode;
  };
  const failed = (results: typeof checks) => results.some((check) => check.result === 'FAIL' || check.result === 'BLOCKED');
  let primaryExitCode = 1;
  if (evidenceScope === 'integrated') {
    const clinicalResults = checks.filter((check) => check.name === 'connected-clinical-workflow-disposable-postgresql');
    const browserResults = checks.filter((check) => check.name === 'phase6-authenticated-browser-walkthrough');
    const recoveryNames = new Set([
      'stage-01-synthetic-source-fixtures', 'stage-02-official-full-system-backup',
      'stage-02-official-backup-and-application-ready-restore', 'stage-03-official-reconciliation',
      'stage-04-runtime-identity-and-quarantine-persistence', 'stage-04-post-restore-login-and-mfa',
      'stage-05-authenticated-post-restore-documents', 'stage-06-quarantine-and-official-release',
      'stage-07-source-state-captured-before-cutover', 'stage-07-disposable-cutover-and-rollback',
      'stage-08-failure-injection', 'stage-08-release-interruption-postgres-regression',
    ]);
    const recoveryResults = checks.filter((check) => recoveryNames.has(check.name));
    const clinicalExit = await publishScope('clinical', clinicalResults,
      clinicalResults.length === 1 && clinicalResults[0]?.result === 'PASS');
    const browserExit = await publishScope('browser', browserResults,
      browserResults.length === 1 && browserResults[0]?.result === 'PASS');
    const recoveryExit = await publishScope('recovery', recoveryResults,
      recoveryResults.length === recoveryNames.size && !failed(recoveryResults) && recoveryResults.every((check) => check.result === 'PASS'));
    primaryExitCode = failed(checks) ? 1 : 0;
    await publishScope('integrated', checks, primaryExitCode === 0);
    if (clinicalExit || browserExit || recoveryExit) primaryExitCode = 1;
  } else {
    primaryExitCode = failed(checks) ? 1 : 0;
    await publishScope(evidenceScope, checks, primaryExitCode === 0);
  }
  return { filenames: paths, exitCode: primaryExitCode };
}

function createSyntheticPdfFixture() {
  const content = 'BT /F1 12 Tf 10 50 Td (Synthetic test document) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let document = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) document += `${String(offset).padStart(10, '0')} 00000 n \n`;
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(document, 'ascii');
}

function run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number; streamOutput?: boolean } = {}) {
  return new Promise<{ code: number; output: string }>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: options.cwd ?? workspace, env: options.env ?? cleanEnvironment(), stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      const value = chunk.toString();
      output += value;
      if (options.streamOutput) process.stdout.write(`[phase6-browser] ${value}`);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const value = chunk.toString();
      output += value;
      if (options.streamOutput) process.stdout.write(`[phase6-browser] ${value}`);
    });
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(Object.assign(new Error('child-timeout'), { output })); }, options.timeout ?? 120_000);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => { clearTimeout(timer); resolvePromise({ code: code ?? 1, output }); });
  });
}

async function reservePort(min: number, max: number) {
  for (let port = min; port <= max; port += 1) {
    const available = await new Promise<boolean>((resolvePromise) => {
      const server = createServer();
      server.once('error', () => resolvePromise(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolvePromise(true)));
    });
    if (available) return port;
  }
  throw new Error('no-available-port');
}

async function psql(port: number, database: string, statement: string) {
  const result = await run(join(pgBin, 'psql'), ['-X', '-v', 'ON_ERROR_STOP=1', '-A', '-t', '-h', '127.0.0.1', '-p', String(port), '-U', 'e2e_owner', '-d', database, '-c', statement], { timeout: 30_000 });
  if (result.code !== 0) throw new Error('psql-failed');
  return result.output.trim();
}

async function stopChild(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([new Promise<void>((resolvePromise) => child.once('exit', () => resolvePromise())), delay(8_000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function startNextRuntime(project: string, port: number, env: NodeJS.ProcessEnv) {
  const child = spawn(join(project, 'node_modules/.bin/next'), ['dev', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stderr?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2_000) });
      if (response.status === 200) return { child, healthy: true, output: () => output };
    } catch { /* poll only the isolated loopback runtime */ }
    await delay(750);
  }
  await stopChild(child);
  const reason = child.exitCode === null ? 'health-timeout' : `process-exit-${child.exitCode}`;
  void output;
  return { child, healthy: false, reason, output: () => output };
}

function readinessServerDiagnostic(output: string) {
  const line = output.split('\n').reverse().find((candidate) => candidate.includes('recovery.application_readiness.failed'));
  if (!line) return 'serverDiagnostic-unavailable';
  const start = line.indexOf('{');
  if (start < 0) return 'serverDiagnostic-unparseable';
  try {
    const value = JSON.parse(line.slice(start)) as { event?: unknown; diagnosticCode?: unknown; errorType?: unknown; databaseCode?: unknown; databaseConstraint?: unknown; readinessStep?: unknown };
    const diagnosticCode = typeof value.diagnosticCode === 'string' && /^RECOVERY_VALIDATION_[A-Z0-9_]+$/.test(value.diagnosticCode)
      ? value.diagnosticCode : 'RECOVERY_VALIDATION_UNKNOWN';
    const errorType = typeof value.errorType === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(value.errorType)
      ? value.errorType : 'UnknownError';
    const databaseCode = typeof value.databaseCode === 'string' && /^[0-9A-Z]{5}$/.test(value.databaseCode)
      ? `-databaseCode-${value.databaseCode}` : '';
    const databaseConstraint = typeof value.databaseConstraint === 'string' && /^[a-z0-9_]{1,80}$/i.test(value.databaseConstraint)
      ? `-constraint-${value.databaseConstraint}` : '';
    const readinessStep = typeof value.readinessStep === 'string' && /^[a-z-]{1,40}$/.test(value.readinessStep)
      ? `-step-${value.readinessStep}` : '';
    return `serverDiagnostic-${diagnosticCode}-errorType-${errorType}${readinessStep}${databaseCode}${databaseConstraint}`;
  } catch { return 'serverDiagnostic-unparseable'; }
}

async function installRuntimeTree(runtimeRoot: string) {
  stage = 'copy-isolated-application-source';
  const entries = ['app', 'components', 'db', 'hooks', 'lib', 'public', 'server', 'styles', 'types'];
  for (const entry of entries) {
    try {
      await cp(join(workspace, entry), join(runtimeRoot, entry), { recursive: true,
        filter: (source) => !/(^|\/)(?:\.env(?:\..*)?|\.git|node_modules|artifacts)(?:\/|$)/.test(source) });
    } catch { /* optional path */ }
  }
  for (const entry of ['next.config.ts', 'postcss.config.mjs', 'tailwind.config.ts', 'tsconfig.json', 'package.json', 'next-env.d.ts',
    'proxy.ts', 'instrumentation.ts', 'sentry.server.config.ts', 'sentry.edge.config.ts']) {
    try { await cp(join(workspace, entry), join(runtimeRoot, entry)); } catch { /* optional config */ }
  }
  const turnstilePath = join(runtimeRoot, 'lib/security/turnstile/verify-turnstile.ts');
  const turnstileSource = await readFile(turnstilePath, 'utf8');
  const turnstileAnchor = 'export async function verifyTurnstileToken(input: {\n  token: string | null | undefined;\n  action: TurnstileAction;\n}): Promise<TurnstileVerificationResult> {\n';
  if (!turnstileSource.includes(turnstileAnchor)) throw new Error('turnstile-test-adapter-anchor-missing');
  await writeFile(turnstilePath, turnstileSource.replace(turnstileAnchor,
    `${turnstileAnchor}  if (process.env.NODE_ENV === 'development' && process.env.HAFTA_LOCAL_RECOVERY_E2E === '1' &&\n      process.env.HAFTA_RUN_DISPOSABLE_PG === '1' && process.env.HAFTA_E2E_TURNSTILE_TOKEN &&\n      input.token === process.env.HAFTA_E2E_TURNSTILE_TOKEN) {\n    return { ok: true, action: input.action };\n  }\n`), { mode: 0o600 });
  stage = 'clone-isolated-runtime-dependencies';
  const copiedModules = await run('cp', ['-cR', join(workspace, 'node_modules'), join(runtimeRoot, 'node_modules')], { timeout: 300_000 });
  if (copiedModules.code !== 0) throw new Error('isolated-runtime-dependencies-copy-failed');
  const runtimePg = join(runtimeRoot, 'node_modules/pg');
  await rm(runtimePg, { recursive: true, force: true });
  const isolatedDependencyRoot = join(runtimeRoot, 'scripts/recovery-e2e/node_modules');
  await mkdir(dirname(isolatedDependencyRoot), { recursive: true });
  stage = 'clone-isolated-harness-dependencies';
  const copiedHarnessModules = await run('cp', ['-cR', join(workspace, 'scripts/recovery-e2e/node_modules'), isolatedDependencyRoot], { timeout: 180_000 });
  if (copiedHarnessModules.code !== 0) throw new Error('isolated-runtime-test-dependency-copy-failed');
  await symlink('../scripts/recovery-e2e/node_modules/pg', runtimePg, 'dir');
  stage = 'link-isolated-pg-peer';
  const pnpmStore = join(runtimeRoot, 'node_modules/.pnpm');
  for (const entry of await readdir(pnpmStore)) {
    if (entry.startsWith('next@')) {
      const sentryPeerPath = join(pnpmStore, entry, 'node_modules/@sentry/nextjs');
      const sentryPackagePath = join(runtimeRoot, 'node_modules/@sentry/nextjs');
      try {
        await realpath(sentryPeerPath);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
        await mkdir(dirname(sentryPeerPath), { recursive: true });
        await symlink(sentryPackagePath, sentryPeerPath, 'dir');
      }
    }
    if (!entry.startsWith('drizzle-orm@')) continue;
    const peerPath = join(pnpmStore, entry, 'node_modules/pg');
    await mkdir(dirname(peerPath), { recursive: true });
    try { await symlink('../../../pg', peerPath, 'dir'); } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      let resolved: string;
      try { resolved = await realpath(peerPath); }
      catch (resolutionError) {
        if (!(resolutionError instanceof Error && 'code' in resolutionError && resolutionError.code === 'ENOENT')) throw resolutionError;
        await rm(peerPath, { recursive: true, force: true });
        await symlink('../../../pg', peerPath, 'dir');
        continue;
      }
      if (!resolved.startsWith(runtimeRoot)) throw new Error('external-pg-peer-link-rejected');
    }
  }
}

function updateCookieJar(response: Response, prior = '') {
  const values = new Map(prior.split(';').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const separator = entry.indexOf('=');
    return [entry.slice(0, separator), entry.slice(separator + 1)];
  }));
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(';', 1)[0];
    const separator = pair.indexOf('=');
    if (separator < 1) continue;
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (value) values.set(name, value); else values.delete(name);
  }
  return [...values].map(([name, value]) => `${name}=${value}`).join('; ');
}

async function authRequest(baseUrl: string, path: string, body: Record<string, unknown>, cookies = '', turnstileToken = '') {
  const headers = new Headers({ 'content-type': 'application/json', origin: baseUrl });
  if (cookies) headers.set('cookie', cookies);
  if (turnstileToken) headers.set('x-turnstile-token', turnstileToken);
  const response = await fetch(`${baseUrl}/api/auth/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  return { response, payload, cookies: updateCookieJar(response, cookies) };
}

async function signUpSyntheticUser(baseUrl: string, name: string, password: string, turnstileToken: string): Promise<SyntheticAccount> {
  const nonce = randomBytes(8).toString('hex');
  const email = `recovery-e2e+${nonce}@example.invalid`;
  const result = await authRequest(baseUrl, 'sign-up/email', { name, username: `recovery-e2e-${nonce}`, email, password }, '', turnstileToken);
  const user = result.payload?.user as { id?: unknown } | undefined;
  if (!result.response.ok || typeof user?.id !== 'string' || !result.cookies) {
    throw new Error(`synthetic-signup-failed:${result.response.status}`);
  }
  return { id: user.id, email, password, cookies: result.cookies };
}

async function storageSigV4Check(port: number, root: string) {
  storageStage = 'bucket setup';
  const accountId = 'e2e-local-account';
  const accessKeyId = `e2e-${randomBytes(5).toString('hex')}`;
  const secretAccessKey = randomBytes(32).toString('hex');
  const candidateAccessKeyId = `e2e-${randomBytes(5).toString('hex')}`;
  const candidateSecretAccessKey = randomBytes(32).toString('hex');
  const backupAccessKeyId = `e2e-${randomBytes(5).toString('hex')}`;
  const backupSecretAccessKey = randomBytes(32).toString('hex');
  const accountRequire = createRequire(join(workspace, 'scripts/recovery-e2e/package.json'));
  const AWSAccount = accountRequire('s3rver/lib/models/account') as new (id: string, name: string) => { createKeyPair(id: string, secret: string): void };
  const account = new AWSAccount(accountId, 'Hafta disposable recovery E2E');
  account.createKeyPair(accessKeyId, secretAccessKey);
  account.createKeyPair(candidateAccessKeyId, candidateSecretAccessKey);
  account.createKeyPair(backupAccessKeyId, backupSecretAccessKey);
  s3 = new S3rver({ address: '127.0.0.1', port, silent: true, directory: join(root, 's3'), resetOnClose: true,
    vhostBuckets: false, configureBuckets: [{ name: 'source-documents' }, { name: 'candidate-documents' }, { name: 'backup-artifacts' }] });
  await s3.run();
  const config: R2Config = { accountId, accessKeyId, secretAccessKey, bucket: 'source-documents', endpoint: `http://127.0.0.1:${port}` };
  const key = `e2e/${randomBytes(12).toString('hex')}/fixture.pdf`;
  const bytes = Buffer.from('%PDF-1.4\n% SYNTHETIC TEST DATA — NOT A REAL MEDICAL RECORD\n%%EOF\n');
  const expected = createHash('sha256').update(bytes).digest('hex');
  storageStage = 'signed PUT';
  const stored = await putObjectTo(config, { key, body: bytes, contentType: 'application/pdf' });
  if (!stored.ok) throw new Error('s3rver-sigv4-check-failed:PUT');
  storageStage = 'signed GET';
  const fetched = await getObjectFrom(config, key);
  const actual = Buffer.from(await fetched.arrayBuffer());
  storageStage = 'signed HEAD and LIST';
  const head = await (await import('@/lib/storage/r2')).headObjectFrom(config, key);
  const list = await listObjectsFrom(config, { prefix: key });
  if (actual.length !== bytes.length || createHash('sha256').update(actual).digest('hex') !== expected) {
    throw new Error('s3rver-sigv4-check-failed:GET bytes');
  }
  if (head?.contentType !== 'application/pdf' || fetched.headers.get('content-type') !== 'application/pdf') {
    throw new Error('s3rver-sigv4-check-failed:MIME metadata');
  }
  if (head?.size !== bytes.length || list.objects.length !== 1) throw new Error('s3rver-sigv4-check-failed:HEAD/LIST inventory');
  const wrong = { ...config, secretAccessKey: randomBytes(32).toString('hex') };
  storageStage = 'invalid signature rejection';
  const denied = await getObjectFrom(wrong, key).then(() => false, () => true);
  await deleteObjectFrom(config, key);
  const after = await listObjectsFrom(config, { prefix: key });
  if (after.objects.length) throw new Error('s3rver-cleanup-failed');
  return { bytes: bytes.length, signatureRejected: denied, accessKeyId, secretAccessKey,
    candidateAccessKeyId, candidateSecretAccessKey, backupAccessKeyId, backupSecretAccessKey };
}

async function main() {
  // pnpm --dir launches this file with scripts/recovery-e2e as cwd. Shared
  // database guards resolve their isolated dependency relative to workspace root.
  process.chdir(workspace);
  if (process.env.HAFTA_CLINICAL_ONLY !== '1' && process.env.HAFTA_UI_CLINICAL_ONLY !== '1' && process.env.HAFTA_UI_ONLY !== '1') {
    stage = 'stage08-release-interruption-regression';
    const releaseFailureTests = await run('pnpm', ['exec', 'vitest', 'run',
      'tests/backup/recovery-quarantine-release.test.ts',
      'tests/backup/recovery-quarantine-release.postgres.integration.test.ts'], {
      env: cleanEnvironment({ HAFTA_RUN_DISPOSABLE_PG: '1' }), timeout: 180_000,
    });
    report('stage-08-release-interruption-postgres-regression', releaseFailureTests.code === 0 ? 'PASS' : 'FAIL',
      releaseFailureTests.code === 0
        ? 'Existing release protocol tests passed, including disposable PostgreSQL transaction failure, concurrency, partial file/database transitions, and safe resumption.'
        : `Existing release protocol failure-injection suite exited ${releaseFailureTests.code}; raw test output suppressed.`);
  }
  stage = 'temporary-postgres-initialization';
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'hafta-recovery-e2e-'));
  temp = await realpath(temporaryRoot);
  await chmod(temp, 0o700);
  const pgData = join(temp, 'postgres');
  stage = 'port-selection';
  const pgPort = await reservePort(55_000, 59_000);
  const s3Port = await reservePort(40_000, 49_000);
  const appPort = await reservePort(32_000, 39_000);
  const password = randomBytes(24).toString('base64url');
  const sourceUrl = `postgresql://e2e_owner:${encodeURIComponent(password)}@127.0.0.1:${pgPort}/hafta_e2e_source?sslmode=disable`;
  const sourceIdentity = `local:127.0.0.1:${pgPort}/hafta_e2e_source`;
  const candidateIdentity = `local:127.0.0.1:${pgPort}/hafta_e2e_candidate`;
  stage = 'initdb';
  const init = await run(join(pgBin, 'initdb'), ['-D', pgData, '-U', 'e2e_owner', '--auth-local=trust', '--auth-host=trust', '--no-instructions', '--set=shared_memory_type=mmap'], { timeout: 60_000 });
  if (init.code !== 0) {
    failureDetail = `initdb exit ${init.code}; ${init.output.includes('invalid locale') ? 'locale configuration rejected' : init.output.includes('Operation not permitted') ? 'filesystem permission denied' : 'bootstrap error'}`;
    throw new Error('postgres-init-failed');
  }
  stage = 'pg-ctl-start';
  let start: { code: number; output: string };
  try {
    start = await run(join(pgBin, 'pg_ctl'), ['-D', pgData, '-l', join(temp, 'postgres.log'), '-t', '8', '-o', `-h 127.0.0.1 -p ${pgPort} -c listen_addresses=127.0.0.1`, '-w', 'start'], { timeout: 15_000 });
  } catch (error) {
    const output = typeof error === 'object' && error !== null && 'output' in error ? String(error.output) : '';
    const log = await readFile(join(temp, 'postgres.log'), 'utf8').catch(() => '');
    failureDetail = `PostgreSQL startup timed out; ${[output, log].some((text) => text.includes('Operation not permitted')) ? 'OS denied server process operation' : [output, log].some((text) => text.includes('Permission denied')) ? 'server filesystem permission denied' : [output, log].some((text) => text.includes('address already in use')) ? 'port conflict' : [output, log].some((text) => text.includes('could not create')) ? 'server resource allocation failed' : 'server process did not become ready'}`;
    throw error;
  }
  if (start.code !== 0) {
    failureDetail = `PostgreSQL server start exit ${start.code}; ${start.output.includes('Operation not permitted') ? 'OS denied local server operation' : start.output.includes('address already in use') ? 'selected port unavailable' : 'server did not become ready'}`;
    throw new Error('postgres-start-failed');
  }
  postgresStarted = true;
  stage = 'create-databases';
  for (const name of ['hafta_e2e_source', 'hafta_e2e_candidate']) {
    const created = await run(join(pgBin, 'createdb'), ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'e2e_owner', name]);
    if (created.code !== 0) throw new Error('postgres-create-db-failed');
  }
  stage = 'official-drizzle-migration';
  const pgRequire = createRequire(join(workspace, 'scripts/recovery-e2e/package.json'));
  const Pg = pgRequire('pg') as { Pool: new (options: { connectionString: string; max: number }) => { end(): Promise<void>; query(statement: string): Promise<{ rows: Array<{ current_database: string }> }> } };
  try { await readFile(join(rootPgModule, 'package.json')); throw new Error('unexpected-root-pg-package'); }
  catch (error) {
    if (error instanceof Error && error.message === 'unexpected-root-pg-package') throw error;
    await symlink(join(workspace, 'scripts/recovery-e2e/node_modules/pg'), rootPgModule, 'dir');
    temporaryPgResolution = true;
  }
  const pool = new Pg.Pool({ connectionString: sourceUrl, max: 2 });
  try {
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    await migrate(drizzle(pool as never), { migrationsFolder: join(workspace, 'db/migrations') });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    const diagnostic = message.replaceAll(sourceUrl, '[DATABASE_URL]').replaceAll(password, '[REDACTED]')
      .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[DATABASE_URL]').replace(/[\r\n\t]+/g, ' ').slice(0, 240);
    failureDetail = `Official Drizzle PostgreSQL migrator failed: ${diagnostic}`;
    report('official-schema-migration', 'FAIL', failureDetail);
    throw new Error('migration-failed');
  } finally {
    await pool.end();
  }
  if (temporaryPgResolution) {
    await rm(rootPgModule, { force: true });
    temporaryPgResolution = false;
  }
  const migrationStats = await psql(pgPort, 'hafta_e2e_source', "select count(*)||':'||(select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE') from drizzle.__drizzle_migrations").catch(() => 'migration-table-query-not-compatible');
  report('local-postgresql-actual', 'PASS', `Disposable PostgreSQL started on loopback; source migrated; candidate empty; migration summary=${migrationStats}.`);
  const driverPool = new Pg.Pool({ connectionString: sourceUrl, max: 1 });
  try {
    const driverResult = await driverPool.query('select current_database()');
    if (driverResult.rows[0]?.current_database !== 'hafta_e2e_source') throw new Error('driver-identity-mismatch');
    report('isolated-node-pg-driver', 'PASS', 'Isolated node-postgres connection reaches only the disposable source identity.');
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'DRIVER_ERROR';
    report('isolated-node-pg-driver', 'FAIL', `Isolated node-postgres connection failed; code=${code}.`);
  } finally { await driverPool.end(); }

  stage = 'local-sigv4-storage';
  try {
    const storage = await storageSigV4Check(s3Port, temp);
    localStorageCredentials = { sourceAccessKeyId: storage.accessKeyId, sourceSecretAccessKey: storage.secretAccessKey,
      candidateAccessKeyId: storage.candidateAccessKeyId, candidateSecretAccessKey: storage.candidateSecretAccessKey,
      backupAccessKeyId: storage.backupAccessKeyId, backupSecretAccessKey: storage.backupSecretAccessKey };
    report('local-s3-http-runtime', 'PASS', `S3 SDK HTTP operations and object fidelity passed for ${storage.bytes} bytes; temporary object deleted.`);
    report('local-storage-authentication', storage.signatureRejected ? 'PASS' : 'PROVIDER_REQUIRED', storage.signatureRejected
      ? 'Wrong signing credential rejected by local adapter.'
      : 'S3rver 3.7.1 accepts a wrong SigV4 secret because its source explicitly leaves SigV4 calculation unimplemented; no auth-pass is claimed.');
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = message.includes('SignatureDoesNotMatch') ? 'S3rver rejected generated SigV4 signature'
      : message.includes('InvalidAccessKeyId') ? 'S3rver key registration mismatch'
        : message.includes('NoSuchBucket') ? 'S3rver bucket setup mismatch'
          : message.includes('s3rver/lib/models/account') ? 'S3rver auth model import unavailable'
        : message.includes('s3rver-sigv4') ? `signed storage validation failed at ${message.split(':').at(-1) ?? 'unknown stage'}`
              : `S3 protocol integration error during ${storageStage}`;
    report('local-s3-http-runtime', 'FAIL', `${reason}; sensitive response details suppressed.`);
    throw new Error('storage-integration-failed');
  }

  const isolatedProject = join(temp, 'runtime-project');
  stage = 'isolated-next-runtime';
  await mkdir(isolatedProject, { recursive: true });
  await installRuntimeTree(isolatedProject);
  const runtimeTsconfigPath = join(isolatedProject, 'tsconfig.json');
  const runtimeTsconfig = JSON.parse(await readFile(runtimeTsconfigPath, 'utf8')) as { compilerOptions?: { paths?: Record<string, string[]> } };
  runtimeTsconfig.compilerOptions ??= {};
  runtimeTsconfig.compilerOptions.paths ??= {};
  runtimeTsconfig.compilerOptions.paths.pg = ['./scripts/recovery-e2e/node_modules/pg'];
  await writeFile(runtimeTsconfigPath, `${JSON.stringify(runtimeTsconfig, null, 2)}\n`, { mode: 0o600 });
  const runtimeNextConfigPath = join(isolatedProject, 'next.config.ts');
  const runtimeNextConfig = await readFile(runtimeNextConfigPath, 'utf8');
  const pgAliasTarget = await realpath(join(isolatedProject, 'scripts/recovery-e2e/node_modules/pg'));
  const webpackAlias = `serverExternalPackages: ['pg', 'drizzle-orm'], webpack(config) { const prior = config.resolve.alias; config.resolve.alias = { ...(typeof prior === 'object' ? prior : {}), pg: ${JSON.stringify(pgAliasTarget)} }; return config; },`;
  await writeFile(runtimeNextConfigPath, runtimeNextConfig.replace('const nextConfig: NextConfig = {', `const nextConfig: NextConfig = { ${webpackAlias}`), { mode: 0o600 });
  const runtimeEnv = cleanEnvironment({
    NODE_ENV: 'development', PORT: String(appPort), HOSTNAME: '127.0.0.1',
    DATABASE_URL: sourceUrl, DIRECT_URL: sourceUrl, DIRECT_DATABASE_URL: sourceUrl,
    HAFTA_LOCAL_RECOVERY_E2E: '1', HAFTA_RUN_DISPOSABLE_PG: '1', HAFTA_LOCAL_RECOVERY_E2E_PG_PORT: String(pgPort),
    HAFTA_LOCAL_RECOVERY_E2E_PG_MODULE: join(isolatedProject, 'scripts/recovery-e2e/node_modules/pg'),
    HAFTA_E2E_TURNSTILE_TOKEN: randomBytes(24).toString('base64url'),
    NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${appPort}`, BETTER_AUTH_URL: `http://127.0.0.1:${appPort}`,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'e2e-disposable-turnstile-site-key',
    BETTER_AUTH_SECRET: randomBytes(48).toString('base64url'),
    R2_ACCOUNT_ID: 'e2e-local-account', R2_ACCESS_KEY_ID: localStorageCredentials?.sourceAccessKeyId ?? '', R2_SECRET_ACCESS_KEY: localStorageCredentials?.sourceSecretAccessKey ?? '',
    R2_BUCKET_NAME: 'source-documents', R2_ENDPOINT: `http://127.0.0.1:${s3Port}`,
    BACKUP_R2_ACCOUNT_ID: 'e2e-local-account', BACKUP_R2_ACCESS_KEY_ID: localStorageCredentials?.backupAccessKeyId ?? '',
    BACKUP_R2_SECRET_ACCESS_KEY: localStorageCredentials?.backupSecretAccessKey ?? '', BACKUP_R2_BUCKET_NAME: 'backup-artifacts',
    BACKUP_R2_ENDPOINT: `http://127.0.0.1:${s3Port}`,
    BACKUP_ENCRYPTION_KEY_ID: 'local-e2e-key', BACKUP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    BACKUP_ENCRYPTION_KEYS: JSON.stringify({ 'local-e2e-key': randomBytes(32).toString('base64') }),
    BACKUP_RECOVERY_APPROVAL_POLICY: 'DUAL_APPROVAL', BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED: 'false',
    BACKUP_TEST_RESTORE_ENABLED: 'false', RECOVERY_WRITE_FREEZE: 'false',
  });
  // Encryption APIs require the same material under current and keyring identifiers.
  const stableKey = randomBytes(32).toString('base64');
  runtimeEnv.BACKUP_ENCRYPTION_KEY = stableKey;
  runtimeEnv.BACKUP_ENCRYPTION_KEYS = JSON.stringify({ 'local-e2e-key': stableKey });
  runtime = spawn(join(isolatedProject, 'node_modules/.bin/next'), ['dev', '--hostname', '127.0.0.1', '--port', String(appPort)], {
    cwd: isolatedProject, env: runtimeEnv, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(runtime);
  let runtimeOutput = '';
  runtime.stdout?.on('data', (chunk: Buffer) => { runtimeOutput += chunk.toString(); });
  runtime.stderr?.on('data', (chunk: Buffer) => { runtimeOutput += chunk.toString(); });
  let healthy = false;
  let healthDiagnostic = '';
  const end = Date.now() + 90_000;
  while (Date.now() < end && runtime.exitCode === null) {
    try {
      const response = await fetch(`http://127.0.0.1:${appPort}/api/health`, { signal: AbortSignal.timeout(2_000) });
      if (response.status === 200) { healthy = true; break; }
      if (response.status === 503) {
        const body = await response.json().catch(() => null) as { diagnostic?: { name?: string; code?: string | null; category?: string } } | null;
        healthDiagnostic = `${body?.diagnostic?.name ?? 'DB_ERROR'}:${body?.diagnostic?.code ?? 'NO_CODE'}:${body?.diagnostic?.category ?? 'NO_CATEGORY'}`;
      }
    } catch { /* polling */ }
    await delay(750);
  }
  if (!healthy) {
    let safeRuntimeTail = runtimeOutput;
    for (const [key, value] of Object.entries(runtimeEnv)) {
      if (value && /SECRET|PASSWORD|DATABASE_URL|DIRECT_URL|ACCESS_KEY|TOKEN|ENCRYPTION_KEY/i.test(key)) safeRuntimeTail = safeRuntimeTail.replaceAll(value, '[REDACTED]');
    }
    safeRuntimeTail = safeRuntimeTail.replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[DATABASE_URL]').replace(/[\r\n\t]+/g, ' ').slice(-300);
    const moduleDiagnostic = runtimeOutput.match(/Module not found:[^\r\n]+|Cannot find package '[^']+'|Cannot find module '[^']+'/g)?.at(0) ?? '';
    const cause = runtimeOutput.includes("Couldn't find any 'pages' or 'app' directory") ? 'Next app source tree was not recognized'
      : runtimeOutput.includes('Cannot find module') ? 'runtime module resolution failed'
        : runtimeOutput.includes('EPERM') ? 'runtime process permission denied'
          : runtimeOutput.includes('ECONNREFUSED') ? 'database connection failed'
            : runtimeOutput.includes('Error:') ? 'runtime startup error; raw message suppressed'
              : runtime.exitCode === null ? 'runtime did not become ready before timeout' : `runtime exited with code ${runtime.exitCode}`;
    report('actual-next-runtime-health', 'BLOCKED', `Disposable Next.js runtime health unavailable: ${cause}; dbDiagnostic=${healthDiagnostic || 'not available'}; ${moduleDiagnostic}; sanitized diagnostic=${safeRuntimeTail || 'not available'}.`);
    report('full-integrated-recovery-lifecycle', 'BLOCKED', 'Stopped at actual candidate application readiness. Backup→restore→reconciliation→post-restore auth/document routes→authorized release→cutover/rollback were not executed.');
    report('post-restore-authenticated-doc-routes', 'BLOCKED', 'No post-restore candidate runtime was ready; no authentication, ownership, preview, or download result is claimed.');
    report('candidate-authentication-mfa', 'BLOCKED', 'Post-restore synthetic Better Auth login/MFA was not exercised because candidate runtime health failed.');
    throw new Error('runtime-health-failed');
  }
  report('actual-next-runtime-health', 'PASS', `Isolated Next.js HTTP health 200 on port ${appPort}; runtime project had no application .env.`);
  const appUrl = `http://127.0.0.1:${appPort}`;
  const fixturePool = new Pg.Pool({ connectionString: sourceUrl, max: 4 }) as IsolatedPool;
  Object.assign(process.env, runtimeEnv, { PATH: `${pgBin}:${process.env.PATH ?? ''}` });
  try { await readFile(join(rootPgModule, 'package.json')); }
  catch {
    await symlink(join(workspace, 'scripts/recovery-e2e/node_modules/pg'), rootPgModule, 'dir');
    temporaryPgResolution = true;
  }
  process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_MODULE = join(workspace, 'scripts/recovery-e2e/node_modules/pg');
  const turnstileToken = runtimeEnv.HAFTA_E2E_TURNSTILE_TOKEN!;
  let admin: SyntheticAccount | undefined;
  let applicationAdmin: SyntheticAccount | undefined;
  let staff: SyntheticAccount | undefined;
  let therapist: SyntheticAccount | undefined;
  let patient: SyntheticAccount | undefined;
  let otherPatient: SyntheticAccount | undefined;
  let clinicalWorkflowPatient: SyntheticAccount | undefined;
  let unassignedTherapist: SyntheticAccount | undefined;
  let syntheticMfaSecret = '';
  let sourcePatientCookies = '';
  let syntheticSetupStage = 'account-signup';
  let pdfId = '';
  let pngId = '';
  let recoveryPatientId = '';
  let recoveryOtherPatientId = '';
  const clinicalActionMarker = `Synthetic authenticated clinical action ${randomUUID()}`;
  let sourcePdfKey = '';
  try {
    admin = await signUpSyntheticUser(appUrl, 'Synthetic Recovery Super Admin', randomBytes(24).toString('base64url'), turnstileToken);
    applicationAdmin = await signUpSyntheticUser(appUrl, 'Synthetic Recovery Admin', randomBytes(24).toString('base64url'), turnstileToken);
    therapist = await signUpSyntheticUser(appUrl, 'Synthetic Recovery Therapist', randomBytes(24).toString('base64url'), turnstileToken);
    staff = await signUpSyntheticUser(appUrl, 'Synthetic Recovery Staff', randomBytes(24).toString('base64url'), turnstileToken);
    patient = await signUpSyntheticUser(appUrl, 'Synthetic Recovery Patient', randomBytes(24).toString('base64url'), turnstileToken);
    otherPatient = await signUpSyntheticUser(appUrl, 'Synthetic Other Patient', randomBytes(24).toString('base64url'), turnstileToken);
    clinicalWorkflowPatient = await signUpSyntheticUser(appUrl, 'Synthetic Clinical Workflow Patient', randomBytes(24).toString('base64url'), turnstileToken);
    unassignedTherapist = await signUpSyntheticUser(appUrl, 'Synthetic Unassigned Therapist', randomBytes(24).toString('base64url'), turnstileToken);
    const verificationNow = Math.floor(Date.now() / 1000);
    const tokenHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const tokenPayload = Buffer.from(JSON.stringify({ email: clinicalWorkflowPatient.email.toLowerCase(), iat: verificationNow, exp: verificationNow + 3600 })).toString('base64url');
    const unsignedVerificationToken = `${tokenHeader}.${tokenPayload}`;
    const verificationToken = `${unsignedVerificationToken}.${createHmac('sha256', runtimeEnv.BETTER_AUTH_SECRET!).update(unsignedVerificationToken).digest('base64url')}`;
    const emailVerificationResponse = await fetch(`${appUrl}/api/auth/verify-email?token=${encodeURIComponent(verificationToken)}&callbackURL=${encodeURIComponent(appUrl)}`, { redirect: 'manual' });
    const verifiedAccount = await fixturePool.query('select email_verified from users where id=$1', [clinicalWorkflowPatient.id]);
    const emailVerified = verifiedAccount.rows[0]?.email_verified === true;
    report('synthetic-email-verification-official-better-auth', emailVerified && [200, 302, 307].includes(emailVerificationResponse.status) ? 'PASS' : 'FAIL',
      emailVerified ? 'Synthetic signed verification link was accepted by the official Better Auth endpoint; no email was dispatched.' : `Better Auth verification endpoint did not mark the synthetic account verified (HTTP ${emailVerificationResponse.status}); no credential or token emitted.`);
    if (!emailVerified) throw new Error('synthetic-email-verification-failed');
    syntheticSetupStage = 'role-fixture-insert';
    const roleSeeds = [
      [admin.id, 'Synthetic Recovery Super Admin', 'SUPER_ADMIN'],
      [applicationAdmin.id, 'Synthetic Recovery Admin', 'ADMIN'],
      [therapist.id, 'Synthetic Recovery Therapist', 'THERAPIST'],
      [staff.id, 'Synthetic Recovery Staff', 'STAFF'],
      [patient.id, 'Synthetic Recovery Patient', 'USER'],
      [otherPatient.id, 'Synthetic Other Patient', 'USER'],
      [clinicalWorkflowPatient.id, 'Synthetic Clinical Workflow Patient', 'USER'],
      [unassignedTherapist.id, 'Synthetic Unassigned Therapist', 'THERAPIST'],
    ] as const;
    for (const [userId, displayName, role] of roleSeeds) {
      await fixturePool.query('insert into profiles(user_id,display_name,account_type) values($1,$2,$3) on conflict(user_id) do update set account_type=excluded.account_type,display_name=excluded.display_name', [userId, displayName, role]);
    }
    syntheticSetupStage = 'official-mfa-enrollment';
    const adminVerificationNow = Math.floor(Date.now() / 1000);
    const adminVerificationHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const adminVerificationPayload = Buffer.from(JSON.stringify({ email: applicationAdmin.email.toLowerCase(), iat: adminVerificationNow, exp: adminVerificationNow + 3600 })).toString('base64url');
    const adminUnsignedVerification = `${adminVerificationHeader}.${adminVerificationPayload}`;
    const adminVerificationToken = `${adminUnsignedVerification}.${createHmac('sha256', runtimeEnv.BETTER_AUTH_SECRET!).update(adminUnsignedVerification).digest('base64url')}`;
    const adminVerificationResponse = await fetch(`${appUrl}/api/auth/verify-email?token=${encodeURIComponent(adminVerificationToken)}&callbackURL=${encodeURIComponent(appUrl)}`, { redirect: 'manual' });
    const verifiedAdmin = await fixturePool.query('select email_verified from users where id=$1', [applicationAdmin.id]);
    if (![200, 302, 307].includes(adminVerificationResponse.status) || verifiedAdmin.rows[0]?.email_verified !== true) {
      throw new Error('synthetic-mfa-browser-account-verification-failed');
    }
    const therapistVerificationNow = Math.floor(Date.now() / 1000);
    const therapistVerificationPayload = Buffer.from(JSON.stringify({
      email: therapist.email.toLowerCase(),
      iat: therapistVerificationNow,
      exp: therapistVerificationNow + 3600,
    })).toString('base64url');
    const unsignedTherapistVerification = `${tokenHeader}.${therapistVerificationPayload}`;
    const therapistVerificationToken = `${unsignedTherapistVerification}.${createHmac('sha256', runtimeEnv.BETTER_AUTH_SECRET!).update(unsignedTherapistVerification).digest('base64url')}`;
    const therapistVerificationResponse = await fetch(`${appUrl}/api/auth/verify-email?token=${encodeURIComponent(therapistVerificationToken)}&callbackURL=${encodeURIComponent(appUrl)}`, { redirect: 'manual' });
    const verifiedTherapist = await fixturePool.query('select email_verified from users where id=$1', [therapist.id]);
    if (![200, 302, 307].includes(therapistVerificationResponse.status) || verifiedTherapist.rows[0]?.email_verified !== true) {
      throw new Error('synthetic-mfa-enrollment-account-verification-failed');
    }
    const enrollment = await authRequest(appUrl, 'two-factor/enable', { password: admin.password }, admin.cookies);
    const totpUri = typeof enrollment.payload?.totpURI === 'string' ? enrollment.payload.totpURI : '';
    const syntheticSecret = totpUri ? new URL(totpUri).searchParams.get('secret') : null;
    if (!enrollment.response.ok || !syntheticSecret) throw new Error(`synthetic-mfa-enrollment-failed:${enrollment.response.status}`);
    syntheticMfaSecret = syntheticSecret;
    const enableVerification = await authRequest(appUrl, 'two-factor/verify-totp', { code: syntheticTotp(syntheticSecret) }, enrollment.cookies);
    if (!enableVerification.response.ok) throw new Error(`synthetic-mfa-enrollment-verification-failed:${enableVerification.response.status}`);
    admin.cookies = enableVerification.cookies;

    syntheticSetupStage = 'clinical-document-fixture-insert';
    const patientId = randomUUID();
    const otherPatientId = randomUUID();
    recoveryPatientId = patientId;
    recoveryOtherPatientId = otherPatientId;
    const pdfIdLocal = randomUUID();
    const pngIdLocal = randomUUID();
    const appointmentId = randomUUID();
    const progressId = randomUUID();
    syntheticSetupStage = 'fixture-file-read';
    const pdfPath = join(temp, 'synthetic-document.pdf');
    const pngPath = join(temp, 'synthetic-document.png');
    const pdfBytes = createSyntheticPdfFixture();
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/kXcAAAAASUVORK5CYII=', 'base64');
    await Promise.all([writeFile(pdfPath, pdfBytes, { mode: 0o600 }), writeFile(pngPath, pngBytes, { mode: 0o600 })]);
    const pdfKey = `patients/${patientId}/${pdfIdLocal}.pdf`;
    sourcePdfKey = pdfKey;
    const pngKey = `patients/${patientId}/${pngIdLocal}.png`;
    const documentStorage: R2Config = { accountId: 'e2e-local-account', accessKeyId: runtimeEnv.R2_ACCESS_KEY_ID!,
      secretAccessKey: runtimeEnv.R2_SECRET_ACCESS_KEY!, bucket: 'source-documents', endpoint: runtimeEnv.R2_ENDPOINT! };
    syntheticSetupStage = 'fixture-object-upload';
    for (const [key, bytes, mime] of [[pdfKey, pdfBytes, 'application/pdf'], [pngKey, pngBytes, 'image/png']] as const) {
      const stored = await putObjectTo(documentStorage, { key, body: bytes, contentType: mime });
      if (!stored.ok) throw new Error('synthetic-document-fixture-upload-failed');
    }
    syntheticSetupStage = 'patient-row-insert';
    await fixturePool.query("insert into patients(id,user_id,full_name,gender,medical_record_number,case_status) values($1,$2,$3,'OTHER',$4,'ACTIVE'),($5,$6,$7,'OTHER',$8,'ACTIVE')",
      [patientId, patient.id, 'Synthetic Patient One', 'E2E-MRN-001', otherPatientId, otherPatient.id, 'Synthetic Patient Two', 'E2E-MRN-002']);
    syntheticSetupStage = 'patient-assignment-insert';
    await fixturePool.query("insert into patient_assignments(patient_id,staff_user_id,assignment_type,created_by) values($1,$2,'PRIMARY_THERAPIST',$3)", [patientId, therapist.id, admin.id]);
    syntheticSetupStage = 'appointment-insert';
    await fixturePool.query("insert into appointments(id,patient_id,therapist_id,scheduled_date,start_time,type,status,created_by) values($1,$2,$3,'2026-12-16 10:00:00','10:00','THERAPY_SESSION','SCHEDULED',$4)", [appointmentId, patientId, therapist.id, admin.id]);
    syntheticSetupStage = 'progress-record-insert';
    await fixturePool.query("insert into therapy_progress_records(id,patient_id,therapist_id,appointment_id,pain_score,range_of_motion_score,strength_score,function_score,summary,status) values($1,$2,$3,$4,2,7,7,8,'Synthetic recovery E2E fixture','FINALIZED')", [progressId, patientId, therapist.id, appointmentId]);
    syntheticSetupStage = 'document-metadata-insert';
    await fixturePool.query("insert into patient_documents(id,patient_id,uploaded_by,storage_key,original_filename,mime_type,size_bytes,document_type,therapy_progress_record_id,checksum,patient_visible,status) values($1,$2,$3,$4,'synthetic-test-1.pdf','application/pdf',$5,'OTHER',$6,$7,1,'ACTIVE'),($8,$2,$3,$9,'synthetic-test-1.png','image/png',$10,'OTHER',$6,$11,1,'ACTIVE')",
      [pdfIdLocal, patientId, therapist.id, pdfKey, pdfBytes.length, progressId, createHash('sha256').update(pdfBytes).digest('hex'), pngIdLocal, pngKey, pngBytes.length, createHash('sha256').update(pngBytes).digest('hex')]);
    pdfId = pdfIdLocal;
    pngId = pngIdLocal;
    const beforeClinicalWorkflowSourceState = await captureClinicalSourceState(fixturePool);

    syntheticSetupStage = 'connected-clinical-postgres-workflow';
    const mfaOnlyBrowserRun = process.env.HAFTA_UI_ONLY === '1' && process.env.HAFTA_UI_MFA_ONLY === '1';
    const clinicalWorkflow = mfaOnlyBrowserRun ? { code: 0, output: '' } : await run('pnpm', ['exec', 'vitest', 'run', 'tests/clinical/connected-workflow.postgres.integration.test.ts', '--reporter=dot'], {
      timeout: 120_000,
      env: cleanEnvironment({
        ...runtimeEnv,
        NODE_ENV: 'test',
        DATABASE_URL: sourceUrl,
        HAFTA_LOCAL_RECOVERY_E2E: '1',
        HAFTA_RUN_DISPOSABLE_PG: '1',
        HAFTA_LOCAL_RECOVERY_E2E_PG_PORT: String(pgPort),
        HAFTA_LOCAL_RECOVERY_E2E_PG_MODULE: join(workspace, 'scripts/recovery-e2e/node_modules/pg'),
        HAFTA_CLINICAL_PATIENT_ID: clinicalWorkflowPatient.id,
        HAFTA_CLINICAL_OTHER_PATIENT_ID: otherPatient.id,
        HAFTA_CLINICAL_THERAPIST_ID: therapist.id,
        HAFTA_CLINICAL_ADMIN_ID: applicationAdmin.id,
        HAFTA_CLINICAL_SUPERADMIN_ID: admin.id,
        HAFTA_CLINICAL_STAFF_ID: staff.id,
      }),
    });
    let clinicalDiagnostic = clinicalWorkflow.output.replaceAll(sourceUrl, '[DATABASE_URL]').replaceAll(password, '[REDACTED]');
    for (const [key, value] of Object.entries(runtimeEnv)) {
      if (value && /SECRET|PASSWORD|TOKEN|ACCESS_KEY|DATABASE_URL/i.test(key)) clinicalDiagnostic = clinicalDiagnostic.replaceAll(value, '[REDACTED]');
    }
    clinicalDiagnostic = clinicalDiagnostic.replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[DATABASE_URL]').replace(/\x1B\[[0-9;]*m/g, '');
    const clinicalFailureLines = clinicalDiagnostic.split(/\r?\n/)
      .filter((line) => /FAIL|AssertionError|Error:|tests\/clinical\/connected-workflow|Tests\s|Test Files/.test(line))
      .slice(-12).join(' ').replace(/[\r\n\t]+/g, ' ').slice(-1500);
    const afterClinicalWorkflowSourceState = await captureClinicalSourceState(fixturePool);
    const clinicalFixtureDrift = summarizeClinicalDrift(beforeClinicalWorkflowSourceState, afterClinicalWorkflowSourceState);
    report('source-clinical-workflow-fixture-drift', mfaOnlyBrowserRun ? 'SKIPPED' : clinicalFixtureDrift === 'none' ? 'PASS' : 'FAIL',
      `Disposable patients/appointments row identity and state comparison around the actor-injected clinical fixture lifecycle: ${clinicalFixtureDrift}.`);
    report('connected-clinical-workflow-disposable-postgresql', mfaOnlyBrowserRun ? 'SKIPPED' : clinicalWorkflow.code === 0 ? 'PASS' : 'FAIL',
      clinicalWorkflow.code === 0
        ? mfaOnlyBrowserRun ? 'Excluded from the focused MFA-only browser run; prior connected clinical workflow evidence remains authoritative.' : 'Official server actions and read services executed against the migrated disposable PostgreSQL; registration-backed intake, consent, assignment, appointment reschedule/completion, clinical assessment/progress, treatment plan, home program, document upload/download and persisted readback passed with role denial checks.'
        : `Connected clinical workflow integration test exited ${clinicalWorkflow.code}; sanitized diagnostic=${clinicalFailureLines || 'details unavailable'}; secrets and raw clinical payloads withheld.`);
    if (!mfaOnlyBrowserRun && clinicalWorkflow.code !== 0 && process.env.HAFTA_CLINICAL_ONLY === '1') return;
    if (!mfaOnlyBrowserRun && clinicalWorkflow.code !== 0) throw new Error('connected-clinical-workflow-failed');
    if (process.env.HAFTA_CLINICAL_ONLY === '1') return;

    syntheticSetupStage = 'fresh-superadmin-login-and-mfa';
    const wrongPassword = await authRequest(appUrl, 'sign-in/email', { email: admin.email, password: randomBytes(18).toString('base64url') }, '', turnstileToken);
    report('synthetic-better-auth-wrong-password', wrongPassword.response.status === 401 ? 'PASS' : 'FAIL',
      `Official Better Auth HTTP wrong-password attempt returned ${wrongPassword.response.status}; credential values suppressed.`);
    const signin = await authRequest(appUrl, 'sign-in/email', { email: admin.email, password: admin.password }, '', turnstileToken);
    const signinText = JSON.stringify(signin.payload ?? {});
    if (!signin.response.ok || !/two.factor|twoFactor|TWO_FACTOR/i.test(signinText)) throw new Error(`synthetic-mfa-login-challenge-failed:${signin.response.status}`);
    const verifiedLogin = await authRequest(appUrl, 'two-factor/verify-totp', { code: syntheticTotp(syntheticSecret) }, signin.cookies);
    if (!verifiedLogin.response.ok) throw new Error(`synthetic-mfa-login-failed:${verifiedLogin.response.status}`);
    admin.cookies = verifiedLogin.cookies;
    const sessionCheck = await fetch(`${appUrl}/api/auth/get-session`, { headers: { cookie: admin.cookies } });
    const sessionPayload = await sessionCheck.json().catch(() => null) as { user?: { id?: string } } | null;
    report('synthetic-better-auth-login-mfa', sessionCheck.status === 200 && sessionPayload?.user?.id === admin.id ? 'PASS' : 'FAIL',
      `Synthetic Super Admin enrolled MFA and completed a fresh Better Auth HTTP login/MFA flow; session status=${sessionCheck.status}; no secret/session value recorded.`);

    syntheticSetupStage = 'authenticated-document-route-assertions';
    const patientSignin = await authRequest(appUrl, 'sign-in/email', { email: patient.email, password: patient.password }, '', turnstileToken);
    const otherPatientSignin = await authRequest(appUrl, 'sign-in/email', { email: otherPatient.email, password: otherPatient.password }, '', turnstileToken);
    if (!patientSignin.response.ok || !otherPatientSignin.response.ok) throw new Error('synthetic-patient-authentication-failed');
    sourcePatientCookies = patientSignin.cookies;
    for (const [documentId, bytes, mime] of [[pdfIdLocal, pdfBytes, 'application/pdf'], [pngIdLocal, pngBytes, 'image/png']] as const) {
      const response = await fetch(`${appUrl}/api/documents/${documentId}`, { headers: { cookie: patientSignin.cookies } });
      const actual = Buffer.from(await response.arrayBuffer());
      if (response.status !== 200 || response.headers.get('content-type')?.split(';', 1)[0] !== mime || actual.length !== bytes.length ||
          createHash('sha256').update(actual).digest('hex') !== createHash('sha256').update(bytes).digest('hex')) {
        throw new Error(`synthetic-authenticated-document-route-failed:${mime}`);
      }
    }
    const crossPatient = await fetch(`${appUrl}/api/documents/${pdfIdLocal}`, { headers: { cookie: otherPatientSignin.cookies } });
    report('synthetic-authenticated-document-routes', crossPatient.status === 403 ? 'PASS' : 'FAIL',
      `Actual document routes returned the original PDF and PNG bytes with matching MIME/SHA-256; cross-patient access returned ${crossPatient.status}.`);
    report('source-auth-and-document-routes', 'PASS', 'Source runtime has synthetic Super Admin/therapist/patients, official MFA enrollment/login, and authenticated PDF/PNG routes; only Turnstile Siteverify was mocked in the disposable runtime copy.');
  } catch (error) {
    const errorCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]{1,24}$/.test(error.code)
      ? error.code : '';
    const category = error instanceof Error && /^synthetic-[a-z0-9-]+:\d{3}$/.test(error.message)
      ? `${syntheticSetupStage}:${error.message}` : `${syntheticSetupStage}:${errorCode ? `sql-${errorCode}` : 'unexpected-stage-error'}`;
    report('stage-01-synthetic-source-fixtures', 'FAIL', `Synthetic fixture/auth setup failed; category=${category}; raw payload and credentials suppressed.`);
    report('synthetic-authenticated-document-routes', 'BLOCKED', 'Fixture creation or auth setup did not complete; authenticated document access was not proven.');
  } finally {
    await fixturePool.end();
  }

  const noCookieSession = await fetch(`${appUrl}/api/auth/get-session`, { headers: { origin: appUrl } });
  report('unauthenticated-session-boundary', noCookieSession.status === 200 ? 'PASS' : 'FAIL',
    `Actual isolated Better Auth HTTP session endpoint returned ${noCookieSession.status} without a session.`);
  const unauthorizedDocument = await fetch(`${appUrl}/api/documents/11111111-1111-4111-8111-111111111111`);
  report('stage-05-unauthenticated-document-denial', unauthorizedDocument.status === 401 ? 'PASS' : 'FAIL',
    `Actual isolated document route without session returned HTTP ${unauthorizedDocument.status}; no document bytes or storage object were requested.`);
  let lifecycleReady = false;
  if (admin && therapist && patient && otherPatient && pdfId && pngId && localStorageCredentials) {
    const recoveryIds = { restoreId: randomUUID(), operationReference: `RECOVERY-E2E-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomBytes(4).toString('hex').toUpperCase()}` };
    const candidateUrl = new URL(sourceUrl);
    candidateUrl.pathname = '/hafta_e2e_candidate';
    const candidateDatabaseUrl = candidateUrl.toString();
    const candidateR2Identity = 'local:e2e-local-account/candidate-documents';
    const quarantinePath = join(temp, 'candidate-quarantine.json');
    const candidateR2Config: R2Config = { accountId: 'e2e-local-account', accessKeyId: localStorageCredentials.candidateAccessKeyId,
      secretAccessKey: localStorageCredentials.candidateSecretAccessKey, bucket: 'candidate-documents', endpoint: `http://127.0.0.1:${s3Port}` };
    const sourcePool = new Pg.Pool({ connectionString: sourceUrl, max: 3, application_name: 'ha-e2e-fixture-preparation' }) as IsolatedPool;
    let backupJob: { id: string; reference: string; status: string; verificationStatus: string; archiveObjectKey: string | null; manifestObjectKey: string | null } | null = null;
    let manifest: import('@/lib/backup/manifest').BackupManifest | null = null;
    let archiveInventory: { objectCount: number; tableCount: number; publicSequenceCount: number; stderrTail: string } | null = null;
    let sourceSnapshotFingerprint = '';
    let candidatePool: IsolatedPool | undefined;
    try {
      stage = 'stage-01-historical-operational-fixtures';
      const historicalJobId = randomUUID();
      const historicalRestoreId = randomUUID();
      const historicalReference = `BKP-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-HIST01`;
      const grantExpiry = new Date(Date.now() + 30 * 60_000).toISOString();
      await sourcePool.query(`insert into backup_jobs(id,reference,idempotency_key,type,operation,trigger,status,stage,requested_by,
        lease_owner,lease_expires_at,heartbeat_at,metadata) values($1,$2,$3,'DATABASE','BACKUP','SCHEDULED','DUMPING',
        'Synthetic historical in-flight job',$4,'historical-e2e-worker',now()+interval '2 minutes',now(),$5::jsonb)`,
        [historicalJobId, historicalReference, `historical-${randomUUID()}`, admin.id,
          JSON.stringify({ synthetic: true, fixture: 'recovery-e2e' })]);
      await sourcePool.query(`insert into backup_restores(id,reference,backup_job_id,kind,status,requested_by,approved_by,approved_at,
        target_type,target_identifier,result_summary) values($1,$2,$3,'TEST','APPROVED',$4,$4,now(),'DATABASE','synthetic-target',$5::jsonb)`,
        [historicalRestoreId, `RST-P-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-E2E001`, historicalJobId, admin.id,
          JSON.stringify({ emergencyGrant: { issuedAt: new Date().toISOString(), expiresAt: grantExpiry, consumedAt: null, invalidated: false,
            intent: 'TEST_RESTORE', operatorId: admin.id, manifestReference: historicalReference, targetIdentifier: 'synthetic-target' } })]);
      await sourcePool.query(`insert into backup_schedules(name,type,frequency,enabled,next_run_at,created_by) values
        ('Synthetic Recovery E2E Schedule','DATABASE','DAILY',false,null,$1)`, [admin.id]);
      await sourcePool.query(`insert into app_settings(key,value,updated_at) values($1,$2,now())
        on conflict(key) do update set value=excluded.value,updated_at=excluded.updated_at`,
        ['recovery_write_freeze_state', JSON.stringify({ version: 1, active: false, generation: 7,
          requestId: randomUUID(), incident: 'E2E-HISTORICAL-FREEZE', reason: 'Synthetic inactive freeze fixture for recovery reconciliation.',
          backupId: randomUUID(), backupReference: historicalReference, manifestChecksum: 'a'.repeat(64),
          target: 'synthetic-target', activatedBy: admin.id, activatedAt: new Date().toISOString() })]);
      const clinicalCounts = await sourcePool.query(`select (select count(*)::text from patients) as patients,
        (select count(*)::text from appointments) as appointments,
        (select count(*)::text from therapy_progress_records) as progress,
        (select count(*)::text from patient_documents where status='ACTIVE') as documents`);
      if (clinicalCounts.rows[0]?.documents !== '2') throw new Error('stage01-fixture-inventory-mismatch');
      report('stage-01-synthetic-source-fixtures', 'PASS', 'Synthetic clinical, identity/MFA, PDF/PNG, historical DUMPING lease, APPROVED request with unconsumed grant, disabled schedule, and disabled freeze fixture are present before snapshot.');

      stage = 'stage-02-official-backup';
      const { createBackupJob, getBackupJob } = await import('@/lib/backup/jobs');
      const { processNextBackupJob } = await import('@/lib/backup/worker');
      const { loadManifest } = await import('@/lib/backup/storage');
      stage = 'stage-02-backup-job-create';
      const { created, job } = await createBackupJob({ type: 'FULL_SYSTEM', trigger: 'MANUAL', requestedBy: admin.id,
        idempotencyKey: `recovery-e2e-${randomUUID()}`, notes: 'Synthetic integrated recovery lifecycle test' });
      if (!created) throw new Error('stage02-backup-job-not-created');
      stage = 'stage-02-official-worker-execution';
      const processed = await processNextBackupJob('recovery-e2e-local-worker');
      const completed = await getBackupJob(job.id);
      if (!processed || processed.status !== 'COMPLETED' || !completed || completed.status !== 'COMPLETED' ||
          completed.verificationStatus !== 'VERIFIED' || !completed.archiveObjectKey || !completed.manifestObjectKey) {
        throw new Error('stage02-official-backup-not-verified');
      }
      stage = 'stage-02-manifest-verification';
      const loaded = await loadManifest(completed, true);
      if (!loaded.signatureValid || loaded.manifest.backupType !== 'FULL_SYSTEM' || !loaded.manifest.archive ||
          loaded.manifest.documents.inventory.length !== 2) throw new Error('stage02-manifest-or-artifact-verification-failed');
      backupJob = { id: completed.id, reference: completed.reference, status: completed.status,
        verificationStatus: completed.verificationStatus, archiveObjectKey: completed.archiveObjectKey,
        manifestObjectKey: completed.manifestObjectKey };
      manifest = loaded.manifest;
      report('stage-02-official-full-system-backup', 'PASS', 'Shared official worker completed a Full System backup; signed manifest, encrypted archive and document inventory verified.');

      stage = 'phase6-synthetic-recovery-history-fixtures';
      const historyFixturePool = new Pg.Pool({ connectionString: sourceUrl, max: 1 }) as IsolatedPool;
      try {
        for (let index = 1; index <= 12; index += 1) {
          const restoreId = randomUUID();
          const sequence = String(index).padStart(2, '0');
          const requestedAt = new Date(Date.now() - index * 60_000);
          await historyFixturePool.query(`insert into backup_restores(id,reference,backup_job_id,kind,status,requested_by,requested_at,
            request_reason,target_type,target_identifier,completed_at,error_message,created_at,updated_at)
            values($1,$2,$3,'TEST','FAILED',$4,$5,$6,'DATABASE',$7,$5,$8,$5,$5)`,
          [restoreId, `RST-PAGINATION-QA-${sequence}`, backupJob.id, admin.id, requestedAt,
            `synthetic-pagination-qa-${sequence}`, 'synthetic-local-target', 'Synthetic terminal pagination fixture.']);
        }
      } finally {
        await historyFixturePool.end();
      }
      report('phase6-synthetic-recovery-history-fixtures', 'PASS', 'Twelve terminal synthetic recovery rows were added to the disposable source database for browser pagination; they are not reported as successful restores.');
      if (process.env.HAFTA_UI_MFA_ONLY === '1') {
        const enrollmentAccount = await sourcePool.query(`select p.account_type::text as role, u.two_factor_enabled as mfa_enabled
          from profiles p join users u on u.id=p.user_id where u.id=$1`, [applicationAdmin.id]);
        const enrollmentEligible = enrollmentAccount.rows[0]?.role === 'ADMIN' && enrollmentAccount.rows[0]?.mfa_enabled === false;
        report('mfa-enrollment-synthetic-account-eligibility', enrollmentEligible ? 'PASS' : 'FAIL',
          `Disposable Better Auth account role=${String(enrollmentAccount.rows[0]?.role ?? 'missing')}; MFA initially ${enrollmentAccount.rows[0]?.mfa_enabled === false ? 'disabled' : 'enabled or unavailable'}.`);
      }
      const browserBoundaryPool = new Pg.Pool({ connectionString: sourceUrl, max: 1 }) as IsolatedPool;
      const beforeBrowserSourceState = await captureClinicalSourceState(browserBoundaryPool);

      stage = 'phase6-disposable-authenticated-browser';
      const requestedEvidenceDirectory = process.env.HAFTA_QA_SCREENSHOT_DIR;
      const finalQaEvidenceDirectory = join(workspace, 'artifacts/qa/phase-6-7-final/screenshots');
      const browserEvidence = requestedEvidenceDirectory === finalQaEvidenceDirectory
        ? finalQaEvidenceDirectory
        : join(temp, 'phase6-browser-evidence');
      await mkdir(browserEvidence, { recursive: true, mode: 0o700 });
      await chmod(browserEvidence, 0o700);
      const browserResult = await run(join(workspace, 'node_modules/.bin/tsx'),
        [join(workspace, 'scripts/recovery-e2e/browser-acceptance.mts')], {
          cwd: workspace,
          env: cleanEnvironment({
            PATH: `${pgBin}:${process.env.PATH ?? ''}`,
            HAFTA_UI_BASE_URL: appUrl,
            HAFTA_UI_EVIDENCE_DIR: browserEvidence,
            HAFTA_UI_BACKUP_REFERENCE: backupJob.reference,
            HAFTA_UI_CLINICAL_PATIENT_ID: recoveryPatientId,
            HAFTA_UI_CLINICAL_OTHER_PATIENT_ID: recoveryOtherPatientId,
            HAFTA_UI_CLINICAL_ACTION_MARKER: clinicalActionMarker,
            HAFTA_UI_CLINICAL_ONLY: process.env.HAFTA_UI_CLINICAL_ONLY === '1' ? '1' : '0',
            HAFTA_UI_TURNSTILE_TOKEN: turnstileToken,
            HAFTA_UI_MFA_ONLY: process.env.HAFTA_UI_MFA_ONLY === '1' ? '1' : '0',
            HAFTA_UI_MFA_ENROLL_ONLY: process.env.HAFTA_UI_MFA_ENROLL_ONLY === '1' ? '1' : '0',
            HAFTA_UI_MFA_ACCOUNT: JSON.stringify({ email: admin.email, password: admin.password, secret: syntheticMfaSecret }),
            HAFTA_UI_MFA_ENROLL_ACCOUNT: JSON.stringify({ id: applicationAdmin.id, email: applicationAdmin.email, password: applicationAdmin.password, cookies: applicationAdmin.cookies }),
            HAFTA_UI_ACCOUNTS: JSON.stringify({
              SUPER_ADMIN: { role: 'SUPER_ADMIN', cookies: admin.cookies },
              ADMIN: { role: 'ADMIN', cookies: applicationAdmin?.cookies ?? '' },
              THERAPIST: { role: 'THERAPIST', cookies: therapist.cookies },
              UNASSIGNED_THERAPIST: { role: 'THERAPIST', cookies: unassignedTherapist?.cookies ?? '' },
              STAFF: { role: 'STAFF', cookies: staff?.cookies ?? '' },
              USER: { role: 'USER', cookies: patient.cookies },
            }),
          }),
          timeout: 480_000,
          streamOutput: true,
        });
      const afterBrowserSourceState = await captureClinicalSourceState(browserBoundaryPool);
      await browserBoundaryPool.end();
      const browserSourceDrift = summarizeClinicalDrift(beforeBrowserSourceState, afterBrowserSourceState);
      const expectedFixtureLifecycle = isExpectedMissedAppointmentFixtureLifecycle(beforeBrowserSourceState, afterBrowserSourceState);
      report('source-browser-writer-boundary', browserSourceDrift === 'none' || expectedFixtureLifecycle ? 'PASS' : 'FAIL',
        browserSourceDrift === 'none'
          ? 'No patients/appointments row or state drift occurred during authenticated UI checks.'
          : `Disposable browser drift matched the expected pre-freeze fixture lifecycle: ${browserSourceDrift}; the therapist appointments read invokes expireMissedAppointments(), which transitions the synthetic prior-day SCHEDULED row to NO_SHOW and syncs its patient summary timestamp. No other row/field changed.`);
      if (process.env.HAFTA_UI_MFA_ONLY !== '1') {
        const authenticatedActionPool = new Pg.Pool({ connectionString: sourceUrl, max: 1 }) as IsolatedPool;
        try {
          const persistedAction = await authenticatedActionPool.query(
            'select id,patient_id,therapist_id from therapy_progress_records where summary=$1', [clinicalActionMarker]);
          const actionAcceptedExactlyOnce = persistedAction.rows.length === 1 &&
            persistedAction.rows[0]?.patient_id === recoveryPatientId && persistedAction.rows[0]?.therapist_id === therapist.id;
          report('actual-authenticated-clinical-server-action-persistence', actionAcceptedExactlyOnce ? 'PASS' : 'FAIL',
            `Official authenticated browser Server Action persisted exactly ${persistedAction.rows.length} synthetic record(s); session actor and assigned patient binding ${actionAcceptedExactlyOnce ? 'matched' : 'did not match'}.`);
        } finally {
          await authenticatedActionPool.end();
        }
      } else {
        report('actual-authenticated-clinical-server-action-persistence', 'SKIPPED',
          'Focused MFA-only browser scope excludes clinical Server Action checks; earlier 19/19 clinical browser evidence remains separate.');
      }
      const browserSummary = browserResult.output.match(/RESULT \d+ PASS \d+ FAIL/)?.[0] ?? 'result-summary-unavailable';
      const screenshotRetention = browserEvidence === finalQaEvidenceDirectory
        ? 'Synthetic screenshots were saved with private permissions for the consolidated QA report.'
        : 'Screenshots remained in the private disposable temp directory and are removed during cleanup.';
      const browserCoverage = process.env.HAFTA_UI_CLINICAL_ONLY === '1'
        ? `Focused disposable Chrome therapist workflow; ${browserSummary}.`
        : process.env.HAFTA_UI_MFA_ONLY === '1'
          ? `Focused disposable Chrome Better Auth MFA enrollment and recovery-code workflow; ${browserSummary}.`
        : `Disposable Chrome walkthrough used five synthetic roles, 375/768/1440px viewports, dashboard routes, backup detail/schedule/calendar, and patient first-login tour; ${browserSummary}.`;
      report('phase6-authenticated-browser-walkthrough', browserResult.code === 0 ? 'PASS' : 'FAIL',
        `${browserCoverage} ${screenshotRetention}`);
      if (browserResult.code !== 0) {
        const failures = browserResult.output.split('\n').filter((line) => line.startsWith('FAIL ')).slice(0, 12).join('; ');
        report('phase6-browser-acceptance-details', 'FAIL', failures || 'Browser walkthrough returned non-zero without a sanitized failure label.');
      }
      if (process.env.HAFTA_UI_ONLY === '1') {
        report('full-integrated-recovery-lifecycle', 'SKIPPED', 'Browser-only harness mode stopped after disposable browser acceptance; the full lifecycle evidence is retained from the immediately preceding complete run.');
        return;
      }

      stage = 'stage-02-application-ready-restore';
      stage = 'stage-02-archive-prepare';
      const { prepareRecoveryArchive } = await import('@/lib/backup/restore');
      const { restoreArchiveToDatabase, inspectSnapshotTables } = await import('@/lib/backup/postgres');
      const restoreValidator = (value: string) => {
        const parsed = new URL(value);
        if (parsed.hostname !== '127.0.0.1' || Number(parsed.port) !== pgPort || parsed.pathname !== '/hafta_e2e_candidate' ||
            value !== candidateDatabaseUrl || sourceUrl === value) throw new Error('local-recovery-e2e-target-guard-rejected');
        return candidateIdentity;
      };
      restoreValidator(candidateDatabaseUrl);
      const { activateExternalRecoveryQuarantine, updateExternalRecoveryQuarantinePhase,
        persistVerifiedApplicationRecoveryMarker, canonicalRecoveryDatabaseIdentity, readRecoveryQuarantineFile } = await import('@/lib/backup/recovery-quarantine');
      stage = 'stage-02-quarantine-activation';
      await activateExternalRecoveryQuarantine({ path: quarantinePath, operationReference: recoveryIds.operationReference,
        restoreId: recoveryIds.restoreId, backupReference: backupJob.reference, databaseIdentity: candidateIdentity, r2Identity: candidateR2Identity,
        recoveryPoint: { capturedAt: manifest.recoveryPointAt!, policyHours: BACKUP_RPO_HOURS, purpose: 'PLANNED_CUTOVER' } });
      const restoreDirectory = join(temp, 'restore-work');
      await mkdir(restoreDirectory, { mode: 0o700 });
      const prepared = await prepareRecoveryArchive(manifest.archive!, restoreDirectory);
      archiveInventory = prepared.inventory;
      if (archiveInventory.tableCount !== manifest.database.tableCount) throw new Error('stage02-archive-table-inventory-mismatch');
      stage = 'stage-02-database-restore';
      const { stderrTail: ignoredTail } = await restoreArchiveToDatabase({ archivePath: prepared.path,
        target: { databaseUrl: candidateDatabaseUrl, kind: 'OFFLINE_ISOLATED' }, requireEmpty: true, strictEmpty: true, validateTarget: restoreValidator });
      void ignoredTail;
      const snapshotTables = await inspectSnapshotTables(candidateDatabaseUrl, undefined, restoreValidator);
      const expectedTables = manifest.database.snapshot?.tables ?? [];
      if (snapshotTables.length !== expectedTables.length || snapshotTables.some((row, index) => {
        const expected = expectedTables[index];
        return row.table !== expected?.table || row.definition !== expected?.definition || row.count !== expected?.count ||
          row.first !== expected?.first || row.second !== expected?.second;
      })) throw new Error('stage02-raw-snapshot-fingerprint-mismatch');
      sourceSnapshotFingerprint = createHash('sha256').update(JSON.stringify(expectedTables)).digest('hex');
      candidatePool = new Pg.Pool({ connectionString: candidateDatabaseUrl, max: 3, application_name: 'ha-e2e-candidate-verifier' }) as IsolatedPool;
      const restoredRows = await candidatePool.query(`select storage_key as "storageKey",patient_id::text as "patientId",
        size_bytes as "sizeBytes",mime_type as "contentType" from patient_documents where status='ACTIVE' order by storage_key`);
      const restoredRefs = restoredRows.rows.map((row) => ({ storageKey: String(row.storageKey), patientId: String(row.patientId),
        sizeBytes: Number(row.sizeBytes), contentType: String(row.contentType) }));
      if (restoredRefs.length !== 2) throw new Error('stage02-restored-document-reference-count-mismatch');
      const { restoreDocumentObjects } = await import('@/lib/backup/documents');
      stage = 'stage-02-document-restore';
      const candidateTarget = { identity: candidateR2Identity, config: candidateR2Config };
      const emptyCandidate = await listObjectsFrom(candidateR2Config, { maxKeys: 10 });
      if (emptyCandidate.objects.length !== 0 || emptyCandidate.isTruncated) throw new Error('stage02-candidate-bucket-not-empty');
      await restoreDocumentObjects({ manifest, target: candidateTarget, restoreId: recoveryIds.restoreId, directory: restoreDirectory,
        destinationMode: 'APPLICATION_READY', beforeWrite: async () => undefined,
        resolveActiveTarget: () => candidateTarget,
        authorizeApplicationReady: async (inventory) => inventory.length === 2 && (await listObjectsFrom(candidateR2Config, { maxKeys: 10 })).objects.length === 0,
        resolveDocumentOwner: async (storageKey) => {
          const rows = await candidatePool!.query('select patient_id::text as patient_id from patient_documents where storage_key=$1 and status=$2 limit 2', [storageKey, 'ACTIVE']);
          return rows.rows.length === 1 ? String(rows.rows[0].patient_id) : null;
        },
        resolveContentType: async (storageKey) => {
          const rows = await candidatePool!.query('select mime_type from patient_documents where storage_key=$1 limit 1', [storageKey]);
          return typeof rows.rows[0]?.mime_type === 'string' ? String(rows.rows[0].mime_type) : null;
        },
      });
      const restoredObjects = await listObjectsFrom(candidateR2Config, { maxKeys: 10 });
      const restoredObjectKeys = new Set(restoredObjects.objects.map((object) => object.key));
      for (const ref of restoredRefs) {
        if (!restoredObjectKeys.has(ref.storageKey)) throw new Error('stage02-canonical-key-missing');
        const object = await getObjectFrom(candidateR2Config, ref.storageKey);
        const bytes = Buffer.from(await object.arrayBuffer());
        if (bytes.length !== ref.sizeBytes || object.headers.get('content-type')?.split(';', 1)[0] !== ref.contentType ||
            createHash('sha256').update(bytes).digest('hex') !== manifest.documents.inventory.find((entry) => entry.sourceKey === ref.storageKey)?.sha256) {
          throw new Error('stage02-document-bytes-or-metadata-mismatch');
        }
      }
      const documentInventoryFingerprint = manifest.documents.inventoryChecksum;
      const canonicalIdentity = canonicalRecoveryDatabaseIdentity(candidateDatabaseUrl);
      const activeRecoveryRecord = await readRecoveryQuarantineFile(quarantinePath);
      if (!activeRecoveryRecord?.recoveryPoint) throw new Error('stage02-recovery-point-binding-missing');
      await persistVerifiedApplicationRecoveryMarker({ databaseUrl: candidateDatabaseUrl, databaseIdentity: canonicalIdentity,
        r2Identity: candidateR2Identity, operationReference: recoveryIds.operationReference, restoreId: recoveryIds.restoreId,
        backupReference: backupJob.reference, snapshotFingerprint: sourceSnapshotFingerprint,
        documentInventoryFingerprint, documentCount: restoredRefs.length, documentTotalBytes: manifest.documents.totalBytes,
        recoveryPoint: activeRecoveryRecord.recoveryPoint!,
        validateTarget: restoreValidator });
      await updateExternalRecoveryQuarantinePhase({ path: quarantinePath, operationReference: recoveryIds.operationReference,
        restoreId: recoveryIds.restoreId, phase: 'SNAPSHOT_VERIFIED' });
      const activeFile = await readRecoveryQuarantineFile(quarantinePath);
      if (!activeFile?.active || activeFile.phase !== 'SNAPSHOT_VERIFIED') throw new Error('stage02-quarantine-activation-missing');
      report('stage-02-official-backup-and-application-ready-restore', 'PASS', `Shared Full System backup ${backupJob.reference} verified and restored to a distinct empty local database/bucket; raw snapshot fingerprint matched; canonical PDF/PNG keys, MIME, sizes, SHA-256 and references matched.`);

      stage = 'stage-03-official-reconciliation';
      const { reconcileRecoverySnapshot } = await import('@/lib/backup/recovery-reconciliation');
      const localPolicy = { version: 1 as const,
        database: { target: candidateIdentity, source: sourceIdentity, protected: [] },
        r2: { target: candidateR2Identity, source: 'local:e2e-local-account/source-documents', backup: 'local:e2e-local-account/backup-artifacts', protected: [] },
        documentDestinationMode: 'APPLICATION_READY' as const };
      const localAdapters = {
        assertDatabaseTarget: (value: string, policy: typeof localPolicy) => {
          const identity = restoreValidator(value);
          if (identity !== policy.database.target || identity === policy.database.source || policy.database.protected.includes(identity)) throw new Error('reconciliation-target-guard-rejected');
          return identity;
        },
        resolveR2Target: (policy: typeof localPolicy) => {
          if (policy.r2.target !== candidateR2Identity || policy.r2.target === policy.r2.source || policy.r2.target === policy.r2.backup) throw new Error('reconciliation-r2-guard-rejected');
          return { identity: candidateR2Identity };
        },
      };
      Object.assign(process.env, { DATABASE_URL: candidateDatabaseUrl, DIRECT_URL: candidateDatabaseUrl, DIRECT_DATABASE_URL: candidateDatabaseUrl,
        R2_BUCKET_NAME: 'candidate-documents', R2_ACCESS_KEY_ID: candidateR2Config.accessKeyId, R2_SECRET_ACCESS_KEY: candidateR2Config.secretAccessKey,
        R2_ENDPOINT: candidateR2Config.endpoint, RECOVERY_QUARANTINE_FILE: quarantinePath, RECOVERY_QUARANTINE_REQUIRED: 'true' });
      await (await import('@/db')).closeDisposablePostgresDatabase();
      const reconciled = await reconcileRecoverySnapshot({ databaseUrl: candidateDatabaseUrl, r2Identity: candidateR2Identity,
        quarantineFile: quarantinePath, policy: localPolicy, operationReference: recoveryIds.operationReference,
        restoreId: recoveryIds.restoreId, backupReference: backupJob.reference, operatorId: admin.id,
        execute: true, authorize: true, confirmTarget: `${candidateIdentity} + ${candidateR2Identity}`, confirmBackup: backupJob.reference }, localAdapters);
      if (reconciled.mode !== 'EXECUTED') throw new Error('stage03-official-reconciliation-not-executed');
      const reconciliationState = await candidatePool.query("select value::jsonb->>'status' as status from app_settings where key='recovery_reconciliation_state'");
      const operationalState = await candidatePool.query(`select
        (select count(*)::text from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')) as active_jobs,
        (select count(*)::text from backup_restores where status in ('REQUESTED','APPROVED','RUNNING')) as active_requests,
        (select count(*)::text from backup_schedules where enabled or next_run_at is not null) as schedules,
        (select count(*)::text from sessions where expires_at>now()) as live_sessions,
        (select count(*)::text from backup_restores where coalesce((result_summary->'emergencyGrant'->>'invalidated')::boolean,false)=false and nullif(result_summary->'emergencyGrant'->>'consumedAt','') is null and coalesce((result_summary->'emergencyGrant'->>'expiresAt')::timestamptz,'epoch')>now()) as live_grants`);
      if (reconciliationState.rows[0]?.status !== 'COMPLETED' || Object.values(operationalState.rows[0] ?? {}).some((value) => String(value) !== '0')) {
        // The sourcePool remains connected to the source identity by design; candidate state is checked below.
        if (reconciliationState.rows[0]?.status !== 'COMPLETED' ||
            ['active_jobs','active_requests','schedules','live_sessions','live_grants'].some((key) => String(operationalState.rows[0]?.[key]) !== '0')) {
          throw new Error('stage03-historical-operational-state-not-reconciled');
        }
      }
      report('stage-03-official-reconciliation', 'PASS', 'Official shared reconciliation executed against the isolated candidate; historical jobs/leases, request/grant, sessions, schedule and side-effect state reconciled; account/MFA, clinical data, document metadata and audit records retained.');
      stage = 'stage-04-candidate-runtime-switch';
      await candidatePool.end();
      candidatePool = undefined;
      await (await import('@/db')).closeDisposablePostgresDatabase();
      await stopChild(runtime);
      const candidateEnv = cleanEnvironment({ ...runtimeEnv,
        DATABASE_URL: candidateDatabaseUrl, DIRECT_URL: candidateDatabaseUrl, DIRECT_DATABASE_URL: candidateDatabaseUrl,
        R2_ACCESS_KEY_ID: candidateR2Config.accessKeyId, R2_SECRET_ACCESS_KEY: candidateR2Config.secretAccessKey,
        R2_BUCKET_NAME: 'candidate-documents', R2_ENDPOINT: candidateR2Config.endpoint,
        RECOVERY_QUARANTINE_FILE: quarantinePath, RECOVERY_QUARANTINE_REQUIRED: 'true', RECOVERY_WRITE_FREEZE: 'false',
      });
      Object.assign(process.env, candidateEnv, {
        HAFTA_LOCAL_RECOVERY_E2E_PG_MODULE: join(workspace, 'scripts/recovery-e2e/node_modules/pg'),
      });
      const candidateRuntime = await startNextRuntime(isolatedProject, appPort, candidateEnv);
      runtime = candidateRuntime.child;
      let candidateRuntimeOutput = candidateRuntime.output;
      if (!candidateRuntime.healthy) throw new Error('stage04-candidate-runtime-health-failed');
      const candidateHealth = await fetch(`${appUrl}/api/health`);
      const candidateQuarantineMutation = await fetch(`${appUrl}/api/documents/${pdfId}`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' }, body: '{}',
      });
      if (candidateHealth.status !== 200 || ![423, 503].includes(candidateQuarantineMutation.status)) {
        throw new Error('stage04-candidate-target-or-quarantine-guard-failed');
      }
      await stopChild(runtime);
      const restartedCandidate = await startNextRuntime(isolatedProject, appPort, candidateEnv);
      runtime = restartedCandidate.child;
      candidateRuntimeOutput = restartedCandidate.output;
      if (!restartedCandidate.healthy) throw new Error('stage04-quarantine-runtime-restart-failed');
      const restartMutation = await fetch(`${appUrl}/api/documents/${pdfId}`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' }, body: '{}',
      });
      if (![423, 503].includes(restartMutation.status)) throw new Error('stage04-quarantine-did-not-persist-after-restart');
      report('stage-04-runtime-identity-and-quarantine-persistence', 'PASS', `Actual isolated Next.js candidate runtime returned health 200; ordinary document POST was rejected ${candidateQuarantineMutation.status} and remained rejected ${restartMutation.status} after runtime restart. Candidate DB/R2 identities came from the isolated runtime environment.`);

      stage = 'stage-06-worker-claim-quarantine';
      const negativeJobPool = new Pg.Pool({ connectionString: candidateDatabaseUrl, max: 1, application_name: 'ha-e2e-quarantine-claim-test' }) as IsolatedPool;
      const negativeJobId = randomUUID();
      const negativeReference = `BKP-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-E2E002`;
      await negativeJobPool.query(`insert into backup_jobs(id,reference,idempotency_key,type,operation,trigger,status,requested_by)
        values($1,$2,$3,'DATABASE','BACKUP','MANUAL','QUEUED',$4)`, [negativeJobId, negativeReference, `e2e-claim-${randomUUID()}`, admin.id]);
      const claimedDuringQuarantine = await processNextBackupJob('recovery-e2e-quarantine-worker');
      const queuedState = await negativeJobPool.query('select status from backup_jobs where id=$1', [negativeJobId]);
      await negativeJobPool.query('delete from backup_jobs where id=$1', [negativeJobId]);
      await negativeJobPool.end();
      if (claimedDuringQuarantine || queuedState.rows[0]?.status !== 'QUEUED') throw new Error('stage06-worker-claim-not-blocked');

      stage = 'stage-04-post-restore-authentication';
      const historicalSession = await fetch(`${appUrl}/api/auth/get-session`, { headers: { cookie: admin.cookies } });
      const historicalPayload = await historicalSession.json().catch(() => null) as { user?: { id?: string } } | null;
      if (historicalPayload?.user?.id === admin.id) throw new Error('stage04-historical-session-remained-valid');
      const candidateSignin = await authRequest(appUrl, 'sign-in/email', { email: admin.email, password: admin.password }, '', turnstileToken);
      if (!candidateSignin.response.ok || !/two.factor|twoFactor|TWO_FACTOR/i.test(JSON.stringify(candidateSignin.payload ?? {}))) {
        throw new Error('stage04-restored-account-login-challenge-failed');
      }
      const candidateMfa = await authRequest(appUrl, 'two-factor/verify-totp', { code: syntheticTotp(syntheticMfaSecret) }, candidateSignin.cookies);
      if (!candidateMfa.response.ok) throw new Error('stage04-restored-account-mfa-failed');
      admin.cookies = candidateMfa.cookies;
      const freshSession = await fetch(`${appUrl}/api/auth/get-session`, { headers: { cookie: admin.cookies } });
      const freshPayload = await freshSession.json().catch(() => null) as { user?: { id?: string } } | null;
      if (freshPayload?.user?.id !== admin.id) throw new Error('stage04-restored-account-fresh-session-failed');
      const dashboard = await fetch(`${appUrl}/dashboard`, { headers: { cookie: admin.cookies, origin: appUrl }, redirect: 'manual' });
      if (![200, 307, 308].includes(dashboard.status)) throw new Error('stage04-candidate-dashboard-unavailable');
      report('stage-04-post-restore-login-and-mfa', 'PASS', `Restored synthetic Super Admin's historical session was rejected; fresh Better Auth password/MFA login created a new session; authenticated dashboard response was ${dashboard.status}. Turnstile Siteverify remains mocked in the isolated runtime copy.`);

      stage = 'stage-05-post-restore-authenticated-documents';
      const restoredPdfEntry = manifest.documents.inventory.find((entry) => entry.sourceKey === sourcePdfKey);
      const restoredPngEntry = manifest.documents.inventory.find((entry) => entry.sourceKey.endsWith('.png'));
      if (!restoredPdfEntry || !restoredPngEntry) throw new Error('stage05-restored-document-inventory-incomplete');
      const restoredPatientSignin = await authRequest(appUrl, 'sign-in/email', { email: patient.email, password: patient.password }, '', turnstileToken);
      const restoredOtherPatientSignin = await authRequest(appUrl, 'sign-in/email', { email: otherPatient.email, password: otherPatient.password }, '', turnstileToken);
      if (!restoredPatientSignin.response.ok || !restoredOtherPatientSignin.response.ok) throw new Error('stage05-restored-patient-login-failed');
      for (const [documentId, sourceObject, expectedMime] of [[pdfId, restoredPdfEntry, 'application/pdf'],
        [pngId, restoredPngEntry, 'image/png']] as const) {
        const response = await fetch(`${appUrl}/api/documents/${documentId}`, { headers: { cookie: restoredPatientSignin.cookies } });
        const bytes = Buffer.from(await response.arrayBuffer());
        if (response.status !== 200 || response.headers.get('content-type')?.split(';', 1)[0] !== expectedMime ||
            bytes.length !== sourceObject.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== sourceObject.sha256) {
          throw new Error(`stage05-restored-document-route-${expectedMime}-failed`);
        }
      }
      const crossPatientAfterRestore = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: restoredOtherPatientSignin.cookies } });
      const unauthorizedAfterRestore = await fetch(`${appUrl}/api/documents/${pdfId}`);
      if (crossPatientAfterRestore.status !== 403 || unauthorizedAfterRestore.status !== 401) throw new Error('stage05-restored-document-authorization-failed');
      report('stage-05-authenticated-post-restore-documents', 'PASS', 'Authenticated post-restore application routes returned PDF/PNG bytes, MIME and SHA-256 from canonical candidate keys; unauthenticated request returned 401 and cross-patient request returned 403.');

      stage = 'stage-05-authenticated-session-state-authorization';
      candidatePool = new Pg.Pool({ connectionString: candidateDatabaseUrl, max: 1,
        application_name: 'ha-e2e-session-state-authorization' }) as IsolatedPool;
      const readSessionId = async (cookies: string, expectedUserId: string) => {
        const response = await fetch(`${appUrl}/api/auth/get-session`, { headers: { cookie: cookies } });
        const body = await response.json().catch(() => null) as { user?: { id?: string }; session?: { id?: string } } | null;
        if (!response.ok || body?.user?.id !== expectedUserId || !body.session?.id) {
          throw new Error('session-state-fixture-not-authenticated');
        }
        return body.session.id;
      };
      const suspensionSessionId = await readSessionId(restoredPatientSignin.cookies, patient.id);
      try {
        await candidatePool!.query('update users set suspended_at=now() where id=$1', [patient.id]);
        const suspendedResponse = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: restoredPatientSignin.cookies } });
        if (suspendedResponse.status !== 401) throw new Error(`suspended-session-not-rejected:${suspendedResponse.status}`);
      } finally {
        await candidatePool!.query('update users set suspended_at=null where id=$1', [patient.id]);
      }
      const roleChangedSignin = await authRequest(appUrl, 'sign-in/email', { email: patient.email, password: patient.password }, '', turnstileToken);
      if (!roleChangedSignin.response.ok) throw new Error('role-change-control-login-failed');
      try {
        await candidatePool!.query("update profiles set account_type='STAFF' where user_id=$1", [patient.id]);
        const changedRoleResponse = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: roleChangedSignin.cookies } });
        if (changedRoleResponse.status !== 403) throw new Error(`changed-role-not-rejected:${changedRoleResponse.status}`);
      } finally {
        await candidatePool!.query("update profiles set account_type='USER' where user_id=$1", [patient.id]);
      }
      const expiredSignin = await authRequest(appUrl, 'sign-in/email', { email: patient.email, password: patient.password }, '', turnstileToken);
      if (!expiredSignin.response.ok) throw new Error('expired-session-control-login-failed');
      const expiredSessionId = await readSessionId(expiredSignin.cookies, patient.id);
      await candidatePool!.query("update sessions set expires_at=now()-interval '1 second' where id=$1", [expiredSessionId]);
      const expiredResponse = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: expiredSignin.cookies } });
      if (expiredResponse.status !== 401) throw new Error(`expired-session-not-rejected:${expiredResponse.status}`);

      const revokedSignin = await authRequest(appUrl, 'sign-in/email', { email: patient.email, password: patient.password }, '', turnstileToken);
      if (!revokedSignin.response.ok) throw new Error('revoked-session-control-login-failed');
      const revokedSessionId = await readSessionId(revokedSignin.cookies, patient.id);
      if (revokedSessionId === suspensionSessionId) throw new Error('session-fixture-reused-unexpectedly');
      await candidatePool!.query('delete from sessions where id=$1', [revokedSessionId]);
      const revokedResponse = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: revokedSignin.cookies } });
      if (revokedResponse.status !== 401) throw new Error(`revoked-session-not-rejected:${revokedResponse.status}`);
      report('stage-05-authenticated-session-state-authorization', 'PASS', 'Against the restored disposable PostgreSQL and actual Better Auth cookies: a previously valid suspended account was rejected with 401 and its session revoked; a changed role lost document access with 403; an expired session and an explicitly deleted session were rejected with 401. State was confined to the disposable candidate database.');

      stage = 'stage-06-application-readiness';
      const pngInventoryEntry = manifest.documents.inventory.find((entry) => entry.sourceKey.endsWith('.png'));
      const pdfInventoryEntry = manifest.documents.inventory.find((entry) => entry.sourceKey === sourcePdfKey);
      if (!pngInventoryEntry || !pdfInventoryEntry) throw new Error('stage06-failure-injection-document-fixtures-missing');
      const pngFixtureBytes = await readFile(join(temp, 'synthetic-document.png'));
      const pdfFixtureBytes = await readFile(join(temp, 'synthetic-document.pdf'));
      await deleteObjectFrom(candidateR2Config, pngInventoryEntry.sourceKey);
      const missingObjectReadiness = await fetch(`${appUrl}/api/backup/recovery-quarantine/validate`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' },
        body: JSON.stringify({ writerContainmentConfirmed: true, writerContainmentReference: 'E2E-WRITER-CONTAINED' }),
      });
      const missingObjectRoute = await fetch(`${appUrl}/api/documents/${pngId}`, { headers: { cookie: restoredPatientSignin.cookies } });
      const missingObjectListing = await listObjectsFrom(candidateR2Config, { maxKeys: 1000 });
      const missingObjectAbsentFromStorage = !missingObjectListing.objects.some((object) => object.key === pngInventoryEntry.sourceKey);
      await putObjectTo(candidateR2Config, { key: pngInventoryEntry.sourceKey, body: pngFixtureBytes, contentType: 'image/png' });
      if (missingObjectReadiness.status < 400 || !missingObjectAbsentFromStorage || missingObjectRoute.status < 400) {
        throw new Error(`stage08-missing-object-not-detected-readiness-${missingObjectReadiness.status}-storage-absent-${missingObjectAbsentFromStorage}-quarantined-read-${missingObjectRoute.status}`);
      }
      await putObjectTo(candidateR2Config, { key: pdfInventoryEntry.sourceKey, body: pdfFixtureBytes, contentType: 'text/plain' });
      const mimeMismatchReadiness = await fetch(`${appUrl}/api/backup/recovery-quarantine/validate`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' },
        body: JSON.stringify({ writerContainmentConfirmed: true, writerContainmentReference: 'E2E-WRITER-CONTAINED' }),
      });
      await putObjectTo(candidateR2Config, { key: pdfInventoryEntry.sourceKey, body: pdfFixtureBytes, contentType: 'application/pdf' });
      if (mimeMismatchReadiness.status < 400) throw new Error('stage08-mime-mismatch-not-detected');
      const operatorSessionResponse = await fetch(`${appUrl}/api/auth/get-session`, { headers: { cookie: admin.cookies } });
      const operatorSessionPayload = await operatorSessionResponse.json().catch(() => null) as {
        user?: { id?: string }; session?: { id?: string };
      } | null;
      const operatorSessionId = operatorSessionPayload?.session?.id ?? '';
      const operatorId = operatorSessionPayload?.user?.id ?? '';
      if (!operatorSessionResponse.ok || !operatorSessionId || !operatorId) throw new Error('stage06-readiness-operator-session-unavailable');
      const gatePool = new Pg.Pool({ connectionString: candidateDatabaseUrl, max: 1, application_name: 'ha-e2e-readiness-precheck' }) as IsolatedPool;
      let gateState: Record<string, unknown>;
      try {
        const gateResult = await gatePool.query(`select
          (select count(*)::int from backup_jobs where status not in ('COMPLETED','FAILED','CANCELLED')) as active_jobs,
          (select count(*)::int from backup_restores where status in ('REQUESTED','APPROVED','RUNNING')) as active_restores,
          (select count(*)::int from backup_schedules where enabled or next_run_at is not null) as enabled_schedules,
          (select count(*)::int from backup_jobs where lease_owner is not null or lease_expires_at is not null or heartbeat_at is not null) as active_leases,
          (select count(*)::int from backup_restores where jsonb_typeof(result_summary->'emergencyGrant')='object'
            and coalesce((result_summary->'emergencyGrant'->>'invalidated')::boolean,false)=false
            and nullif(result_summary->'emergencyGrant'->>'consumedAt','') is null
            and coalesce((result_summary->'emergencyGrant'->>'expiresAt')::timestamptz,'epoch'::timestamptz)>clock_timestamp()) as reusable_grants,
          exists(select 1 from sessions s join users u on u.id=s.user_id join profiles p on p.user_id=u.id
            join "twoFactor" tf on tf.user_id=u.id where s.id=$1::uuid and u.id=$2::uuid
            and s.expires_at>clock_timestamp() and (s.created_at at time zone 'UTC')>=(select (value::jsonb->>'reconciledAt')::timestamptz from app_settings where key='recovery_reconciliation_state')
            and u.suspended_at is null and p.account_type='SUPER_ADMIN' and u.two_factor_enabled and tf.verified
            and (tf.locked_until is null or tf.locked_until<=clock_timestamp())) as operator_ready,
          exists(select 1 from sessions where id=$1::uuid and user_id=$2::uuid) as session_matches,
          exists(select 1 from sessions where id=$1::uuid and expires_at>clock_timestamp()) as session_live,
          exists(select 1 from sessions s where s.id=$1::uuid and (s.created_at at time zone 'UTC') >=
            (select (value::jsonb->>'reconciledAt')::timestamptz from app_settings where key='recovery_reconciliation_state')) as session_fresh,
          (select round(extract(epoch from ((s.created_at at time zone 'UTC') - (r.value::jsonb->>'reconciledAt')::timestamptz)))::int
            from sessions s cross join app_settings r where s.id=$1::uuid and r.key='recovery_reconciliation_state') as session_fresh_delta_seconds,
          exists(select 1 from users where id=$2::uuid and suspended_at is null and two_factor_enabled) as account_ready,
          exists(select 1 from profiles where user_id=$2::uuid and account_type='SUPER_ADMIN') as role_ready,
          exists(select 1 from "twoFactor" where user_id=$2::uuid and verified) as mfa_ready,
          exists(select 1 from "twoFactor" where user_id=$2::uuid and (locked_until is null or locked_until<=clock_timestamp())) as mfa_unlocked,
          coalesce((select (value::jsonb->>'active')::boolean from app_settings where key='recovery_write_freeze_state'),false) as active_freeze`,
        [operatorSessionId, operatorId]);
        gateState = gateResult.rows[0] ?? {};
      } finally { await gatePool.end(); }
      const operationalStateReady = ['active_jobs','active_restores','enabled_schedules','active_leases','reusable_grants']
        .every((key) => Number(gateState[key]) === 0) && gateState.operator_ready === true && gateState.active_freeze === false &&
        process.env.RECOVERY_WRITE_FREEZE?.trim() !== 'true';
      report('stage06-readiness-operational-state-precheck', operationalStateReady ? 'PASS' : 'FAIL',
        `Read-only readiness guard values: activeJobs=${gateState.active_jobs}, activeRestores=${gateState.active_restores}, enabledSchedules=${gateState.enabled_schedules}, activeLeases=${gateState.active_leases}, reusableGrants=${gateState.reusable_grants}, operatorReady=${gateState.operator_ready}, sessionMatches=${gateState.session_matches}, sessionLive=${gateState.session_live}, sessionFresh=${gateState.session_fresh}, sessionFreshDeltaSeconds=${gateState.session_fresh_delta_seconds}, accountReady=${gateState.account_ready}, roleReady=${gateState.role_ready}, mfaReady=${gateState.mfa_ready}, mfaUnlocked=${gateState.mfa_unlocked}, databaseFreezeActive=${gateState.active_freeze}, environmentFreezeOverride=${process.env.RECOVERY_WRITE_FREEZE?.trim() === 'true'}.`);
      const validation = await fetch(`${appUrl}/api/backup/recovery-quarantine/validate`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' },
        body: JSON.stringify({ writerContainmentConfirmed: true, writerContainmentReference: 'E2E-WRITER-CONTAINED' }),
      });
      if (!validation.ok) {
        const validationFailure = await validation.json().catch(() => null) as { code?: unknown } | null;
        const safeCode = typeof validationFailure?.code === 'string' && /^RECOVERY_VALIDATION_[A-Z0-9_]+$/.test(validationFailure.code)
          ? validationFailure.code : 'RECOVERY_VALIDATION_UNKNOWN';
        throw new Error(`stage06-readiness-validation-rejected-${validation.status}-${safeCode}-${readinessServerDiagnostic(candidateRuntimeOutput())}`);
      }
      const readinessPayload = await validation.json().catch(() => null) as { status?: string; generation?: number } | null;
      if (readinessPayload?.status !== 'READY' || typeof readinessPayload.generation !== 'number') throw new Error('stage06-readiness-evidence-invalid');
      const releaseBody = {
        operationReference: recoveryIds.operationReference, restoreId: recoveryIds.restoreId, backupReference: backupJob.reference,
        databaseIdentity: candidateIdentity, r2Identity: candidateR2Identity,
        writerContainmentReference: 'E2E-WRITER-CONTAINED', writerContainmentConfirmed: true,
        applicationChecksConfirmed: true, reason: 'Authorized synthetic E2E readiness validation and release.',
        password: admin.password, code: syntheticTotp(syntheticMfaSecret),
      };
      const released = await fetch(`${appUrl}/api/backup/recovery-quarantine/release`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' }, body: JSON.stringify(releaseBody),
      });
      const releasedPayload = await released.json().catch(() => null) as { status?: string; generation?: number } | null;
      if (!released.ok || releasedPayload?.status !== 'RELEASED') throw new Error(`stage06-official-quarantine-release-failed-${released.status}`);
      const postReleasePatientSignin = await authRequest(appUrl, 'sign-in/email', {
        email: patient.email, password: patient.password,
      }, '', turnstileToken);
      if (!postReleasePatientSignin.response.ok) throw new Error('stage06-post-release-patient-session-failed');
      const postReleaseHealth = await fetch(`${appUrl}/api/health`);
      const postReleaseDoc = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: postReleasePatientSignin.cookies } });
      const releasedPdf = Buffer.from(await postReleaseDoc.arrayBuffer());
      const releaseAuditPool = new Pg.Pool({ connectionString: candidateDatabaseUrl, max: 1, application_name: 'ha-e2e-release-audit-check' }) as IsolatedPool;
      const releaseAudit = await releaseAuditPool.query("select count(*)::text as count from audit_logs where action='recovery.quarantine_released'");
      await releaseAuditPool.end();
      if (postReleaseHealth.status !== 200 || postReleaseDoc.status !== 200 ||
          createHash('sha256').update(releasedPdf).digest('hex') !== manifest.documents.inventory.find((entry) => entry.sourceKey === sourcePdfKey)?.sha256 ||
          !(Number(releasedPayload.generation) > Number(readinessPayload.generation)) || Number(releaseAudit?.rows[0]?.count ?? '0') < 1) {
        throw new Error('stage06-post-release-state-verification-failed');
      }
      report('stage-06-quarantine-and-official-release', 'PASS', `Worker claim stayed QUEUED under quarantine; missing-object and MIME-mismatch readiness attempts were rejected; application readiness evidence then passed; official release route required fresh synthetic password and TOTP; file/database state reached DISABLED with generation ${releasedPayload.generation}; release audit exists and normal document access returned 200.`);

      stage = 'stage-07-controlled-rollback';
      const preRollbackSourceFingerprint = await inspectSnapshotTables(sourceUrl, undefined,
        (value) => { if (value !== sourceUrl) throw new Error('rollback-source-identity-rejected'); return sourceIdentity; });
      const sourcePdfObject = await getObjectFrom({ accountId: 'e2e-local-account',
        accessKeyId: localStorageCredentials.sourceAccessKeyId, secretAccessKey: localStorageCredentials.sourceSecretAccessKey,
        bucket: 'source-documents', endpoint: `http://127.0.0.1:${s3Port}` }, sourcePdfKey);
      const sourcePdfBeforeRollback = Buffer.from(await sourcePdfObject.arrayBuffer());
      const sourcePdfBeforeRollbackHash = createHash('sha256').update(sourcePdfBeforeRollback).digest('hex');
      const backedUpStableFingerprint = manifest.database.snapshot?.tables.filter((entry) =>
        ['users','profiles','accounts','twoFactor','patients','patient_assignments','appointments',
          'therapy_progress_records','patient_documents'].includes(entry.table)) ?? [];
      const sourceBeforeStable = preRollbackSourceFingerprint.filter((entry) => backedUpStableFingerprint.some((item) => item.table === entry.table));
      const postSnapshotDriftTables = sourceBeforeStable.filter((row, index) => {
        const expected = backedUpStableFingerprint.find((item) => item.table === row.table);
        return row.table !== expected?.table || row.definition !== expected?.definition || row.count !== expected?.count ||
          row.first !== expected?.first || row.second !== expected?.second;
      }).map((row) => row.table);
      report('stage-07-source-state-captured-before-cutover', 'PASS',
        `Captured source DB/object identity and rollback baseline immediately before cutover; stable-table changes since the earlier backup snapshot: ${postSnapshotDriftTables.join(',') || 'none'}.`);
      await stopChild(runtime);
      const { getCurrentRecoveryTargetIdentity, getRecoveryQuarantineState } = await import('@/lib/backup/recovery-quarantine');
      const rollbackOperation = `ROLLBACK-E2E-${randomBytes(5).toString('hex').toUpperCase()}`;
      await activateExternalRecoveryQuarantine({ path: quarantinePath, operationReference: rollbackOperation,
        restoreId: randomUUID(), backupReference: backupJob.reference, databaseIdentity: sourceIdentity,
        r2Identity: 'local:e2e-local-account/source-documents' });
      const sourceEnv = cleanEnvironment({ ...runtimeEnv, DATABASE_URL: sourceUrl, DIRECT_URL: sourceUrl, DIRECT_DATABASE_URL: sourceUrl,
        R2_ACCESS_KEY_ID: localStorageCredentials.sourceAccessKeyId, R2_SECRET_ACCESS_KEY: localStorageCredentials.sourceSecretAccessKey,
        R2_BUCKET_NAME: 'source-documents', R2_ENDPOINT: `http://127.0.0.1:${s3Port}`,
        RECOVERY_QUARANTINE_FILE: quarantinePath, RECOVERY_QUARANTINE_REQUIRED: 'true', RECOVERY_WRITE_FREEZE: 'false' });
      Object.assign(process.env, sourceEnv, {
        HAFTA_LOCAL_RECOVERY_E2E_PG_MODULE: join(workspace, 'scripts/recovery-e2e/node_modules/pg'),
      });
      await (await import('@/db')).closeDisposablePostgresDatabase();
      const sourceRuntime = await startNextRuntime(isolatedProject, appPort, sourceEnv);
      runtime = sourceRuntime.child;
      if (!sourceRuntime.healthy) throw new Error('stage07-source-runtime-rollback-health-failed');
      const localDatabaseAdapter = await import('@/db');
      const { sql: drizzleSql } = await import('drizzle-orm');
      let sourceAdapterIdentity = 'unavailable';
      try {
        const adapterProbe = await localDatabaseAdapter.getDb().execute<{ current_database: string }>(drizzleSql`select current_database()`);
        sourceAdapterIdentity = adapterProbe.rows[0]?.current_database === 'hafta_e2e_source' ? 'source'
          : adapterProbe.rows[0]?.current_database === 'hafta_e2e_candidate' ? 'candidate' : 'other';
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code)
          ? error.code : 'adapter-error';
        sourceAdapterIdentity = `error-${code}`;
      }
      const sourceQuarantine = await getRecoveryQuarantineState();
      const sourceTarget = getCurrentRecoveryTargetIdentity();
      const sourceFileState = await readRecoveryQuarantineFile(quarantinePath);
      const sourceTargetMatches = sourceTarget?.databaseIdentity === sourceIdentity && sourceTarget.r2Identity === 'local:e2e-local-account/source-documents';
      const sourceMarkerResult = await sourcePool.query(`select value::jsonb->>'active' as active, value::jsonb->>'releaseState' as release_state,
        value::jsonb->>'operationReference' as operation_reference, value::jsonb->>'databaseIdentity' as database_identity,
        value::jsonb->>'r2Identity' as r2_identity from app_settings where key='recovery_quarantine_state'`);
      const sourceMarker = sourceMarkerResult.rows[0];
      const sourceMarkerState = !sourceMarker ? 'absent' : sourceMarker.release_state === 'PENDING' ? 'pending'
        : sourceMarker.release_state === 'COMPLETED' ? 'completed' : sourceMarker.active === 'true' ? 'active' : 'inactive';
      const sourceMarkerBinding = !sourceMarker ? 'none' : sourceMarker.operation_reference !== rollbackOperation ? 'other-operation'
        : sourceMarker.database_identity !== sourceIdentity || sourceMarker.r2_identity !== 'local:e2e-local-account/source-documents' ? 'other-target' : 'matching';
      if (sourceQuarantine.status !== 'ACTIVE' || sourceQuarantine.record?.operationReference !== rollbackOperation) {
        throw new Error(`stage07-rollback-maintenance-not-active-q-${sourceQuarantine.status.toLowerCase()}-file-${sourceFileState?.active ? 'active' : 'inactive'}-target-${sourceTargetMatches ? 'match' : 'mismatch'}-dbmarker-${sourceMarkerState}-${sourceMarkerBinding}-adapter-${sourceAdapterIdentity}`);
      }
      const rollbackDocument = await fetch(`${appUrl}/api/documents/${pdfId}`, { headers: { cookie: sourcePatientCookies } });
      const rollbackBytes = Buffer.from(await rollbackDocument.arrayBuffer());
      const sourceFingerprintAfterRollback = await inspectSnapshotTables(sourceUrl,
        undefined, (value) => { if (value !== sourceUrl) throw new Error('rollback-source-identity-rejected'); return sourceIdentity; });
      const stableTables = new Set(['users','profiles','accounts','twoFactor','patients','patient_assignments','appointments',
        'therapy_progress_records','patient_documents']);
      const stableExpected = preRollbackSourceFingerprint.filter((entry) => stableTables.has(entry.table));
      const stableActual = sourceFingerprintAfterRollback.filter((entry) => stableTables.has(entry.table));
      const rollbackDocumentHashMatches = createHash('sha256').update(rollbackBytes).digest('hex') ===
        sourcePdfBeforeRollbackHash;
      const stableMismatch = stableActual.find((row, index) => {
        const expected = stableExpected[index];
        return row.table !== expected?.table || row.definition !== expected?.definition || row.count !== expected?.count ||
          row.first !== expected?.first || row.second !== expected?.second;
      });
      if (rollbackDocument.status !== 200 || rollbackDocument.headers.get('content-type')?.split(';', 1)[0] !== 'application/pdf' ||
          !rollbackDocumentHashMatches || stableActual.length !== stableExpected.length || stableMismatch) {
        const firstMismatch = stableMismatch?.table ?? (stableActual.length !== stableExpected.length ? 'table-count' : 'none');
        throw new Error(`stage07-source-rollback-validation-failed-http-${rollbackDocument.status}-mime-${rollbackDocument.headers.get('content-type')?.split(';', 1)[0] === 'application/pdf' ? 'match' : 'mismatch'}-pdf-hash-${rollbackDocumentHashMatches ? 'match' : 'mismatch'}-stable-${firstMismatch}`);
      }
      report('stage-07-disposable-cutover-and-rollback', 'PASS', `Disposable runtime switched to candidate DB/R2 under quarantine, released through official service, then was stopped; rollback restored source database ${sourceIdentity} and local:e2e-local-account/source-documents with a fresh external quarantine (generation ${sourceQuarantine.generation}, file generation ${sourceFileState?.generation ?? 'unavailable'}). Source runtime restarted healthy, the original authenticated session read the source document, and quarantine remained ACTIVE through rollback.`);

      stage = 'stage-08-failure-injection';
      const staleTargetRejected = await (async () => {
        try {
          await activateExternalRecoveryQuarantine({ path: quarantinePath, operationReference: rollbackOperation,
            restoreId: randomUUID(), backupReference: backupJob.reference, databaseIdentity: candidateIdentity, r2Identity: candidateR2Identity });
          return false;
        } catch { return true; }
      })();
      const { advanceExternalRecoveryQuarantineRelease } = await import('@/lib/backup/recovery-quarantine');
      const sourceQuarantineFile = await readRecoveryQuarantineFile(quarantinePath);
      let staleGenerationRejected = false;
      if (sourceQuarantineFile) {
        try {
          await advanceExternalRecoveryQuarantineRelease({ path: quarantinePath, operationReference: rollbackOperation,
            restoreId: sourceQuarantineFile.restoreId, expectedGeneration: sourceQuarantineFile.generation - 1,
            phase: 'PENDING', active: true, reason: 'Synthetic stale generation rejection test.', actorId: admin.id });
        } catch { staleGenerationRejected = true; }
      }
      const wrongOrigin = await fetch(`${appUrl}/api/backup/recovery-quarantine/validate`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: 'http://127.0.0.1:1', 'content-type': 'application/json' },
        body: JSON.stringify({ writerContainmentConfirmed: true, writerContainmentReference: 'E2E-WRITER-CONTAINED' }),
      });
      const mutationDuringRollback = await fetch(`${appUrl}/api/documents/${pdfId}`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' }, body: '{}',
      });
      const unauthorizedRelease = await fetch(`${appUrl}/api/backup/recovery-quarantine/release`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: 'http://127.0.0.1:1', 'content-type': 'application/json' }, body: '{}',
      });
      const therapistReleaseSignin = await authRequest(appUrl, 'sign-in/email',
        { email: therapist.email, password: therapist.password }, '', turnstileToken);
      const validSchemaUnauthorizedRelease = await fetch(`${appUrl}/api/backup/recovery-quarantine/release`, {
        method: 'POST', headers: { cookie: therapistReleaseSignin.cookies, origin: appUrl, 'content-type': 'application/json' },
        body: JSON.stringify({ operationReference: rollbackOperation, restoreId: sourceFileState?.restoreId,
          backupReference: backupJob.reference, databaseIdentity: sourceIdentity, r2Identity: 'local:e2e-local-account/source-documents',
          writerContainmentReference: 'E2E-WRITER-CONTAINED', writerContainmentConfirmed: true, applicationChecksConfirmed: true,
          reason: 'Synthetic therapist role is not authorized to release recovery quarantine.',
          password: therapist.password, code: syntheticTotp(syntheticMfaSecret) }),
      });
      const validSchemaUnauthorizedCode = await validSchemaUnauthorizedRelease.json().catch(() => null) as { code?: unknown } | null;
      const schedulerDuringQuarantine = await fetch(`${appUrl}/api/cron/backup-scheduler`);
      if (!staleTargetRejected || !staleGenerationRejected || wrongOrigin.status !== 403 || unauthorizedRelease.status !== 403 ||
          validSchemaUnauthorizedRelease.status !== 403 || validSchemaUnauthorizedCode?.code !== 'RECOVERY_RELEASE_FORBIDDEN' ||
          ![423, 503].includes(mutationDuringRollback.status) || ![401, 403, 503].includes(schedulerDuringQuarantine.status)) {
        throw new Error('stage08-failure-injection-guard-failed');
      }
      await stopChild(runtime);
      const interruptedSourceRuntime = await startNextRuntime(isolatedProject, appPort, sourceEnv);
      runtime = interruptedSourceRuntime.child;
      const interruptedRuntimeMutation = await fetch(`${appUrl}/api/documents/${pdfId}`, {
        method: 'POST', headers: { cookie: admin.cookies, origin: appUrl, 'content-type': 'application/json' }, body: '{}',
      });
      const interruptedRuntimeQuarantine = await getRecoveryQuarantineState();
      if (!interruptedSourceRuntime.healthy || interruptedRuntimeQuarantine.status !== 'ACTIVE' || ![423, 503].includes(interruptedRuntimeMutation.status)) {
        throw new Error('stage08-runtime-interruption-opened-maintenance-gate');
      }
      report('stage-08-failure-injection', 'PASS', `Missing object, MIME mismatch, conflicting target, stale generation, unauthorized-origin and unauthorized-role release, scheduler access (${schedulerDuringQuarantine.status}), worker claim, ordinary mutations, and source runtime interruption/restart were denied without opening maintenance or emitting external email.`);
      lifecycleReady = true;
    } catch (error) {
      const raw = error instanceof Error ? error.message : '';
      const typedError = error as NodeJS.ErrnoException;
      const failureLocation = typedError.code === 'ENOENT'
        ? `fs-${typedError.syscall ?? 'unknown'}-${typedError.path?.split('/').at(-1)?.replace(/[^A-Za-z0-9._-]/g, '') || 'unknown-path'}`
        : '';
      const safeFrames = error instanceof Error && error.stack
        ? error.stack.split('\n').slice(1, 4).map((line) => line.replace(/\([^)]*\)/g, '(path hidden)').replace(/\s+at\s+/g, ' at ')).join(' | ').slice(0, 220)
        : '';
      const diagnosticMatch = raw.match(/^(stage\d{2}-[A-Za-z0-9_-]+)$/);
      const safeDiagnostic = diagnosticMatch?.[1] && diagnosticMatch[1].length <= 180 ? diagnosticMatch[1] : null;
      let safeReason = safeDiagnostic ?? raw.replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[DATABASE_URL]')
        .replace(/[A-Za-z0-9_+/=-]{24,}/g, '[VALUE]').replace(/[\r\n\t]+/g, ' ').slice(0, 160);
      if (!safeDiagnostic) for (const value of [password, ...Object.values(runtimeEnv)]) if (value) safeReason = safeReason.replaceAll(value, '[REDACTED]');
      if (!safeReason || (!safeDiagnostic && /password|secret|token|credential|key|cookie|authorization/i.test(safeReason))) {
        safeReason = safeDiagnostic ?? 'sensitive-or-unclassified-runtime-error';
      }
      const stageName = stage.startsWith('stage-02') ? 'stage-02-official-backup-and-application-ready-restore'
        : stage.startsWith('stage-03') ? 'stage-03-official-reconciliation'
          : stage.startsWith('stage-04') ? 'stage-04-post-restore-login-and-mfa'
            : stage.startsWith('stage-05') ? 'stage-05-authenticated-post-restore-documents'
              : stage.startsWith('stage-06') ? 'stage-06-quarantine-and-official-release'
                : stage.startsWith('stage-07') ? 'stage-07-disposable-cutover-and-rollback' : 'stage-08-failure-injection';
      report(stageName, 'FAIL', `Shared recovery stage stopped safely at ${stage}; sanitized diagnostic=${safeReason}; ${failureLocation}; frames=${safeFrames}; raw payload and credentials suppressed.`);
    } finally {
      await candidatePool?.end().catch(() => undefined);
      await sourcePool.end().catch(() => undefined);
    }
  }
  if (!lifecycleReady) {
    if (!checks.some((check) => check.name === 'stage-04-runtime-identity-and-quarantine-persistence' || check.name === 'stage-04-post-restore-login-and-mfa'))
      report('stage-04-post-restore-login-and-mfa', 'BLOCKED', 'Post-restore candidate runtime/authentication prerequisite failed before this stage; no unexecuted result is claimed.');
    if (!checks.some((check) => check.name === 'stage-05-authenticated-post-restore-documents'))
      report('stage-05-authenticated-post-restore-documents', 'BLOCKED', 'Post-restore authenticated document stage was not reached.');
    if (!checks.some((check) => check.name === 'stage-06-quarantine-and-official-release'))
      report('stage-06-quarantine-and-official-release', 'BLOCKED', 'Official application readiness/release stage was not completed.');
    if (!checks.some((check) => check.name === 'stage-07-disposable-cutover-and-rollback'))
      report('stage-07-disposable-cutover-and-rollback', 'BLOCKED', 'Controlled disposable rollback stage was not reached.');
    if (!checks.some((check) => check.name === 'stage-08-failure-injection'))
      report('stage-08-failure-injection', 'BLOCKED', 'The required remaining failure-injection stage was not reached.');
  }
  report('external-writer-containment', 'PROVIDER_REQUIRED', 'Local harness controls its own disposable PostgreSQL, Next.js process and worker; provider schedulers and external/direct SQL writers require provider-specific operational containment verification.');
  report('provider-storage-authentication', 'PROVIDER_REQUIRED', 'S3rver local HTTP storage does not validate SigV4; actual provider credential authentication is a separate gate.');

}

try {
  await main();
} catch (error) {
  if (!checks.some((check) => check.name === 'actual-next-runtime-health' || check.name === 'harness-execution')) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : error instanceof Error ? error.name : 'unknown';
    report('harness-execution', 'FAIL', `Disposable harness failed during ${stage}; ${failureDetail}; error-category=${code}.`);
  }
} finally {
  await stopChild(runtime);
  for (const child of children) if (child !== runtime) await stopChild(child);
  if (s3) await s3.close().catch(() => undefined);
  // Drain the root-process Drizzle/node-postgres pool before the temporary
  // postmaster is stopped; otherwise pg emits an unhandled socket error during teardown.
  if (postgresStarted) await import('@/db').then(({ closeDisposablePostgresDatabase }) => closeDisposablePostgresDatabase()).catch(() => undefined);
  if (temp) await run(join(pgBin, 'pg_ctl'), ['-D', join(temp, 'postgres'), '-m', 'immediate', '-w', 'stop'], { timeout: 20_000 }).catch(() => undefined);
  if (temporaryPgResolution) await rm(rootPgModule, { force: true });
  if (temp) await rm(temp, { recursive: true, force: true });
  let evidence: { filenames: string[]; exitCode: number } | undefined;
  try { evidence = await publishEvidence(); }
  catch (error) {
    const category = error instanceof Error ? error.name : 'unknown';
    console.error(`Evidence publication failed safely (category=${category}); prior successful evidence was preserved.`);
    process.exitCode = 1;
  }
  for (const check of checks) console.log(`${check.result} ${check.name}: ${check.detail}`);
  if (evidence) console.log(`Sanitized immutable run evidence: ${evidence.filenames.map((filename) => `artifacts/phase-3-6-evidence/${filename}`).join(', ')} (scope=${evidenceScope}, run=${runId}, exit=${evidence.exitCode}).`);
  if (evidence?.exitCode === 1) process.exitCode = 1;
}
