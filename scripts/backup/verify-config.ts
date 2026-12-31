/**
 * Read-only backup infrastructure readiness check.
 * Never prints credentials, connection strings, or object contents.
 */
import { loadBackupEnvironment } from './load-env';
import { neon } from '@neondatabase/serverless';
import { spawn } from 'node:child_process';
import { access, constants, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { listObjectsFrom } from '@/lib/storage/r2';
import {
  getBackupConfigStatus,
  getDirectDatabaseUrl,
  readBackupR2Config,
  readDocumentR2Config,
  checkTestRestoreTargets,
  getProductionRecoveryPolicy,
} from '@/lib/backup/config';
import { RECOVERY_SOURCE_LABEL, TEST_RESTORE_TARGET_LABEL } from '@/lib/backup/readiness';
import {
  buildPostgresConnectionEnvironment,
  getPostgresClientVersion,
  parsePostgresConnection,
  resolvePostgresExecutable,
  getSafePostgresStderrEvidence,
  safePgDumpErrorSummary,
  verifyPgDumpReadiness,
  verifyPgDumpSchemaOnly,
  type PostgresProcessEvidence,
} from '@/lib/backup/postgres';

type Check = { id: string; status: 'PASS' | 'FAIL' | 'BLOCKED' | 'INFO'; detail: string; testTarget?: boolean };

type CapturedProcess = {
  stdout: string;
  stderr: string;
  stderrBytes: number;
  stderrTruncated: boolean;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  spawnErrorCode: string | null;
  timedOut: boolean;
  outputLimited: boolean;
};

type NativePsqlDiagnostic = {
  process: Record<string, unknown>;
  identity: { querySucceeded: boolean; databaseMatches: boolean; roleMatches: boolean } | null;
  env: {
    credentialMode: ConnectionCredentialMode;
    pgpassFileCreated: boolean;
    pgpassMode: number | null;
    explicitPasswordEnvironmentPresent: boolean;
  } | null;
};

type ConnectionCredentialMode = 'ORIGINAL_URI' | 'LIBPQ_ENV' | 'APPLICATION_PGPASSFILE';

const EXPECTED_DATABASE = 'hafta-fisioterapi-db';
const EXPECTED_ROLE = 'neondb_owner';

function processEnvironmentBase(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ['PATH', 'SYSTEMROOT', 'LANG', 'LC_ALL', 'TZ', 'NODE_ENV']) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function safeSpawnCode(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return 'SPAWN_ERROR';
  const code = error.code;
  return typeof code === 'string' && /^[A-Z0-9_]{2,32}$/.test(code) ? code : 'SPAWN_ERROR';
}

function captureProcess(command: string, args: string[], env: Record<string, string>, timeoutMs: number): Promise<CapturedProcess> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    let stderrBytes = 0;
    let stderrTruncated = false;
    let outputLimited = false;
    let timedOut = false;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 2_000);
      killTimer.unref();
    }, timeoutMs);
    timer.unref();

    const finish = (result: CapturedProcess) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve(result);
    };

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length + chunk.length > 8_192) outputLimited = true;
      if (!outputLimited) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      stderr = (stderr + chunk.toString('utf8')).slice(-8_000);
      if (stderrBytes > 8_000) stderrTruncated = true;
    });
    child.on('error', (error) => finish({
      stdout: '', stderr: '', stderrBytes: 0, stderrTruncated: false,
      exitCode: null, signal: null, spawnErrorCode: safeSpawnCode(error), timedOut, outputLimited,
    }));
    child.on('close', (exitCode, signal) => finish({
      stdout, stderr, stderrBytes, stderrTruncated,
      exitCode, signal: signal as NodeJS.Signals | null, spawnErrorCode: null, timedOut, outputLimited,
    }));
  });
}

function sqlStateFrom(stderr: string): string | null {
  return stderr.match(/\bSQL state:\s*([0-9A-Z]{5})\b/i)?.[1]?.toUpperCase() ??
    stderr.match(/\bSQLSTATE[=: ]+([0-9A-Z]{5})\b/i)?.[1]?.toUpperCase() ?? null;
}

function summarizeProcess(result: CapturedProcess, stderr: string): Omit<PostgresProcessEvidence, 'environmentKeys' | 'executable' | 'executableAbsolute'> {
  const stage: PostgresProcessEvidence['stage'] = result.spawnErrorCode ? 'spawn'
    : result.timedOut ? 'timeout'
    : result.outputLimited ? 'output-limit'
    : 'completed';
  const safeMessage = result.spawnErrorCode ? 'Executable PostgreSQL tidak dapat dijalankan.'
    : result.timedOut ? 'PostgreSQL subprocess melewati batas waktu.'
    : result.outputLimited ? 'Output PostgreSQL melebihi batas aman.'
    : result.exitCode === 0 ? null : safePgDumpErrorSummary(stderr);
  return {
    stage,
    exitCode: result.exitCode,
    signal: result.signal,
    spawnErrorCode: result.spawnErrorCode,
    sqlState: sqlStateFrom(stderr),
    safeMessage,
    ...getSafePostgresStderrEvidence(stderr, result.stderrBytes),
    stderrTailTruncated: result.stderrTruncated,
  };
}

const identityQuery = "BEGIN READ ONLY; SELECT current_database() || E'\\t' || current_user; ROLLBACK;";

async function runPsqlIdentity(params: {
  executable: string;
  args: string[];
  env: Record<string, string>;
  credentialMode: ConnectionCredentialMode;
  pgpassPath?: string;
}): Promise<NativePsqlDiagnostic> {
  const result = await captureProcess(params.executable, params.args, params.env, 25_000);
  const evidence = summarizeProcess(result, result.stderr);
  const values = result.exitCode === 0 ? result.stdout.trim().split('\t') : [];
  let pgpassMode: number | null = null;
  if (params.pgpassPath) {
    try {
      const { mode } = await import('node:fs/promises').then(({ stat }) => stat(params.pgpassPath as string));
      pgpassMode = mode & 0o777;
    } catch {
      pgpassMode = null;
    }
  }
  return {
    process: {
      executable: basename(params.executable),
      executableAbsolute: isAbsolute(params.executable),
      ...evidence,
      environmentKeys: Object.keys(params.env).sort(),
    },
    identity: {
      querySucceeded: result.exitCode === 0,
      databaseMatches: values[0] === EXPECTED_DATABASE,
      roleMatches: values[1] === EXPECTED_ROLE,
    },
    env: {
      credentialMode: params.credentialMode,
      pgpassFileCreated: pgpassMode !== null,
      pgpassMode,
      explicitPasswordEnvironmentPresent: 'PGPASSWORD' in params.env,
    },
  };
}

function psqlQueryArguments(databaseUrl?: string): string[] {
  return [
    '--no-psqlrc', '--no-password', '--quiet', '--no-align', '--tuples-only',
    '--set=ON_ERROR_STOP=1', '--set=VERBOSITY=verbose',
    ...(databaseUrl ? [`--dbname=${databaseUrl}`] : []),
    '-c', identityQuery,
  ];
}

async function runOriginalUriPsql(databaseUrl: string, executable: string): Promise<NativePsqlDiagnostic> {
  const env = {
    ...processEnvironmentBase(),
    PGCONNECT_TIMEOUT: '20',
    PGCLIENTENCODING: 'UTF8',
    PGOPTIONS: '-c statement_timeout=15000 -c default_transaction_read_only=on',
  };
  // The URI remains inside a child argument and is never echoed by the shell or this process.
  return runPsqlIdentity({ executable, args: psqlQueryArguments(databaseUrl), env, credentialMode: 'ORIGINAL_URI' });
}

async function runLibpqEnvironmentPsql(databaseUrl: string, executable: string): Promise<NativePsqlDiagnostic> {
  const url = new URL(databaseUrl);
  const env: Record<string, string> = {
    ...processEnvironmentBase(),
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
    PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get('sslmode') ?? 'require',
    PGCONNECT_TIMEOUT: '20',
    PGCLIENTENCODING: 'UTF8',
    PGOPTIONS: '-c statement_timeout=15000 -c default_transaction_read_only=on',
  };
  const channelBinding = url.searchParams.get('channel_binding');
  if (channelBinding) env.PGCHANNELBINDING = channelBinding;
  return runPsqlIdentity({ executable, args: psqlQueryArguments(), env, credentialMode: 'LIBPQ_ENV' });
}

async function runApplicationPgpassPsql(databaseUrl: string, executable: string): Promise<NativePsqlDiagnostic> {
  const parsed = parsePostgresConnection(databaseUrl);
  const directory = await mkdtemp(join(tmpdir(), 'hafta-direct-diagnostic-'));
  const pgpassPath = join(directory, 'pgpass');
  try {
    await writeFile(pgpassPath, `${parsed.pgpassLine}\n`, { mode: 0o600, flag: 'wx' });
    const env = {
      ...processEnvironmentBase(),
      ...buildPostgresConnectionEnvironment(parsed, pgpassPath),
      PGOPTIONS: '-c statement_timeout=15000 -c default_transaction_read_only=on',
    };
    return await runPsqlIdentity({ executable, args: psqlQueryArguments(), env,
      credentialMode: 'APPLICATION_PGPASSFILE', pgpassPath });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function inspectLibpq(psqlExecutable: string) {
  let packageDeclaresStaticLibpq = false;
  try {
    const packageJsonPath = join(dirname(dirname(dirname(psqlExecutable))), 'package.json');
    const metadata: unknown = JSON.parse(await readFile(packageJsonPath, 'utf8'));
    packageDeclaresStaticLibpq = typeof metadata === 'object' && metadata !== null && 'description' in metadata &&
      typeof metadata.description === 'string' && /libpq statically linked/i.test(metadata.description);
  } catch {
    packageDeclaresStaticLibpq = false;
  }
  const ldd = await captureProcess('ldd', [psqlExecutable], processEnvironmentBase(), 5_000);
  if (ldd.spawnErrorCode || ldd.exitCode !== 0) {
    return { found: false, version: null, linkage: packageDeclaresStaticLibpq ? 'static-per-package-metadata' : 'unverified',
      opensslDynamicDependencies: [], probe: 'ldd-unavailable' };
  }
  const libraryMatch = ldd.stdout.match(/^\s*libpq\.so(?:\.[\d.]+)?\s+=>\s+([^\s]+)/m);
  const libraryPath = libraryMatch?.[1];
  const opensslDynamicDependencies = [...new Set(
    ldd.stdout.match(/^\s*lib(?:ssl|crypto)\.so(?:\.[\d.]+)?/gm)?.map((line) => line.trim()) ?? [],
  )].sort();
  if (libraryPath === 'not') {
    return { found: false, version: null, linkage: 'missing-shared-libpq',
      opensslDynamicDependencies, probe: 'ldd-missing-shared-libpq' };
  }
  if (!libraryPath) {
    return { found: false, version: null,
      linkage: packageDeclaresStaticLibpq ? 'static-per-package-metadata' : 'no-shared-libpq-detected',
      opensslDynamicDependencies, probe: 'ldd-no-shared-libpq' };
  }
  const python = await captureProcess('python3', [
    '-c', 'import ctypes,sys; print(ctypes.CDLL(sys.argv[1]).PQlibVersion())', libraryPath,
  ], processEnvironmentBase(), 5_000);
  const numericVersion = python.exitCode === 0 ? Number(python.stdout.trim()) : NaN;
  return {
    found: true,
    linkage: 'shared',
    version: Number.isInteger(numericVersion) && numericVersion > 0
      ? `${Math.floor(numericVersion / 10000)}.${numericVersion % 10000}` : null,
    opensslDynamicDependencies,
    probe: python.exitCode === 0 ? 'PQlibVersion' : 'version-probe-unavailable',
  };
}

async function resolveSystemPsql(bundledExecutable: string): Promise<string | null> {
  const bundledPath = isAbsolute(bundledExecutable) ? bundledExecutable : null;
  let bundledRealPath: string | null = null;
  if (bundledPath) {
    try {
      bundledRealPath = await realpath(bundledPath);
    } catch {
      bundledRealPath = null;
    }
  }
  for (const directory of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const candidate = join(directory, 'psql');
    try {
      await access(candidate, constants.X_OK);
      const candidateRealPath = await realpath(candidate);
      if (bundledRealPath && candidateRealPath === bundledRealPath) continue;
      return candidate;
    } catch {
      // Continue searching PATH without revealing candidate paths.
    }
  }
  return null;
}

async function inspectClientVersion(executable: string | null): Promise<string | null> {
  if (!executable) return null;
  const result = await captureProcess(executable, ['--version'], processEnvironmentBase(), 5_000);
  if (result.spawnErrorCode || result.exitCode !== 0) return null;
  return result.stdout.match(/\(PostgreSQL\)\s+([0-9]+(?:\.[0-9]+){1,2})/)?.[1] ?? null;
}

async function runDirectDatabaseDiagnostic() {
  const rawUrl = process.env.DIRECT_DATABASE_URL;
  const applicationUrl = getDirectDatabaseUrl();
  const format = (() => {
    if (!rawUrl) return null;
    if (!applicationUrl) return {
      accepted: false,
      boundaryWhitespace: rawUrl !== rawUrl.trim(),
      controlCharacters: /[\r\n\0]/.test(rawUrl),
    };
    try {
      const parsed = parsePostgresConnection(applicationUrl);
      const url = new URL(applicationUrl);
      const operationalUrl = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
      return {
        accepted: true,
        unpooled: !parsed.host.split('.')[0].endsWith('-pooler'),
        boundaryWhitespace: rawUrl !== rawUrl.trim(),
        controlCharacters: /[\r\n\0]/.test(rawUrl),
        usernamePresent: Boolean(parsed.user),
        passwordPresent: Boolean(parsed.password),
        sslmode: parsed.sslmode,
        channelBinding: url.searchParams.get('channel_binding'),
        queryParameterNames: [...url.searchParams.keys()].sort(),
        databaseMatchesOperational: operationalUrl ? decodeURIComponent(url.pathname.slice(1)) === decodeURIComponent(operationalUrl.pathname.slice(1)) : null,
        roleMatchesOperational: operationalUrl ? decodeURIComponent(url.username) === decodeURIComponent(operationalUrl.username) : null,
        endpointMatchesOperational: operationalUrl ? url.hostname.replace(/-pooler(?=\.)/, '') === operationalUrl.hostname.replace(/-pooler(?=\.)/, '') : null,
      };
    } catch {
      return { accepted: false };
    }
  })();

  const executableInfo = async (command: 'psql' | 'pg_dump' | 'pg_restore') => {
    try {
      const executable = resolvePostgresExecutable(command);
      const candidates = isAbsolute(executable)
        ? [executable]
        : (process.env.PATH ?? '').split(delimiter).map((directory) => join(directory, executable));
      let pathFound: string | null = null;
      for (const candidate of candidates) {
        try {
          await access(candidate, constants.X_OK);
          pathFound = candidate;
          break;
        } catch {
          // Continue searching PATH without exposing candidate paths.
        }
      }
      if (!pathFound) return { resolved: false, errorCode: 'ENOENT' };
      return {
        resolved: true,
        absolute: isAbsolute(pathFound),
        basename: basename(pathFound),
        resolution: pathFound.includes('@equin/pg-client-linux-x64') ? 'bundled-linux-x64' : 'PATH',
      };
    } catch (error) {
      return { resolved: false, errorCode: safeSpawnCode(error) };
    }
  };
  const [psqlExecutable, pgDumpExecutable, pgRestoreExecutable, psqlVersion, pgDumpVersion, pgRestoreVersion] = await Promise.all([
    executableInfo('psql'), executableInfo('pg_dump'), executableInfo('pg_restore'),
    getPostgresClientVersion('psql'), getPostgresClientVersion('pg_dump'), getPostgresClientVersion('pg_restore'),
  ]);
  const resolvedPsql = psqlExecutable.resolved && process.platform === 'linux' ? resolvePostgresExecutable('psql') : null;
  const libpq = resolvedPsql ? await inspectLibpq(resolvedPsql) : {
    found: false,
    version: null,
    probe: process.platform === 'linux' ? 'psql-unresolved' : 'not-probed-non-linux',
  };

  const bundledPsqlPath = psqlExecutable.resolved ? resolvePostgresExecutable('psql') : null;
  const systemPsqlPath = bundledPsqlPath ? await resolveSystemPsql(bundledPsqlPath) : null;
  const systemPsqlVersion = await inspectClientVersion(systemPsqlPath);
  const bundledMajorVersion = psqlVersion?.match(/PostgreSQL\)\s+([0-9]+)/)?.[1] ?? null;
  const systemMajorVersion = systemPsqlVersion?.split('.')[0] ?? null;
  const systemPsqlCompatible = systemPsqlPath !== null && bundledMajorVersion !== null && systemMajorVersion === bundledMajorVersion;

  let methodA: NativePsqlDiagnostic | null = null;
  let methodB: NativePsqlDiagnostic | null = null;
  let methodC: NativePsqlDiagnostic | null = null;
  if (rawUrl && systemPsqlPath && systemPsqlCompatible) {
    methodA = await runOriginalUriPsql(rawUrl, systemPsqlPath);
    methodB = await runLibpqEnvironmentPsql(rawUrl, systemPsqlPath);
    try {
      methodC = await runApplicationPgpassPsql(rawUrl, systemPsqlPath);
    } catch {
      methodC = null;
    }
  }
  const application = applicationUrl ? await verifyPgDumpReadiness(applicationUrl) : null;
  const identityMatches = (value: NativePsqlDiagnostic | null) => Boolean(
    value?.identity?.querySucceeded && value.identity.databaseMatches && value.identity.roleMatches,
  );
  const methodAMatches = identityMatches(methodA);
  const methodBMatches = identityMatches(methodB);
  const methodCMatches = identityMatches(methodC);
  const appIdentityMatches = application?.connection === true && application.database === EXPECTED_DATABASE && application.role === EXPECTED_ROLE;
  const schemaOnly = methodAMatches && methodBMatches && methodCMatches && appIdentityMatches && applicationUrl
    ? await verifyPgDumpSchemaOnly(applicationUrl)
    : { valid: false, diagnostic: null, skipped: 'Schema-only ditunda hingga metode A–D membuktikan expected identity.' };

  const report = {
    mode: 'diagnostic-only',
    operationalWorkerInvoked: false,
    schedulerInvoked: false,
    backupQueueReadOrClaimed: false,
    secrets: {
      databaseUrlPresent: Boolean(process.env.DATABASE_URL),
      directDatabaseUrlPresent: Boolean(rawUrl),
      workflowMapping: 'HAFTA_DIRECT_DATABASE_URL -> DIRECT_DATABASE_URL',
      valuesPrinted: false,
    },
    runtime: {
      platform: process.platform,
      architecture: process.arch,
      psql: { ...psqlExecutable, version: psqlVersion },
      systemPsql: {
        resolved: systemPsqlPath !== null,
        compatibleWithBundledMajor: systemPsqlCompatible,
        sameExecutableAsBundled: systemPsqlPath !== null && bundledPsqlPath !== null &&
          (!isAbsolute(bundledPsqlPath) || await realpath(systemPsqlPath).then((path) => path === bundledPsqlPath).catch(() => false)),
        version: systemPsqlVersion,
      },
      pgDump: { ...pgDumpExecutable, version: pgDumpVersion },
      pgRestore: { ...pgRestoreExecutable, version: pgRestoreVersion },
      libpq,
    },
    urlStructure: format,
    methods: {
      A_originalUriSystemPsql: methodA,
      B_minimalLibpqEnvironmentSystemPsql: methodB,
      C_applicationPgpassSystemPsql: methodC,
      D_applicationHelper: application ? {
        connection: application.connection,
        identityMatches: appIdentityMatches,
        missingSchemas: application.missingSchemas,
        missingTables: application.missingTables,
        missingSequences: application.missingSequences,
        rlsTables: application.rlsTables,
        process: application.process,
        diagnostic: application.diagnostic,
      } : null,
    },
    comparison: {
      A_matchesExpectedIdentity: methodAMatches,
      B_matchesExpectedIdentity: methodBMatches,
      C_matchesExpectedIdentity: methodCMatches,
      D_matchesExpectedIdentity: appIdentityMatches,
      allMethodsMatchExpectedIdentity: methodAMatches && methodBMatches && methodCMatches && appIdentityMatches,
    },
    schemaOnly,
  };
  console.log(JSON.stringify(report));
  if (!rawUrl || !format?.accepted || !systemPsqlCompatible || !methodAMatches || !methodBMatches || !methodCMatches || !appIdentityMatches || !schemaOnly.valid) {
    process.exitCode = 2;
  }
}

async function verifyOperationalDatabase(): Promise<{ database: string; role: string; host: string } | null> {
  const value = process.env.DATABASE_URL;
  if (!value || value !== value.trim() || /[\r\n"']/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname.endsWith('.neon.tech') ||
        !url.username || !url.password || url.searchParams.get('sslmode') !== 'require') return null;
    const sql = neon(value, { readOnly: true, fetchOptions: { signal: AbortSignal.timeout(8_000) } });
    const rows = await sql`select current_database() as database, current_user as role`;
    const database = rows[0]?.database;
    const role = rows[0]?.role;
    if (database !== 'hafta-fisioterapi-db' || role !== 'neondb_owner') return null;
    return { database, role, host: url.hostname.toLowerCase().replace(/-pooler(?=\.)/, '') };
  } catch {
    // Driver errors may contain endpoint or credential details.
    return null;
  }
}

async function main() {
  loadBackupEnvironment();
  if (process.argv.includes('--direct-db-diagnostic')) {
    await runDirectDatabaseDiagnostic();
    return;
  }
  const checks: Check[] = [];
  const status = getBackupConfigStatus();
  const directUrl = getDirectDatabaseUrl();
  const backupR2 = (() => {
    try {
      return readBackupR2Config();
    } catch {
      return null;
    }
  })();
  const documentR2 = (() => {
    try {
      return readDocumentR2Config();
    } catch {
      return null;
    }
  })();
  const operationalDatabase = await verifyOperationalDatabase();

  checks.push({
    id: 'DATABASE_URL',
    status: status.databaseConfigured && operationalDatabase ? 'PASS' : 'FAIL',
    detail: !status.databaseConfigured ? 'DATABASE_URL kosong.'
      : operationalDatabase ? 'Koneksi read-only dan identitas database operasional Hafta cocok.'
      : 'Koneksi read-only gagal atau identitas database/role bukan sumber operasional Hafta.',
  });
  checks.push({
    id: 'DIRECT_URL_FORMAT',
    status: directUrl ? 'PASS' : 'FAIL',
    detail: directUrl
      ? 'Format PostgreSQL valid; endpoint direct/unpooled dan mode TLS dapat dipakai.'
      : 'URL kosong/tidak valid, endpoint pooler, atau mode TLS tidak didukung.',
  });
  const directReadiness = directUrl ? await verifyPgDumpReadiness(directUrl) : null;
  checks.push({
    id: 'DIRECT_DATABASE_CONNECTION',
    status: directReadiness?.connection ? 'PASS' : directUrl ? 'FAIL' : 'BLOCKED',
    detail: directReadiness?.connection ? 'Koneksi langsung dengan TLS dan query read-only berhasil.'
      : directReadiness?.diagnostic ?? 'Tidak dijalankan karena URL direct tidak valid.',
  });
  const directHost = directUrl ? new URL(directUrl).hostname.toLowerCase().replace(/-pooler(?=\.)/, '') : null;
  const identityMatches = Boolean(directReadiness?.connection && operationalDatabase &&
    directReadiness.database === operationalDatabase.database && directReadiness.role === operationalDatabase.role &&
    directHost === operationalDatabase.host);
  checks.push({
    id: 'DATABASE_IDENTITY',
    status: identityMatches ? 'PASS' : directReadiness?.connection && operationalDatabase ? 'FAIL' : 'BLOCKED',
    detail: identityMatches ? 'Database, role, dan endpoint direct cocok dengan sumber aplikasi.'
      : directReadiness?.connection && operationalDatabase ? 'Identitas direct database tidak cocok dengan DATABASE_URL operasional Hafta.'
      : 'Identitas belum dibandingkan karena koneksi aplikasi atau direct belum lulus.',
  });
  const privilegesValid = Boolean(identityMatches && directReadiness?.missingSchemas === 0 &&
    directReadiness.missingTables === 0 && directReadiness.missingSequences === 0 && directReadiness.rlsTables === 0);
  checks.push({
    id: 'BACKUP_PRIVILEGE_PREFLIGHT',
    status: privilegesValid ? 'PASS' : identityMatches ? 'FAIL' : 'BLOCKED',
    detail: privilegesValid ? 'USAGE schema, SELECT table/sequence, dan pemeriksaan RLS lulus; ini belum membuktikan full data dump.'
      : directReadiness?.diagnostic ?? 'Pemeriksaan privilege belum dijalankan.',
  });
  const schemaReadiness = directUrl && identityMatches && privilegesValid
    ? await verifyPgDumpSchemaOnly(directUrl)
    : null;
  checks.push({
    id: 'PG_DUMP_SCHEMA_ONLY',
    status: schemaReadiness?.valid ? 'PASS' : schemaReadiness ? 'FAIL' : 'BLOCKED',
    detail: schemaReadiness?.valid ? 'pg_dump schema-only aktual lulus; kemampuan membaca seluruh data belum dibuktikan.'
      : schemaReadiness?.diagnostic ?? 'Schema-only preflight belum dijalankan.',
  });
  checks.push({
    id: 'PG_DUMP_FULL_DATA',
    status: 'INFO',
    detail: 'Belum terbukti oleh preflight. Hanya backup aktual COMPLETED/VERIFIED yang membuktikan full data dump.',
  });
  checks.push({
    id: 'BACKUP_R2',
    status: status.backupStorageConfigured ? 'PASS' : 'BLOCKED',
    detail: status.backupStorageConfigured
      ? `Bucket backup terkonfigurasi (${backupR2?.bucket ?? 'unknown'}).`
      : 'BACKUP_R2_* belum lengkap, tidak valid, atau memakai bucket/kredensial dokumen.',
  });
  checks.push({
    id: 'DOCUMENT_R2',
    status: status.documentStorageConfigured ? 'PASS' : 'BLOCKED',
    detail: status.documentStorageConfigured
      ? `Bucket dokumen terkonfigurasi (${documentR2?.bucket ?? 'unknown'}).`
      : 'R2_* dokumen belum lengkap.',
  });
  checks.push({
    id: 'ENCRYPTION',
    status: status.encryptionConfigured ? 'PASS' : 'BLOCKED',
    detail: status.encryptionConfigured
      ? `Keyring tersedia. Current key id: ${status.currentEncryptionKeyId}. Total key: ${status.encryptionKeyIds.length}.`
      : status.encryptionStatus === 'AVAILABLE' ? 'Keyring tersedia.' : RECOVERY_SOURCE_LABEL[status.encryptionStatus],
  });
  checks.push({
    id: 'WORKER_DISPATCH',
    status: status.workerConfigured ? 'PASS' : 'INFO',
    detail: status.workerConfigured
      ? 'BACKUP_WORKER_URL dan auth secret terkonfigurasi.'
      : 'Dispatch HTTP belum dikonfigurasi. Worker CLI dapat memproses antrean tanpa dispatch HTTP.',
  });

  for (const tool of ['pg_dump', 'pg_restore', 'psql'] as const) {
    const version = await getPostgresClientVersion(tool);
    checks.push({
      id: tool.toUpperCase(),
      status: version ? 'PASS' : 'BLOCKED',
      detail: version ?? `${tool} tidak ditemukan pada PATH.`,
    });
  }

  if (backupR2) {
    try {
      const page = await listObjectsFrom(backupR2, { maxKeys: 1, signal: AbortSignal.timeout(8_000) });
      checks.push({
        id: 'BACKUP_BUCKET_ACCESS',
        status: 'PASS',
        detail: `ListObjectsV2 berhasil; ${page.objects.length} objek pada halaman pertama.`,
      });
    } catch {
      checks.push({
        id: 'BACKUP_BUCKET_ACCESS',
        status: 'FAIL',
        detail: 'Bucket backup tidak dapat diakses dengan kredensial saat ini.',
      });
    }
  }

  if (documentR2) {
    try {
      const page = await listObjectsFrom(documentR2, { maxKeys: 100, signal: AbortSignal.timeout(8_000) });
      const count = page.objects.filter(({ key }) => !key.startsWith('_system-checks/') && !key.startsWith('backups/')).length;
      checks.push({
        id: 'SOURCE_DOCUMENT_ACCESS', status: 'PASS',
        detail: `ListObjectsV2 pada sumber dokumen berhasil; ${count} objek yang memenuhi filter di halaman pertama${page.isTruncated ? ' (daftar berlanjut)' : ''}.`,
      });
    } catch {
      checks.push({ id: 'SOURCE_DOCUMENT_ACCESS', status: 'FAIL', detail: 'Bucket sumber dokumen tidak dapat diakses.' });
    }
  }
  const testTargets = await checkTestRestoreTargets();
  if (testTargets.DATABASE === 'DISABLED') {
    checks.push({ id: 'TEST_RESTORE', status: 'INFO', detail: TEST_RESTORE_TARGET_LABEL.DISABLED });
  } else {
    const targetNames = {
      DATABASE: 'TEST_DATABASE_TARGET', DOCUMENTS: 'TEST_DOCUMENT_TARGET', FULL_SYSTEM: 'TEST_FULL_SYSTEM_TARGETS',
    } as const;
    for (const type of ['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM'] as const) {
      const code = testTargets[type];
      checks.push({
        id: targetNames[type], status: code === 'READY' ? 'PASS' : 'BLOCKED', testTarget: true,
        detail: code !== 'READY' ? `${code} · ${TEST_RESTORE_TARGET_LABEL[code]}`
          : type === 'DATABASE' ? 'Allowlist database cocok. Akses tulis belum diuji.'
          : 'Listing bucket uji berhasil. Listing kedua bucket operasional ditolak. Akses tulis belum diuji.',
      });
    }
  }
  if (getProductionRecoveryPolicy() === 'UNAVAILABLE') {
    checks.push({ id: 'RECOVERY_POLICY', status: 'BLOCKED', detail: 'Kebijakan pemulihan produksi tidak didukung.' });
  }

  for (const check of checks) {
    console.log(`${check.status.padEnd(7)} ${check.id.padEnd(22)} ${check.detail}`);
  }
  const required = checks.filter((check) => !check.testTarget && check.status !== 'INFO');
  const failed = required.filter((check) => check.status !== 'PASS').length;
  console.log(`\n${required.length - failed}/${required.length} pemeriksaan wajib PASS.`);
  if (failed > 0 || checks.some((check) => check.testTarget && check.status === 'BLOCKED')) process.exitCode = 2;
}

main().catch(() => {
  console.error('Pemeriksaan konfigurasi backup gagal.');
  process.exitCode = 1;
});
