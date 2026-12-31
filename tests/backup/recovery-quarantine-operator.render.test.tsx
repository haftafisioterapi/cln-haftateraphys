import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RecoveryQuarantineOperator } from '@/components/dashboard/backup/recovery-quarantine-operator';

describe('recovery quarantine operator rendering', () => {
  it('shows only the bound operator validation and release stages for a ready candidate', () => {
    const markup = renderToStaticMarkup(<RecoveryQuarantineOperator state={{
      status: 'ACTIVE',
      operationReference: 'OFFLINE-DRILL-20261216',
      restoreId: '11111111-1111-4111-8111-111111111111',
      backupReference: 'BKP-20261216-ABC234',
      databaseIdentity: 'ep-synthetic-sandbox.ap-southeast-1.aws.neon.tech:5432/recovery_test',
      r2Identity: '0123456789abcdef0123456789abcdef/hafta-recovery-test',
      phase: 'READY',
      releaseState: null,
      writerContainmentReference: 'DRILL-WRITERS-001',
      validatedAt: new Date().toISOString(),
    }} />);

    expect(markup).toContain('Validasi operator pemulihan');
    expect(markup).toContain('OFFLINE-DRILL-20261216');
    expect(markup).toContain('Lepas quarantine terotorisasi');
    expect(markup).toContain('Konfirmasi containment writer untuk release');
    expect(markup).toContain('Konfirmasi pemeriksaan aplikasi');
    expect(markup).toContain('Masukkan kode OTP');
    expect(markup).not.toContain('synthetic-password');
  });

  it('hides the release controls when no quarantine is configured', () => {
    expect(renderToStaticMarkup(<RecoveryQuarantineOperator state={null} />)).toBe('');
    expect(renderToStaticMarkup(<RecoveryQuarantineOperator state={{
      status: 'DISABLED', operationReference: '', restoreId: '', backupReference: '', databaseIdentity: '',
      r2Identity: '', phase: '', releaseState: null, writerContainmentReference: null, validatedAt: null,
    }} />)).toBe('');
  });
});
