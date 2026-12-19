import { neon, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Pool as NodePgPool } from 'pg';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';
import * as schema from './schema';
import { createBackupOperationSignal, hasBackupExecutionBudget } from '@/lib/backup/execution-budget';

const defaultNeonFetch = neonConfig.fetchFunction as typeof fetch | undefined;
neonConfig.fetchFunction = (input: RequestInfo | URL, init?: RequestInit) => {
  if (!hasBackupExecutionBudget()) {
    return (defaultNeonFetch ?? globalThis.fetch)(input, init);
  }
  const budgetSignal = createBackupOperationSignal(30_000);
  const signal = init?.signal ? AbortSignal.any([init.signal, budgetSignal]) : budgetSignal;
  return (defaultNeonFetch ?? globalThis.fetch)(input, { ...init, signal });
};

let _sql: NeonQueryFunction<false, false> | null = null;
let _db: ReturnType<typeof drizzle> | null = null;
let _disposablePool: NodePgPool | null = null;

function createDisposablePostgresDatabase() {
  if (!isLocalRecoveryE2ERuntime()) {
    throw new Error('Disposable PostgreSQL adapter is restricted to an explicit local E2E runtime.');
  }
  const databaseUrl = process.env.DATABASE_URL;
  const allowedPort = Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT);
  const modulePath = process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_MODULE;
  if (!databaseUrl || !modulePath || !Number.isInteger(allowedPort) || allowedPort < 55_000 || allowedPort > 59_999) {
    throw new Error('Disposable PostgreSQL adapter configuration is incomplete.');
  }
  const target = new URL(databaseUrl);
  const databaseName = target.pathname.slice(1);
  const expectedModulePath = realpathSync(resolve(process.cwd(), 'scripts/recovery-e2e/node_modules/pg'));
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) throw new Error('Disposable PostgreSQL adapter rejected target host.');
  if (Number(target.port) !== allowedPort) throw new Error('Disposable PostgreSQL adapter rejected target port.');
  if (!/^hafta_e2e_(?:source|candidate)$/.test(databaseName)) throw new Error('Disposable PostgreSQL adapter rejected target database.');
  if (realpathSync(resolve(modulePath)) !== expectedModulePath) throw new Error('Disposable PostgreSQL adapter rejected pg module path.');

  const projectRequire = createRequire(resolve(process.cwd(), 'package.json'));
  const isolatedRequire = createRequire(resolve(modulePath, 'package.json'));
  const nodePg = projectRequire('drizzle-orm/node-postgres') as typeof import('drizzle-orm/node-postgres');
  const pg = isolatedRequire('pg') as typeof import('pg');
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 8, application_name: 'hafta-local-recovery-e2e' });
  _disposablePool = pool;
  const database = nodePg.drizzle(pool, { schema });
  type BatchQuery =
    | { toSQL(): { sql: string; params: unknown[] } }
    | { getQuery(): { sql: string; params: unknown[] } };
  const batch = async (queries: readonly BatchQuery[]) => {
    if (!isLocalRecoveryE2ERuntime()) throw new Error('Disposable PostgreSQL batch escaped its local E2E guard.');
    const client = await pool.connect();
    try {
      await client.query('begin');
      const results = [];
      for (const query of queries) {
        const isRawQuery = 'getQuery' in query;
        const compiled = isRawQuery ? query.getQuery() : query.toSQL();
        const result = await client.query(compiled.sql, compiled.params);
        results.push(isRawQuery ? result : result.rows);
      }
      await client.query('commit');
      return results;
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  };
  return Object.assign(database, { batch }) as unknown as ReturnType<typeof drizzle>;
}

function getSql() {
  if (!_sql) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error(
        'DATABASE_URL environment variable is not set. Make sure to set it in your Vercel project settings.',
      );
    }
    _sql = neon(databaseUrl);
  }
  return _sql;
}

export function getDb() {
  if (!_db) {
    if (process.env.HAFTA_LOCAL_RECOVERY_E2E === '1') {
      _db = createDisposablePostgresDatabase();
      return _db;
    }
    _db = drizzle(getSql(), { schema });
  }
  return _db;
}

export async function closeDisposablePostgresDatabase() {
  await _disposablePool?.end();
  _disposablePool = null;
  _db = null;
  _sql = null;
}

export { schema };
