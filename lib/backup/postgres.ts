import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
  sanitizedUrl: string;
  pgpassLine: string;
};

const PGPASS_ESCAPE = /([\\:])/g;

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
    sanitizedUrl: sanitized.toString(),
    pgpassLine: `${escapePgpass(host)}:${escapePgpass(port)}:${escapePgpass(database)}:${escapePgpass(user)}:${escapePgpass(password)}`,
  };
}

export function describeDatabaseTarget(databaseUrl: string): string {
  const parsed = parsePostgresConnection(databaseUrl);
  return `${parsed.host}:${parsed.port}/${parsed.database}`;
}

function connectionUrlWithoutPassword(databaseUrl: string): string {
  const parsed = parsePostgresConnection(databaseUrl);
  const sanitized = new URL(parsed.sanitizedUrl);
  if (!sanitized.searchParams.get('sslmode')) {
    sanitized.searchParams.set('sslmode', 'require');
  }
  return sanitized.toString();
}

type CommandResult = {
  stdout: string;
  stderr: string;
  code: number;
};

async function runCommand(
  command: string,
  args: string[],
  options: { env?: Record<string, string | undefined>; timeoutMs?: number } = {},
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdout: Buffer[] = [];
    let stderr = '';
    let settled = false;

    const timer = setTimeout(
      () => {
        if (settled) return;
        settled = true;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
        reject(new Error(`${command} melebihi batas waktu.`));
      },
      options.timeoutMs ?? 10 * 60 * 1000,
    );
    timer.unref();

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.reduce((total, item) => total + item.length, 0) < 64 * 1024) {
        stdout.push(chunk);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      // Keep a bounded tail; never store the whole output in memory.
      stderr = (stderr + chunk.toString('utf8')).slice(-8_000);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout: Buffer.concat(stdout).toString('utf8'), stderr, code: code ?? 1 });
    });
  });
}

async function withPgpass<T>(databaseUrl: string, run: (env: Record<string, string>) => Promise<T>): Promise<T> {
  const parsed = parsePostgresConnection(databaseUrl);
  const directory = await mkdtemp(join(tmpdir(), 'hafta-backup-pg-'));
  const pgpassPath = join(directory, 'pgpass');
  try {
    await writeFile(pgpassPath, `${parsed.pgpassLine}\n`, { mode: 0o600 });
    return await run({
      PGPASSFILE: pgpassPath,
      PGPASSWORD: '',
      PGHOST: parsed.host,
      PGPORT: parsed.port,
      PGDATABASE: parsed.database,
      PGUSER: parsed.user,
      PGSSLMODE: parsed.sslmode ?? 'require',
      // Avoid interactive password prompt and locale-dependent output.
      PGCONNECT_TIMEOUT: '30',
      PGCLIENTENCODING: 'UTF8',
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function getPostgresClientVersion(tool: 'pg_dump' | 'pg_restore'): Promise<string | null> {
  try {
    const result = await runCommand(tool, ['--version'], { timeoutMs: 10_000 });
    if (result.code !== 0) return null;
    return result.stdout.trim() || result.stderr.trim() || null;
  } catch {
    return null;
  }
}

export async function dumpDatabase(params: {
  databaseUrl: string;
  outputPath: string;
  timeoutMs?: number;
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
    `--file=${params.outputPath}`,
    `--dbname=${connectionUrlWithoutPassword(params.databaseUrl)}`,
  ];

  const result = await withPgpass(params.databaseUrl, (env) =>
    runCommand('pg_dump', args, { env, timeoutMs: params.timeoutMs ?? 60 * 60 * 1000 }),
  );

  if (result.code !== 0) {
    throw new Error(`pg_dump gagal (exit ${result.code}): ${result.stderr.trim().split('\n').slice(-3).join(' ')}`);
  }
  return { stderrTail: result.stderr.slice(-1_000), version };
}

export async function listArchive(params: {
  archivePath: string;
  timeoutMs?: number;
}): Promise<{ objectCount: number; tableCount: number; stderrTail: string }> {
  try {
    const result = await runCommand('pg_restore', ['--list', params.archivePath], {
      timeoutMs: params.timeoutMs ?? 120_000,
    });
    if (result.code !== 0) {
      throw new Error(`pg_restore --list gagal: ${result.stderr.trim().slice(-500)}`);
    }
    const lines = result.stdout.split('\n').filter((line) => line && !line.startsWith(';'));
    const tableCount = lines.filter((line) => /\bTABLE\b/.test(line)).length;
    return { objectCount: lines.length, tableCount, stderrTail: result.stderr.slice(-500) };
  } catch (error) {
    if (error instanceof Error && error.message.includes('pg_restore')) throw error;
    throw new Error('pg_restore tidak tersedia pada worker. Arsip tidak dapat divalidasi.');
  }
}

export type TestRestoreTarget = {
  databaseUrl: string;
  kind: 'ISOLATED_TEST';
};

/**
 * Validate that a test restore destination is not the configured production
 * database. This is a hard guard, not a UI hint.
 */
export function assertIsolatedRestoreTarget(targetUrl: string) {
  const configured = [
    process.env.DATABASE_URL,
    process.env.DIRECT_DATABASE_URL,
    process.env.DIRECT_URL,
    process.env.DATABASE_URL_UNPOOLED,
  ].filter((value): value is string => Boolean(value?.trim()));

  const target = parsePostgresConnection(targetUrl);
  const directHost = (host: string) => host.toLowerCase().replace(/-pooler(?=\.)/, '');
  if (directHost(target.host) !== target.host.toLowerCase()) {
    throw new Error('Target test restore harus menggunakan endpoint langsung tanpa pengalihan host.');
  }
  for (const candidate of configured) {
    const current = parsePostgresConnection(candidate);
    if (directHost(current.host) === directHost(target.host) && current.port === target.port && current.database === target.database) {
      throw new Error('Target test restore identik dengan database aplikasi. Gunakan database terisolasi.');
    }
  }
  if (process.env.BACKUP_TEST_RESTORE_ENABLED !== 'true') {
    throw new Error('Test restore dinonaktifkan (BACKUP_TEST_RESTORE_ENABLED != true).');
  }
}

export async function restoreArchiveToDatabase(params: {
  archivePath: string;
  target: TestRestoreTarget;
  timeoutMs?: number;
}): Promise<{ stderrTail: string }> {
  assertIsolatedRestoreTarget(params.target.databaseUrl);
  const version = await getPostgresClientVersion('pg_restore');
  if (!version) throw new Error('pg_restore tidak tersedia pada worker.');

  const args = [
    '--clean',
    '--if-exists',
    '--no-owner',
    '--no-privileges',
    '--exit-on-error',
    '--single-transaction',
    `--dbname=${connectionUrlWithoutPassword(params.target.databaseUrl)}`,
    params.archivePath,
  ];

  const result = await withPgpass(params.target.databaseUrl, (env) =>
    runCommand('pg_restore', args, { env, timeoutMs: params.timeoutMs ?? 2 * 60 * 60 * 1000 }),
  );
  if (result.code !== 0) {
    throw new Error(`pg_restore gagal (exit ${result.code}): ${result.stderr.trim().split('\n').slice(-3).join(' ')}`);
  }
  return { stderrTail: result.stderr.slice(-1_000) };
}
