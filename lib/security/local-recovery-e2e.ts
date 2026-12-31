/** Test adapters are enabled only for a disposable loopback recovery harness. */
export function isLocalRecoveryE2ERuntime() {
  if (process.env.HAFTA_LOCAL_RECOVERY_E2E !== '1' || process.env.HAFTA_RUN_DISPOSABLE_PG !== '1' ||
      !['development', 'test'].includes(process.env.NODE_ENV ?? '')) return false;

  const port = Number(process.env.HAFTA_LOCAL_RECOVERY_E2E_PG_PORT);
  if (!Number.isInteger(port) || port < 55_000 || port > 59_999) return false;

  try {
    const database = new URL(process.env.DATABASE_URL ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || Number(database.port) !== port ||
        !/^hafta_e2e_(?:source|candidate)$/.test(database.pathname.slice(1))) return false;
    if (process.env.NODE_ENV === 'test') return true;

    const app = new URL(process.env.NEXT_PUBLIC_APP_URL ?? process.env.BETTER_AUTH_URL ?? '');
    const appPort = Number(app.port);
    return ['localhost', '127.0.0.1', '[::1]'].includes(app.hostname) && appPort >= 32_000 && appPort <= 39_999;
  } catch {
    return false;
  }
}
