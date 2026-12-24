import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLocalRecoveryE2ERuntime } from '@/lib/security/local-recovery-e2e';

function setDisposableHarnessEnvironment() {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('HAFTA_LOCAL_RECOVERY_E2E', '1');
  vi.stubEnv('HAFTA_RUN_DISPOSABLE_PG', '1');
  vi.stubEnv('HAFTA_LOCAL_RECOVERY_E2E_PG_PORT', '55678');
  vi.stubEnv('DATABASE_URL', 'postgresql://e2e_owner:synthetic@127.0.0.1:55678/hafta_e2e_source');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://127.0.0.1:34567');
}

afterEach(() => vi.unstubAllEnvs());

describe('local recovery E2E capability guard', () => {
  it('accepts only an explicitly marked loopback disposable runtime', () => {
    setDisposableHarnessEnvironment();
    expect(isLocalRecoveryE2ERuntime()).toBe(true);
  });

  it('fails closed in production even when local test flags are present', () => {
    setDisposableHarnessEnvironment();
    vi.stubEnv('NODE_ENV', 'production');
    expect(isLocalRecoveryE2ERuntime()).toBe(false);
  });

  it('rejects missing harness marker, remote database, and non-loopback app URL', () => {
    setDisposableHarnessEnvironment();
    vi.stubEnv('HAFTA_RUN_DISPOSABLE_PG', '');
    expect(isLocalRecoveryE2ERuntime()).toBe(false);

    setDisposableHarnessEnvironment();
    vi.stubEnv('DATABASE_URL', 'postgresql://e2e_owner:synthetic@db.example.test:55678/hafta_e2e_source');
    expect(isLocalRecoveryE2ERuntime()).toBe(false);

    setDisposableHarnessEnvironment();
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.test');
    expect(isLocalRecoveryE2ERuntime()).toBe(false);
  });
});
