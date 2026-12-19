import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getDb } from '@/db';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';

export const dynamic = 'force-dynamic';

/**
 * Readiness probe minimal. Tidak memuat data pengguna/secret.
 * 200 = aplikasi + database dapat menjawab; 503 = database tidak tersedia.
 */
export async function GET() {
  const started = Date.now();
  try {
    await getDb().execute(sql`select 1`);
    return NextResponse.json(
      {
        status: 'ok',
        db: 'ok',
        latencyMs: Date.now() - started,
        time: new Date().toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    let localE2EDiagnostic: { name: string; code: string | null; category: string } | undefined;
    if (isLocalRecoveryE2ERuntime()) {
      const errorName = error instanceof Error && /^[A-Za-z]+Error$/.test(error.name) ? error.name : 'Error';
      const errorCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' &&
        /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : null;
      const message = error instanceof Error ? error.message : '';
      const category = /Disposable PostgreSQL adapter rejected target host/.test(message)
        ? 'local_adapter_target_host'
        : /Disposable PostgreSQL adapter rejected target port/.test(message)
          ? 'local_adapter_target_port'
          : /Disposable PostgreSQL adapter rejected target database/.test(message)
            ? 'local_adapter_target_database'
            : /Disposable PostgreSQL adapter rejected pg module path/.test(message)
              ? 'local_adapter_module_path'
              : /Disposable PostgreSQL adapter configuration is incomplete/.test(message)
                ? 'local_adapter_config_incomplete'
        : /Cannot find module|Cannot find package|Module not found/i.test(message)
          ? 'module_resolution'
          : /connect|socket|server unexpectedly closed|timeout/i.test(message)
            ? 'database_transport'
            : /execute|query|drizzle/i.test(message)
              ? 'database_api'
              : 'database_operation';
      localE2EDiagnostic = { name: errorName, code: errorCode, category };
    }
    return NextResponse.json(
      {
        status: 'error',
        db: 'unavailable',
        latencyMs: Date.now() - started,
        time: new Date().toISOString(),
        ...(localE2EDiagnostic ? { diagnostic: localE2EDiagnostic } : {}),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
