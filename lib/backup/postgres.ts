import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { accessSync, constants as fsConstants } from 'node:fs';
import { mkdtemp, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';
import { getBackupOperationTimeout } from './execution-budget';

/**
 * PostgreSQL CLI integration. No shell interpolation: commands are executed
 * with spawn(args) and credentials are provided through a 0600 PGPASSFILE,
 * never as command-line arguments or shell history.
 */

type ParsedConnection = {
  user: string;
  password: string;
  host: string;
  port: string;
  database: string;
  sslmode: string | null;
  channelBinding: string | null;
  sanitizedUrl: string;
  pgpassLine: string;
};

const PGPASS_ESCAPE = /([\\:])/g;
const require = createRequire(join(process.cwd(), 'package.json'));
const POSTGRES_TOOLS = new Set(['pg_dump', 'pg_restore', 'psql']);
type PostgresTool = 'pg_dump' | 'pg_restore' | 'psql';
type PostgresToolchain = Record<PostgresTool, string>;
let cachedSystemToolchain: PostgresToolchain | null | undefined;

function clientVersion(versionOutput: string): string | null {
  return versionOutput.match(/\(PostgreSQL\)\s+([0-9]+(?:\.[0-9]+){1,2})/)?.[1] ?? null;
}

export function selectCompatiblePostgresToolchain(
  candidates: Record<PostgresTool, string | null>,
  versions: Record<PostgresTool, string | null>,
  expectedMajor: string,
): PostgresToolchain | null {
  const psql = candidates.psql;
  const pgDump = candidates.pg_dump;
  const pgRestore = candidates.pg_restore;
  const psqlVersion = clientVersion(versions.psql ?? '');
  const pgDumpVersion = clientVersion(versions.pg_dump ?? '');
  const pgRestoreVersion = clientVersion(versions.pg_restore ?? '');
  if (!psql || !pgDump || !pgRestore || !psqlVersion || !pgDumpVersion || !pgRestoreVersion ||
      psqlVersion.split('.')[0] !== expectedMajor ||
      pgDumpVersion !== psqlVersion || pgRestoreVersion !== psqlVersion ||
      dirname(psql) !== dirname(pgDump) || dirname(psql) !== dirname(pgRestore)) {
    return null;
  }
  return { psql, pg_dump: pgDump, pg_restore: pgRestore };
}

function systemPostgresToolchain(): PostgresToolchain | null {
  if (cachedSystemToolchain !== undefined) return cachedSystemToolchain;
  cachedSystemToolchain = null;
  if (process.platform !== 'linux' || process.arch !== 'x64') return null;

  let expectedMajor: string | null = null;
  try {
    const packageJson: unknown = require('@equin/pg-client-linux-x64/package.json');
    if (typeof packageJson === 'object' && packageJson !== null && 'version' in packageJson &&
        typeof packageJson.version === 'string') expectedMajor = packageJson.version.split('.')[0] ?? null;
  } catch {
    return null;
  }
  if (!expectedMajor) return null;

  const candidates = {} as Record<PostgresTool, string | null>;
  const versions = {} as Record<PostgresTool, string | null>;
  for (const tool of ['psql', 'pg_dump', 'pg_restore'] as const) {
    candidates[tool] = null;
    versions[tool] = null;
    for (const directory of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
      const candidate = join(directory, tool);
      try {
        accessSync(candidate, fsConstants.X_OK);
        const output = spawnSync(candidate, ['--version'], {
          encoding: 'utf8',
          timeout: 5_000,
          env: { PATH: process.env.PATH, LANG: process.env.LANG ?? 'C', NODE_ENV: process.env.NODE_ENV },
        });
        const version = output.status === 0 ? `${output.stdout ?? ''} ${output.stderr ?? ''}`.trim() : '';
        if (clientVersion(version)?.split('.')[0] === expectedMajor) {
          candidates[tool] = candidate;
          versions[tool] = version;
          break;
        }
      } catch {
        // Continue searching PATH; candidate paths and process output stay private.
      }
    }
  }
  cachedSystemToolchain = selectCompatiblePostgresToolchain(candidates, versions, expectedMajor);
  return cachedSystemToolchain;
}

function resolveCommand(command: string): string {
  if (!POSTGRES_TOOLS.has(command) || process.platform !== 'linux' || process.arch !== 'x64') return command;
  const systemToolchain = systemPostgresToolchain();
  if (systemToolchain) return systemToolchain[command as PostgresTool];
  try {
    const packageJson = require.resolve('@equin/pg-client-linux-x64/package.json');
    return join(dirname(packageJson), 'native', 'bin', command);
  } catch {
    throw new Error('PostgreSQL client tools Linux x64 tidak ikut dipaketkan pada worker.');
  }
}

export function resolvePostgresExecutable(command: 'pg_dump' | 'pg_restore' | 'psql'): string {
  return resolveCommand(command);
}

function escapePgpass(value: string): string {
  return value.replace(PGPASS_ESCAPE, '\\$1');
}

export function parsePostgresConnection(databaseUrl: string): ParsedConnection {
  const parsed = new URL(databaseUrl);
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('URL database harus memakai protokol postgres/postgresql.');
  }
  if (['host', 'hostaddr', 'port', 'dbname', 'user', 'password', 'service', 'servicefile'].some((key) => parsed.searchParams.has(key))) {
    throw new Error('URL PostgreSQL harus menetapkan target dan kredensial melalui bagian utama URL.');
  }
  if (parsed.searchParams.getAll('sslmode').length > 1) {
    throw new Error('URL PostgreSQL memiliki lebih dari satu pengaturan sslmode.');
  }
  const user = decodeURIComponent(parsed.username);
  const password = decodeURIComponent(parsed.password);
  const host = parsed.hostname;
  const port = parsed.port || '5432';
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const sslmode = parsed.searchParams.get('sslmode');
  const channelBinding = parsed.searchParams.get('channel_binding');

  if ([user, password, host, database].some((value) => /[\r\n\0]/.test(value))) {
    throw new Error('URL database memiliki karakter kontrol.');
  }
  if (!user || !host || !database) {
    throw new Error('URL database tidak lengkap (user/host/database).');
  }

  const sanitized = new URL(parsed.toString());
  sanitized.username = encodeURIComponent(user);
  sanitized.password = '';
  sanitized.searchParams.delete('password');

  return {
    user,
    password,
    host,
    port,
    database,
    sslmode,
    channelBinding,
    sanitizedUrl: sanitized.toString(),
    pgpassLine: `${escapePgpass(host)}:${escapePgpass(port)}:${escapePgpass(database)}:${escapePgpass(user)}:${escapePgpass(password)}`,
  };
}

export function buildPostgresConnectionEnvironment(
  parsed: ParsedConnection,
  pgpassPath: string,
): Record<string, string> {
  return {
    PGPASSFILE: pgpassPath,
    PGHOST: parsed.host,
    PGPORT: parsed.port,
    PGDATABASE: parsed.database,
    PGUSER: parsed.user,
    PGSSLMODE: parsed.sslmode ?? 'require',
    ...(parsed.channelBinding ? { PGCHANNELBINDING: parsed.channelBinding } : {}),
    PGCONNECT_TIMEOUT: '30',
    PGCLIENTENCODING: 'UTF8',
  };
}

export function describeDatabaseTarget(databaseUrl: string): string {
  const parsed = parsePostgresConnection(databaseUrl);
  return `${parsed.host}:${parsed.port}/${parsed.database}`;
}

function connectionUrlWithoutPassword(databaseUrl: string): string {
  const parsed = parsePostgresConnection(databaseUrl);
  const sanitized = new URL(parsed.sanitizedUrl);
  const disposableLocalTarget = isLocalRecoveryE2ERuntime() &&
    ['localhost', '127.0.0.1', '[::1]'].includes(sanitized.hostname) &&
    Number(sanitized.port) === Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT) &&
    /^hafta_e2e_(?:source|candidate)$/.test(decodeURIComponent(sanitized.pathname.slice(1)));
  if (disposableLocalTarget) {
    // The local harness has no TLS certificate; keep this exception restricted
    // to its exact loopback host, port and disposable database allowlist.
    sanitized.searchParams.set('sslmode', 'disable');
    sanitized.searchParams.delete('sslrootcert');
    return sanitized.toString();
  }
  if (!sanitized.searchParams.get('sslmode')) {
    sanitized.searchParams.set('sslmode', 'require');
  }
  return sanitized.toString();
}

function postgresProcessEnv(overrides?: Record<string, string | undefined>) {
  return {
    PATH: process.env.PATH,
    SYSTEMROOT: process.env.SYSTEMROOT,
    LANG: process.env.LANG,
    LC_ALL: process.env.LC_ALL,
    TZ: process.env.TZ,
    NODE_ENV: process.env.NODE_ENV,
    ...overrides,
  };
}

function safeRestoreErrorSummary(stderr: string) {
  const line = stderr.split(/\r?\n/).find((entry) => /\bERROR:\s*/i.test(entry));
  const summary = line?.split(/\bERROR:\s*/i).slice(1).join('ERROR: ') ?? '';
  if (!summary) return 'PostgreSQL mengembalikan error tanpa ringkasan aman.';
  return summary
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[database-url-redacted]')
    .replace(/\b(password|secret|token|access[_ -]?key)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/"[^"\r\n]*"/g, '"[redacted]"')
    .replace(/'[^'\r\n]*'/g, "'[redacted]'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

/** Keep only actionable PostgreSQL failure classes; omit relation names and connection details. */
export function safePgDumpErrorSummary(stderr: string): string {
  const text = stderr.toLowerCase();
  if (/no password supplied|password is required|fe_sendauth:/.test(text)) return 'Subprocess PostgreSQL tidak menerima password dari credential file.';
  if (/password authentication failed|authentication failed/.test(text)) return 'Autentikasi database ditolak; periksa pemetaan koneksi direct endpoint.';
  if (/invalid connection option|invalid uri query parameter|could not parse connection string|missing ["']?=.*connection info string/.test(text)) return 'Parameter connection string ditolak oleh libpq.';
  if (/no pg_hba\.conf entry|ssl connection is required|ssl off|server does not support ssl/.test(text)) return 'Negosiasi TLS atau kebijakan koneksi PostgreSQL ditolak.';
  if (/certificate verify failed|could not load root certificate|certificate has expired|ssl syscall error/.test(text)) return 'Handshake TLS atau validasi sertifikat PostgreSQL gagal.';
  if (/channel.binding|channel binding/.test(text)) return 'Negosiasi channel binding PostgreSQL gagal; periksa kompatibilitas klien dan server.';
  if (/could not translate host name|name or service not known|temporary failure in name resolution/.test(text)) return 'Hostname direct endpoint tidak dapat di-resolve dari runner.';
  if (/network is unreachable|no route to host|host is unreachable|network unreachable/.test(text)) return 'Runner tidak memiliki route jaringan ke direct endpoint PostgreSQL.';
  if (/connection reset by peer|server closed the connection unexpectedly|unexpected eof|ssl syscall error: eof/.test(text)) return 'Koneksi direct endpoint terputus saat transport PostgreSQL.';
  if (/connection refused|could not connect to server|timeout expired|connection timed out/.test(text)) return 'Koneksi ke direct endpoint gagal atau timeout.';
  if (/database .* does not exist/.test(text)) return 'Nama database pada direct endpoint tidak ditemukan.';
  if (/role .* does not exist/.test(text)) return 'Role pada direct endpoint tidak ditemukan.';
  if (/too many clients|remaining connection slots are reserved/.test(text)) return 'Database menolak koneksi karena batas koneksi tercapai.';
  if (/permission denied for schema/.test(text)) return 'Role backup tidak memiliki USAGE pada satu atau lebih schema.';
  if (/permission denied for sequence/.test(text)) return 'Role backup tidak memiliki SELECT pada satu atau lebih sequence.';
  if (/permission denied for table|permission denied for relation/.test(text)) return 'Role backup tidak memiliki SELECT pada satu atau lebih table/relation.';
  if (/row-level security|row security policy/.test(text)) return 'RLS mencegah pg_dump membaca seluruh data; role backup perlu kemampuan bypass RLS.';
  if (/must be member of role|permission denied to/.test(text)) return 'Privilege PostgreSQL untuk metadata backup tidak mencukupi.';
  if (/no space left on device|disk quota exceeded|could not write to output file/.test(text)) return 'Penyimpanan sementara worker kehabisan ruang atau tidak dapat ditulis.';
  if (/error while loading shared libraries|cannot open shared object file|exec format error/.test(text)) return 'Runtime binary PostgreSQL pada runner tidak dapat dimuat.';
  return 'Kegagalan PostgreSQL tidak dapat diklasifikasikan dengan aman; stderr mentah tidak dicatat.';
}

type CommandResult = {
  stdout: string;
  stderr: string;
  code: number;
  signal: NodeJS.Signals | null;
};

export type PostgresProcessEvidence = {
  executable: string;
  executableAbsolute: boolean;
  stage: 'completed' | 'spawn' | 'timeout' | 'output-limit';
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  spawnErrorCode: string | null;
  sqlState: string | null;
  safeMessage: string | null;
  stderrByteCount: number;
  stderrTailLineCount: number;
  stderrTailTruncated: boolean;
  stderrLineKinds: Array<'CLIENT' | 'SERVER_FATAL' | 'SERVER_ERROR' | 'SERVER_PANIC' | 'OTHER'>;
  environmentKeys: string[];
};

export function getSafePostgresStderrEvidence(stderr: string, stderrByteCount = Buffer.byteLength(stderr, 'utf8')) {
  const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const lineKinds = new Set<'CLIENT' | 'SERVER_FATAL' | 'SERVER_ERROR' | 'SERVER_PANIC' | 'OTHER'>();
  for (const line of lines) {
    if (/^(?:psql|pg_dump|pg_restore):/i.test(line)) lineKinds.add('CLIENT');
    else if (/\bFATAL:/i.test(line)) lineKinds.add('SERVER_FATAL');
    else if (/\bPANIC:/i.test(line)) lineKinds.add('SERVER_PANIC');
    else if (/\bERROR:/i.test(line)) lineKinds.add('SERVER_ERROR');
    else lineKinds.add('OTHER');
  }
  return {
    stderrByteCount,
    stderrTailLineCount: lines.length,
    stderrLineKinds: [...lineKinds].sort(),
  };
}

export async function runCommand(
  command: string,
  args: string[],
  options: {
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
    onProcess?: (evidence: Omit<PostgresProcessEvidence, 'environmentKeys'>) => void;
  } = {},
): Promise<CommandResult> {
  const executable = resolveCommand(command);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      env: postgresProcessEnv(options.env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stdoutTruncated = false;
    let stderr = '';
    let stderrBytes = 0;
    let stderrTruncated = false;
    let settled = false;
    let timedOut = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const timer = setTimeout(
      () => {
        if (settled) return;
        timedOut = true;
        child.kill('SIGTERM');
        killTimer = setTimeout(() => child.kill('SIGKILL'), 5_000);
        killTimer.unref();
      },
      getBackupOperationTimeout(options.timeoutMs ?? 10 * 60 * 1000),
    );
    timer.unref();

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= 2 * 1024 * 1024) stdout.push(chunk);
      else stdoutTruncated = true;
    });
    child.stderr.on('data', (chunk: Buffer) => {
      // Keep a bounded tail; never store the whole output in memory.
      stderrBytes += chunk.length;
      stderr = (stderr + chunk.toString('utf8')).slice(-8_000);
      if (stderrBytes > 8_000) stderrTruncated = true;
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      options.onProcess?.({
        executable: basename(executable),
        executableAbsolute: isAbsolute(executable),
        stage: 'spawn', exitCode: null, signal: null,
        spawnErrorCode: 'code' in error && typeof error.code === 'string' ? error.code : 'SPAWN_ERROR',
        sqlState: null, safeMessage: 'Executable PostgreSQL tidak dapat dijalankan.',
        stderrByteCount: 0, stderrTailLineCount: 0, stderrTailTruncated: false, stderrLineKinds: [],
      });
      reject(error);
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      const processSignal = signal as NodeJS.Signals | null;
      const exitCode = code;
      const stage = timedOut ? 'timeout' : stdoutTruncated ? 'output-limit' : 'completed';
      const sqlState = stderr.match(/\bSQL state:\s*([0-9A-Z]{5})\b/i)?.[1]?.toUpperCase() ??
        stderr.match(/\bSQLSTATE[=: ]+([0-9A-Z]{5})\b/i)?.[1]?.toUpperCase() ?? null;
      const stderrEvidence = getSafePostgresStderrEvidence(stderr, stderrBytes);
      const safeMessage = timedOut ? 'PostgreSQL subprocess melewati batas waktu.'
        : stdoutTruncated ? 'Output PostgreSQL melebihi batas aman.'
        : exitCode === 0 ? null : safePgDumpErrorSummary(stderr);
      options.onProcess?.({
        executable: basename(executable),
        executableAbsolute: isAbsolute(executable),
        stage,
        exitCode,
        signal: processSignal,
        spawnErrorCode: null,
        sqlState,
        safeMessage,
        ...stderrEvidence,
        stderrTailTruncated: stderrTruncated,
      });
      if (timedOut) return reject(new Error(`${command} melebihi batas waktu.`));
      if (stdoutTruncated) return reject(new Error(`Output ${command} melebihi batas.`));
      resolve({ stdout: Buffer.concat(stdout).toString('utf8'), stderr, code: code ?? 1, signal: processSignal });
    });
  });
}

async function withPgpass<T>(databaseUrl: string, run: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const parsed = parsePostgresConnection(databaseUrl);
  const directory = await mkdtemp(join(tmpdir(), 'hafta-backup-pg-'));
  const pgpassPath = join(directory, 'pgpass');
  try {
    await writeFile(pgpassPath, `${parsed.pgpassLine}\n`, { mode: 0o600 });
    return await run(buildPostgresConnectionEnvironment(parsed, pgpassPath));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function getPostgresClientVersion(tool: 'pg_dump' | 'pg_restore' | 'psql'): Promise<string | null> {
  try {
    const result = await runCommand(tool, ['--version'], { timeoutMs: 10_000 });
    if (result.code !== 0) return null;
    return result.stdout.trim() || result.stderr.trim() || null;
  } catch {
    return null;
  }
}

export type PgDumpReadiness = {
  connection: boolean;
  database: string | null;
  role: string | null;
  missingSchemas: number | null;
  missingTables: number | null;
  missingSequences: number | null;
  rlsTables: number | null;
  diagnostic: string | null;
  process: PostgresProcessEvidence | null;
};

/** Read-only direct connection and permission preflight; schema-only is not a full data dump. */
export async function verifyPgDumpReadiness(databaseUrl: string): Promise<PgDumpReadiness> {
  const parsed = parsePostgresConnection(databaseUrl);
  const safeUrl = new URL(connectionUrlWithoutPassword(databaseUrl));
  const query = `BEGIN READ ONLY;
SELECT current_database() || E'\\t' || current_user || E'\\t' ||
  (SELECT count(*) FROM pg_namespace n WHERE n.nspname NOT IN ('pg_catalog','information_schema')
   AND n.nspname NOT LIKE 'pg_toast%' AND NOT has_schema_privilege(current_user,n.oid,'USAGE')) || E'\\t' ||
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
     AND c.relkind IN ('r','p','m','f') AND NOT has_table_privilege(current_user,c.oid,'SELECT')) || E'\\t' ||
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
     AND c.relkind='S' AND NOT has_sequence_privilege(current_user,c.oid,'SELECT')) || E'\\t' ||
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
     AND c.relkind IN ('r','p') AND c.relrowsecurity
     AND (c.relforcerowsecurity OR c.relowner <> (SELECT oid FROM pg_roles WHERE rolname=current_user))
     AND NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user));
ROLLBACK;`;
  let checked: CommandResult;
  const processEvidenceHolder: { value: PostgresProcessEvidence | null } = { value: null };
  let environmentKeys: string[] = [];
  try {
    checked = await withPgpass(databaseUrl, (env) => {
      environmentKeys = Object.keys(env).sort();
      return runCommand('psql', [
      '--no-psqlrc', '--no-password', '--quiet', '--no-align', '--tuples-only', '--set=ON_ERROR_STOP=1',
      '--set=VERBOSITY=verbose',
      `--dbname=${safeUrl}`, '-c', query,
      ], {
        env: { ...env, PGOPTIONS: '-c statement_timeout=15000 -c default_transaction_read_only=on' },
        timeoutMs: 20_000,
        onProcess: (evidence) => {
          processEvidenceHolder.value = {
            ...evidence,
            environmentKeys: [
              ...environmentKeys,
              ...['PATH', 'SYSTEMROOT', 'LANG', 'LC_ALL', 'TZ', 'NODE_ENV'].filter((key) => process.env[key] !== undefined),
              'PGOPTIONS',
            ].sort(),
          };
        },
      });
    });
  } catch (error) {
    const processEvidence = processEvidenceHolder.value;
    return { connection: false, database: null, role: null, missingSchemas: null, missingTables: null,
      missingSequences: null, rlsTables: null,
      diagnostic: processEvidence?.safeMessage ?? 'Koneksi direct PostgreSQL atau pemeriksaan read-only gagal sebelum hasil subprocess tersedia.',
      process: processEvidence };
  }
  const processEvidence = processEvidenceHolder.value;
  if (checked.code !== 0) {
    return { connection: false, database: null, role: null, missingSchemas: null, missingTables: null,
      missingSequences: null, rlsTables: null,
      diagnostic: `Koneksi direct PostgreSQL gagal. ${processEvidence?.safeMessage ?? safePgDumpErrorSummary(checked.stderr)}`,
      process: processEvidence };
  }
  const [database, role, missingSchemasText, missingTablesText, missingSequencesText, rlsTablesText] = checked.stdout.trim().split('\t');
  const counts = [missingSchemasText, missingTablesText, missingSequencesText, rlsTablesText];
  if (database !== parsed.database || !role || counts.some((value) => !/^\d+$/.test(value))) {
    return { connection: false, database: null, role: null, missingSchemas: null, missingTables: null,
      missingSequences: null, rlsTables: null, diagnostic: 'Identitas atau hasil privilege direct PostgreSQL tidak valid.',
      process: processEvidence };
  }
  const missingSchemas = Number(missingSchemasText);
  const missingTables = Number(missingTablesText);
  const missingSequences = Number(missingSequencesText);
  const rlsTables = Number(rlsTablesText);
  if (missingSchemas || missingTables || missingSequences || rlsTables) {
    const reasons = [
      missingSchemas ? 'USAGE schema kurang' : null,
      missingTables ? 'SELECT table/materialized view/foreign table kurang' : null,
      missingSequences ? 'SELECT sequence kurang' : null,
      rlsTables ? 'RLS mencegah pembacaan penuh' : null,
    ].filter((value): value is string => Boolean(value));
    return { connection: true, database, role, missingSchemas, missingTables, missingSequences, rlsTables,
      diagnostic: `Privilege preflight gagal: ${reasons.join('; ')}.`, process: processEvidence };
  }
  return { connection: true, database, role, missingSchemas, missingTables, missingSequences, rlsTables, diagnostic: null, process: processEvidence };
}

/** Run only after the direct endpoint identity matches the live application identity. */
export async function verifyPgDumpSchemaOnly(databaseUrl: string): Promise<{ valid: boolean; diagnostic: string | null }> {
  const safeUrl = new URL(connectionUrlWithoutPassword(databaseUrl));
  const directory = await mkdtemp(join(tmpdir(), 'hafta-pgdump-preflight-'));
  try {
    const outputPath = join(directory, 'schema.dump');
    let dump: CommandResult;
    try {
      dump = await withPgpass(databaseUrl, (env) => runCommand('pg_dump', [
        '--schema-only', '--no-owner', '--no-privileges', '--no-tablespaces', '--no-password', '--lock-wait-timeout=10000',
        `--file=${outputPath}`, `--dbname=${safeUrl}`,
      ], { env, timeoutMs: 60_000 }));
    } catch {
      return { valid: false, diagnostic: 'Schema-only pg_dump gagal dijalankan oleh worker.' };
    }
    if (dump.code !== 0) return { valid: false, diagnostic: `Schema-only pg_dump gagal. ${safePgDumpErrorSummary(dump.stderr)}` };
    return { valid: true, diagnostic: null };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function dumpDatabase(params: {
  databaseUrl: string;
  outputPath: string;
  timeoutMs?: number;
  snapshot?: string;
}): Promise<{ stderrTail: string; version: string | null }> {
  const version = await getPostgresClientVersion('pg_dump');
  if (!version) {
    throw new Error('pg_dump tidak tersedia pada worker. Pasang PostgreSQL client tools yang kompatibel.');
  }

  const args = [
    '--format=custom',
    '--compress=9',
    '--no-password',
    '--no-tablespaces',
    '--lock-wait-timeout=30000',
    ...(params.snapshot ? [`--snapshot=${params.snapshot}`] : []),
    `--file=${params.outputPath}`,
    `--dbname=${connectionUrlWithoutPassword(params.databaseUrl)}`,
  ];

  const result = await withPgpass(params.databaseUrl, (env) =>
    runCommand('pg_dump', args, { env, timeoutMs: params.timeoutMs ?? 60 * 60 * 1000 }),
  );

  if (result.code !== 0) {
    throw new Error(`pg_dump gagal (exit ${result.code}). ${safePgDumpErrorSummary(result.stderr)}`);
  }
  return { stderrTail: result.stderr.slice(-1_000), version };
}

export type SnapshotTableCheck = { table: string; count: string; first: string; second: string; definition?: string };

export async function withExportedSnapshot<T>(
  databaseUrl: string,
  run: (snapshot: string, exportedAt: Date) => Promise<T>,
): Promise<T> {
  return withPgpass(databaseUrl, async (env) => {
    const child = spawn('psql', [
      '--no-psqlrc', '--no-password', '--quiet', '--no-align', '--tuples-only',
      '--set=ON_ERROR_STOP=1', `--dbname=${connectionUrlWithoutPassword(databaseUrl)}`,
    ], { env: postgresProcessEnv(env), stdio: ['pipe', 'pipe', 'ignore'] });
    const closed = new Promise<void>((resolve) => {
      child.once('close', () => resolve());
    });
    const output = createInterface({ input: child.stdout });
    const lines = output[Symbol.asyncIterator]();
    let processError: Error | null = null;
    child.on('error', (error) => { processError = error; output.close(); });
    child.stdin.on('error', (error) => { processError = error; output.close(); });
    const timeout = setTimeout(() => child.kill('SIGKILL'), getBackupOperationTimeout(65 * 60_000));
    const startupTimeout = setTimeout(() => child.kill('SIGKILL'), getBackupOperationTimeout(40_000));
    try {
      child.stdin.write("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL idle_in_transaction_session_timeout = 0;\nSELECT pg_export_snapshot() || '|' || extract(epoch from transaction_timestamp());\n");
      const line = await lines.next();
      clearTimeout(startupTimeout);
      const [snapshot, epoch] = (line.value ?? '').split('|');
      const exportedAt = new Date(Number(epoch) * 1000);
      if (line.done || !/^[a-fA-F0-9]+-[a-fA-F0-9]+-[0-9]+$/.test(snapshot) || !Number.isFinite(exportedAt.getTime())) {
        throw new Error('psql tidak dapat mengekspor snapshot untuk backup.', { cause: processError });
      }
      return await run(snapshot, exportedAt);
    } finally {
      clearTimeout(startupTimeout);
      output.close();
      child.stdin.end('ROLLBACK;\n');
      const shutdown = setTimeout(() => child.kill('SIGKILL'), 5_000);
      await closed;
      clearTimeout(shutdown);
      clearTimeout(timeout);
    }
  });
}

/**
 * A row-order independent fingerprint of every public application table.
 * Full SHA-256 row hashes are reduced to two independent 64-bit sums plus
 * row counts. Compare only across the same fingerprint algorithm.
 */
export async function inspectSnapshotTables(
  databaseUrl: string, snapshot?: string, validateTarget: (databaseUrl: string) => unknown = assertIsolatedRestoreTarget,
): Promise<SnapshotTableCheck[]> {
  if (snapshot && !/^[a-fA-F0-9]+-[a-fA-F0-9]+-[0-9]+$/.test(snapshot)) throw new Error('Snapshot tidak valid.');
  if (!snapshot) validateTarget(databaseUrl);
  const directory = await mkdtemp(join(tmpdir(), 'hafta-snapshot-check-'));
  try {
    const file = join(directory, 'check.sql');
    await writeFile(file, `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
${snapshot ? `SET TRANSACTION SNAPSHOT '${snapshot}';` : ''}
SET LOCAL search_path TO pg_catalog, public;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle TO 'ISO, YMD';
SET LOCAL IntervalStyle TO 'iso_8601';
SET LOCAL extra_float_digits TO 3;
SET LOCAL bytea_output TO 'hex';
SELECT format($query$
  SELECT json_build_object('table', %L, 'definition', %L, 'count', count(*)::text,
    'first', coalesce(sum(('x' || substr(row_hash, 1, 16))::bit(64)::bigint), 0)::text,
    'second', coalesce(sum(('x' || substr(row_hash, 17, 16))::bit(64)::bigint), 0)::text)
  FROM (SELECT encode(sha256(convert_to(to_jsonb(row_data)::text, 'UTF8')), 'hex') AS row_hash
    FROM ONLY public.%I AS row_data) hashed
$query$, c.relname, encode(sha256(convert_to(jsonb_build_array(
  c.relkind,
  coalesce((SELECT jsonb_agg(jsonb_build_array(a.attname, format_type(a.atttypid, a.atttypmod),
    a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid)) ORDER BY a.attnum)
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped), '[]'::jsonb),
  coalesce((SELECT jsonb_agg(jsonb_build_array(co.conname, pg_get_constraintdef(co.oid), co.convalidated)
    ORDER BY co.conname COLLATE "C") FROM pg_constraint co WHERE co.conrelid = c.oid), '[]'::jsonb)
)::text, 'UTF8')), 'hex'), c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname COLLATE "C"
\\gexec
ROLLBACK;
`, { mode: 0o600 });
    const url = new URL(connectionUrlWithoutPassword(databaseUrl));
    const localDisposableTarget = isLocalRecoveryE2ERuntime() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      Number(url.port) === Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT) &&
      /^hafta_e2e_(?:source|candidate)$/.test(decodeURIComponent(url.pathname.slice(1)));
    if (!snapshot && !localDisposableTarget) {
      url.searchParams.set('sslmode', 'verify-full');
      url.searchParams.set('sslrootcert', 'system');
    }
    const result = await withPgpass(databaseUrl, (env) => runCommand('psql', [
      '--no-psqlrc', '--no-password', '--quiet', '--no-align', '--tuples-only',
      '--set=ON_ERROR_STOP=1', `--dbname=${url}`, `--file=${file}`,
    ], { env, timeoutMs: 25 * 60_000 }));
    if (result.code !== 0 || result.stdout.length === 0) throw new Error('Pemeriksaan snapshot database gagal.');
    return result.stdout.trim().split('\n').map((line) => JSON.parse(line) as SnapshotTableCheck);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export type OfflineDatabaseInventory = {
  database: string;
  transactionReadOnly: boolean;
  userSchemas: number;
  relations: number;
  routines: number;
  customTypes: number;
  extensions: number;
  largeObjects: number;
};

/** Read-only target inventory used before offline recovery; no row data is returned. */
export async function inspectOfflineDatabaseInventory(
  databaseUrl: string, validateTarget: RestoreTargetValidator,
): Promise<OfflineDatabaseInventory> {
  validateTarget(databaseUrl);
  const parsed = parsePostgresConnection(databaseUrl);
  const safeUrl = new URL(connectionUrlWithoutPassword(databaseUrl));
  safeUrl.searchParams.set('sslmode', 'verify-full');
  safeUrl.searchParams.set('sslrootcert', 'system');
  const query = `BEGIN READ ONLY;
SELECT current_database() || E'\\t' || current_setting('transaction_read_only') || E'\\t' ||
  (SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_toast%') || E'\\t' ||
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S','f')) || E'\\t' ||
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%') || E'\\t' ||
  (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND t.typtype IN ('e','d','r','c')) || E'\\t' ||
  (SELECT count(*) FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')) || E'\\t' ||
  (SELECT count(*) FROM pg_largeobject_metadata);
ROLLBACK;`;
  const result = await withPgpass(databaseUrl, (env) => runCommand('psql', [
    '--no-psqlrc', '--no-password', '--quiet', '--no-align', '--tuples-only', '--set=ON_ERROR_STOP=1',
    `--dbname=${safeUrl}`, '-c', query,
  ], { env: { ...env, PGCHANNELBINDING: new URL(databaseUrl).searchParams.get('channel_binding') ?? 'require',
    PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=15000' }, timeoutMs: 20_000 }));
  if (result.code !== 0) throw new Error('Offline target database inventory could not be verified.');
  const [database, readOnly, schemas, relations, routines, customTypes, extensions, largeObjects] = result.stdout.trim().split('\t');
  const inventory = { database, transactionReadOnly: readOnly === 'on', userSchemas: Number(schemas),
    relations: Number(relations), routines: Number(routines), customTypes: Number(customTypes),
    extensions: Number(extensions), largeObjects: Number(largeObjects) };
  if (database !== parsed.database || !inventory.transactionReadOnly ||
      Object.values(inventory).some((value) => typeof value === 'number' && !Number.isSafeInteger(value))) {
    throw new Error('Offline target database identity or read-only mode did not match.');
  }
  return inventory;
}

/** Execute a caller-owned, parameterized psql script atomically against a pre-validated isolated target. */
export async function executeIsolatedPostgresScript(params: {
  databaseUrl: string;
  script: string;
  variables: Record<string, string>;
  validateTarget: RestoreTargetValidator;
}): Promise<string> {
  params.validateTarget(params.databaseUrl);
  const directory = await mkdtemp(join(tmpdir(), 'hafta-recovery-state-'));
  const scriptPath = join(directory, 'operation.sql');
  try {
    await writeFile(scriptPath, params.script, { mode: 0o600, flag: 'wx' });
    const safeUrl = new URL(connectionUrlWithoutPassword(params.databaseUrl));
    const localE2ETarget = isLocalRecoveryE2ERuntime() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(safeUrl.hostname) &&
      Number(safeUrl.port) === Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT) &&
      /^hafta_e2e_(?:source|candidate)$/.test(decodeURIComponent(safeUrl.pathname.slice(1)));
    if (localE2ETarget) {
      safeUrl.searchParams.set('sslmode', 'disable');
      safeUrl.searchParams.delete('sslrootcert');
    } else {
      safeUrl.searchParams.set('sslmode', 'verify-full');
      safeUrl.searchParams.set('sslrootcert', 'system');
    }
    const result = await withPgpass(params.databaseUrl, (env) => runCommand('psql', [
      '--no-psqlrc', '--no-password', '--single-transaction', '--set=ON_ERROR_STOP=1',
      '--quiet', '--no-align', '--tuples-only',
      ...Object.entries(params.variables).map(([key, value]) => `--set=${key}=${value}`),
      `--dbname=${safeUrl}`, `--file=${scriptPath}`,
    ], { env: { ...env, PGOPTIONS: '-c statement_timeout=15000 -c lock_timeout=10000' }, timeoutMs: 30_000 }));
    if (result.code !== 0) throw new Error('Isolated recovery state operation failed; transaction rolled back.');
    return result.stdout.trim();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function listArchive(params: {
  archivePath: string;
  timeoutMs?: number;
}): Promise<{ objectCount: number; tableCount: number; publicSequenceCount: number; stderrTail: string }> {
  try {
    const result = await runCommand('pg_restore', ['--list', params.archivePath], {
      timeoutMs: params.timeoutMs ?? 120_000,
    });
    if (result.code !== 0) {
      throw new Error(`pg_restore --list gagal: ${result.stderr.trim().slice(-500)}`);
    }
    const lines = result.stdout.split('\n').filter((line) => line && !line.startsWith(';'));
    const tableCount = lines.filter((line) => /^\d+; \d+ \d+ TABLE /.test(line) &&
      !/^\d+; \d+ \d+ TABLE (DATA|ATTACH) /.test(line)).length;
    const publicSequenceCount = lines.filter((line) => /^\d+; \d+ \d+ SEQUENCE public /.test(line)).length;
    return { objectCount: lines.length, tableCount, publicSequenceCount, stderrTail: result.stderr.slice(-500) };
  } catch (error) {
    if (error instanceof Error && error.message.includes('pg_restore')) throw error;
    throw new Error('pg_restore tidak tersedia pada worker. Arsip tidak dapat divalidasi.');
  }
}

export type TestRestoreTarget = {
  databaseUrl: string;
  kind: 'ISOLATED_TEST' | 'OFFLINE_ISOLATED';
};

export type RestoreTargetValidator = (databaseUrl: string) => unknown;

/**
 * Validate that a test restore destination is not the configured production
 * database. This is a hard guard, not a UI hint.
 */
export function assertIsolatedRestoreTarget(targetUrl: string) {
  if (process.env.BACKUP_TEST_RESTORE_ENABLED !== 'true') {
    throw new Error('Test restore dinonaktifkan (BACKUP_TEST_RESTORE_ENABLED != true).');
  }

  const target = parsePostgresConnection(targetUrl);
  const targetOptions = new URL(targetUrl).searchParams;
  const endpoint = (host: string) => {
    const canonical = host.toLowerCase().replace(/\.$/, '');
    return /^(ep-[a-z0-9-]+)\.[a-z0-9.-]+\.neon\.tech$/.exec(canonical)?.[1].replace(/-pooler$/, '') ?? null;
  };
  const targetEndpoint = endpoint(target.host);
  if (!targetEndpoint || target.host.split('.')[0].toLowerCase() !== targetEndpoint ||
      target.port !== '5432' || !['require', 'verify-full'].includes(target.sslmode ?? '') ||
      [...targetOptions.keys()].some((key) => !['sslmode', 'channel_binding'].includes(key))) {
    throw new Error('Target restore wajib memakai endpoint Neon langsung dengan TLS.');
  }

  const configured = [
    process.env.DATABASE_URL,
    process.env.DIRECT_DATABASE_URL,
    process.env.DIRECT_URL,
    process.env.DATABASE_URL_UNPOOLED,
  ].filter((value): value is string => Boolean(value?.trim()));

  if (!process.env.DATABASE_URL?.trim()) throw new Error('Identitas database aplikasi belum dikonfigurasi.');
  for (const candidate of configured) {
    const current = parsePostgresConnection(candidate);
    const currentEndpoint = endpoint(current.host);
    if (!currentEndpoint || currentEndpoint === targetEndpoint) {
      throw new Error('Target test restore identik dengan endpoint aplikasi atau identitas aplikasi tidak dapat diverifikasi.');
    }
  }

  const identity = `${target.host.toLowerCase().replace(/\.$/, '')}:${target.port}/${target.database}`;
  if (process.env.BACKUP_TEST_DATABASE_TARGET?.trim() !== identity) {
    throw new Error('Identitas target tidak cocok dengan BACKUP_TEST_DATABASE_TARGET.');
  }
  return identity;
}

export async function restoreArchiveToDatabase(params: {
  archivePath: string;
  target: TestRestoreTarget;
  timeoutMs?: number;
  requireEmpty?: boolean;
  strictEmpty?: boolean;
  validateTarget?: RestoreTargetValidator;
}): Promise<{ stderrTail: string }> {
  const validateTarget = params.validateTarget ?? assertIsolatedRestoreTarget;
  validateTarget(params.target.databaseUrl);
  const version = await getPostgresClientVersion('pg_restore');
  if (!version) throw new Error('pg_restore tidak tersedia pada worker.');

  if (process.env.VERCEL) {
    const archiveBytes = (await stat(params.archivePath)).size;
    const filesystem = await statfs(tmpdir());
    const availableBytes = Number(filesystem.bavail) * Number(filesystem.bsize);
    // The custom archive is rendered to SQL before psql starts. Estimate a
    // conservative 4x expansion plus working headroom and stay below Vercel's
    // 500 MiB /tmp quota. Reject early, before any target transaction starts.
    const requiredBytes = archiveBytes * 4 + 32 * 1024 * 1024;
    const safeAvailableBytes = Math.min(availableBytes, 450 * 1024 * 1024);
    if (!Number.isSafeInteger(requiredBytes) || requiredBytes > safeAvailableBytes) {
      throw new Error('Arsip terlalu besar untuk kapasitas sementara aman worker Vercel. Target pemulihan belum disentuh.');
    }
  }

  const directory = await mkdtemp(join(tmpdir(), 'hafta-restore-sql-'));
  try {
    const script = join(directory, 'restore.sql');
    const lock = join(directory, 'lock.sql');
    await writeFile(script, '', { mode: 0o600 });
    await writeFile(lock, `DO $lock$ BEGIN
      IF NOT pg_try_advisory_xact_lock(119049324, 1) THEN
        RAISE EXCEPTION 'Target database sedang dipulihkan';
      END IF;
      ${params.requireEmpty ? `IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')
          AND table_schema NOT LIKE 'pg_%'
      ) THEN RAISE EXCEPTION 'Target database wajib kosong'; END IF;` : ''}
      ${params.strictEmpty ? `IF EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'
          AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      ) OR EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'
      ) OR EXISTS (
        SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'
          AND t.typtype IN ('e', 'd', 'r', 'c')
      ) OR EXISTS (
        SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public')
          AND nspname NOT LIKE 'pg_toast%'
      ) OR EXISTS (
        SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
      ) OR EXISTS (SELECT 1 FROM pg_largeobject_metadata)
      THEN RAISE EXCEPTION 'Target database wajib kosong'; END IF;` : ''}
    END $lock$;`, { mode: 0o600 });
    const rendered = await runCommand('pg_restore', [
      ...(params.requireEmpty ? [] : ['--clean', '--if-exists']),
      '--no-owner', '--no-privileges', `--file=${script}`, params.archivePath,
    ], { timeoutMs: params.timeoutMs });
    if (rendered.code !== 0) throw new Error('pg_restore gagal menyiapkan arsip untuk pemulihan.');

    validateTarget(params.target.databaseUrl);
    const url = new URL(connectionUrlWithoutPassword(params.target.databaseUrl));
    const localE2ETarget = isLocalRecoveryE2ERuntime() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      Number(url.port) === Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT) &&
      /^hafta_e2e_(?:source|candidate)$/.test(url.pathname.slice(1));
    if (localE2ETarget) {
      // Local lifecycle harness has no provider TLS certificate. This branch
      // is impossible in production and is bounded to its explicit loopback DB allowlist.
      url.searchParams.set('sslmode', 'disable');
      url.searchParams.delete('sslrootcert');
    } else {
      url.searchParams.set('sslmode', 'verify-full');
      url.searchParams.set('sslrootcert', 'system');
    }
    const result = await withPgpass(params.target.databaseUrl, (env) =>
      runCommand('psql', [
        '--no-psqlrc', '--no-password', '--single-transaction', '--set=ON_ERROR_STOP=1',
        `--dbname=${url}`, `--file=${lock}`, `--file=${script}`,
      ], { env, timeoutMs: params.timeoutMs ?? 2 * 60 * 60 * 1000 }),
    );
    if (result.code !== 0) {
      throw new Error(`pg_restore gagal menerapkan transaksi pada target (exit ${result.code}): ${safeRestoreErrorSummary(`${result.stderr}\n${result.stdout}`)}`);
    }
    return { stderrTail: '' };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
