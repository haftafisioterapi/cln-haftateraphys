import { neon } from '@neondatabase/serverless';
import { assertIsolatedRestoreTarget } from './postgres';

const CRITICAL_TABLES = [
  'users',
  'patients',
  'appointments',
  'patient_documents',
  'therapy_progress_records',
  'audit_logs',
] as const;

export type RestoredDatabaseCheck = {
  tableCount: number;
  foreignKeyCount: number;
  sequenceCount: number;
  criticalTables: Record<string, boolean>;
  allCriticalTablesPresent: boolean;
  userCount: number | null;
};

/**
 * Read-only validation of an isolated restored database. Only aggregate counts
 * and existence checks are returned; no clinical rows are read into logs.
 */
export async function inspectRestoredDatabase(databaseUrl: string): Promise<RestoredDatabaseCheck> {
  assertIsolatedRestoreTarget(databaseUrl);
  const sql = neon(databaseUrl);

  const [tables] = (await sql`
    SELECT count(*)::int AS count
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `) as { count: number }[];
  const [foreignKeys] = (await sql`
    SELECT count(*)::int AS count
    FROM pg_constraint
    WHERE contype = 'f'
  `) as { count: number }[];
  const [sequences] = (await sql`
    SELECT count(*)::int AS count
    FROM information_schema.sequences
    WHERE sequence_schema = 'public'
  `) as { count: number }[];
  const tableRows = (await sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `) as { table_name: string }[];
  const [users] = (await sql`SELECT count(*)::int AS count FROM users`) as { count: number }[];

  const present = new Set(tableRows.map((row) => row.table_name));
  const criticalTables = Object.fromEntries(CRITICAL_TABLES.map((table) => [table, present.has(table)]));

  return {
    tableCount: tables?.count ?? 0,
    foreignKeyCount: foreignKeys?.count ?? 0,
    sequenceCount: sequences?.count ?? 0,
    criticalTables,
    allCriticalTablesPresent: CRITICAL_TABLES.every((table) => present.has(table)),
    userCount: users?.count ?? null,
  };
}
