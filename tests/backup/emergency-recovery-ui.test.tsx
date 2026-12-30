import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { createEmergencyIncidentReference, EmergencyRecoveryControl } from '@/components/dashboard/backup/emergency-recovery-control';
import type { BackupRestoreView } from '@/server/queries/backup';

const request = {
  id: '11111111-1111-4111-8111-111111111111', reference: 'RST-P-SYNTHETIC',
  backupJobId: '22222222-2222-4222-8222-222222222222', backupReference: 'BKP-20261215-ABC123',
  backupType: 'FULL_SYSTEM', backupVerification: 'VERIFIED', kind: 'PRODUCTION', status: 'REQUESTED',
  requestedByName: 'Sandbox operator', requestedById: '33333333-3333-4333-8333-333333333333',
  requestedAt: new Date(0).toISOString(), requestReason: 'Synthetic emergency request.',
  approvedByName: null, approvedById: null, approvedAt: null, rejectedAt: null, rejectionReason: null,
  targetType: null, targetIdentifier: 'emergency-drill-sandbox', startedAt: null, completedAt: null,
  resultSummary: {}, errorMessage: null,
} as BackupRestoreView;

describe('Single Admin Emergency Recovery UI', () => {
  it('provides step-up credentials and an explicit audited RPO exception for freeze activation', () => {
    const html = renderToStaticMarkup(<EmergencyRecoveryControl
      enabled frozen={false} stateUnavailable={false} overrideActive={false} generation={1}
      freezeRequestId={null} freezeIncident={null} activeSuperAdmins={1}
      canonicalTarget="synthetic-target-identity" ownerAuthorizationConfigured
      safetyBackups={[]} productionRequests={[request]} testRestores={[]}
    />);
    expect(html).toContain('Konfirmasi password');
    expect(html).toContain('Masukkan kode OTP terbaru');
    expect(html).toContain('Saya mengotorisasi pengecualian RPO');
    expect(html).toContain('Aktifkan Write Freeze terpusat');
  });

  it('renders the automatic read-only incident field, accessible step-up labels, and requested form geometry', () => {
    const html = renderToStaticMarkup(<EmergencyRecoveryControl
      enabled frozen stateUnavailable={false} overrideActive={false} generation={1}
      freezeRequestId={request.id} freezeIncident="DRILL-20261215-SANDBOX" activeSuperAdmins={1}
      canonicalTarget="synthetic-target-identity" ownerAuthorizationConfigured
      safetyBackups={[{ restoreId: request.id, reference: 'BKP-SAFETY', status: 'COMPLETED', verificationStatus: 'VERIFIED' }]}
      productionRequests={[request]} testRestores={[]}
    />);

    expect(html).toContain('Incident reference');
    expect(html).toContain('readOnly=""');
    expect(html).toContain('Masukkan kode OTP');
    expect(html).toContain('Konfirmasi password');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('min-h-32');
    expect(html).toContain('Safety backup: BKP-SAFETY · COMPLETED / VERIFIED. Siap digunakan oleh Test Restore.');
    expect(html).toContain('Tahapan pemulihan');
    expect(html).not.toContain('type="number"');
    expect(html).not.toContain('QUEUE_DRILL ditolak sampai safety backup COMPLETED/VERIFIED');
  });

  it('restores the approved freeze-bound lifecycle after refresh without exposing reauthorization or duplicate queue actions', () => {
    const approved = {
      ...request,
      status: 'APPROVED',
      resultSummary: {
        authorizationMode: 'SINGLE_ADMIN_EMERGENCY', outcome: undefined,
        reason: 'Synthetic incident reason persisted in the approved request.',
        rollbackPlan: 'Keep the synthetic target isolated and preserve the source.',
        estimatedDataLossMinutes: 3, emergencyRequestId: request.id,
      },
    } as BackupRestoreView;
    const completedDrill = {
      ...request, id: '99999999-9999-4999-8999-999999999999', reference: 'RST-T-SYNTHETIC',
      kind: 'TEST', status: 'COMPLETED', resultSummary: { emergencyRequestId: request.id },
    } as BackupRestoreView;
    const html = renderToStaticMarkup(<EmergencyRecoveryControl
      enabled frozen stateUnavailable={false} overrideActive={false} generation={1}
      freezeRequestId={request.id} freezeIncident="DRILL-20261215-SANDBOX" activeSuperAdmins={1}
      canonicalTarget="synthetic-target-identity" ownerAuthorizationConfigured
      safetyBackups={[{ restoreId: request.id, reference: 'BKP-SAFETY', status: 'COMPLETED', verificationStatus: 'VERIFIED' }]}
      productionRequests={[approved]} testRestores={[completedDrill]}
    />);

    expect(html).toContain('Permintaan terikat pada Write Freeze: RST-P-SYNTHETIC');
    expect(html).toContain('Synthetic incident reason persisted in the approved request.');
    expect(html).toContain('Keep the synthetic target isolated and preserve the source.');
    expect(html).toContain('readOnly=""');
    expect(html).toContain('Test Restore: RST-T-SYNTHETIC · COMPLETED');
    expect(html).toContain('Tutup sebagai ABORTED — tanpa cutover');
    expect(html).toContain('Validasi emergency tercatat · Selesai');
    expect(html).toContain('Insiden ditutup · Menunggu');
    expect(html).toContain('Write Freeze dilepas · Menunggu');
    expect(html).not.toContain('Otorisasi emergency');
    expect(html).not.toContain('Antrekan Test Restore terisolasi');
    expect(html).not.toContain('emergency-request');
  });

  it('keeps a closed abort request visible and presents only the freeze release action', () => {
    const closed = {
      ...request,
      status: 'CANCELLED',
      resultSummary: {
        authorizationMode: 'SINGLE_ADMIN_EMERGENCY', outcome: 'ABORTED',
        reason: 'Synthetic incident reason persisted in the approved request.',
        rollbackPlan: 'Keep the synthetic target isolated and preserve the source.',
        emergencyRequestId: request.id,
      },
    } as BackupRestoreView;
    const html = renderToStaticMarkup(<EmergencyRecoveryControl
      enabled frozen stateUnavailable={false} overrideActive={false} generation={2}
      freezeRequestId={request.id} freezeIncident="DRILL-20261215-SANDBOX" activeSuperAdmins={1}
      canonicalTarget="synthetic-target-identity" ownerAuthorizationConfigured
      safetyBackups={[]} productionRequests={[closed]} testRestores={[]}
    />);

    expect(html).toContain('Insiden ditutup: ABORTED. Write Freeze tetap aktif');
    expect(html).toContain('Alasan pelepasan Write Freeze');
    expect(html).toContain('Lepas Write Freeze');
    expect(html).toContain('Insiden ditutup · Selesai');
    expect(html).toContain('Write Freeze dilepas · Menunggu');
    expect(html).toContain('Salin incident reference');
    expect(html).not.toContain('Tutup sebagai ABORTED — tanpa cutover');
    expect(html).not.toContain('Otorisasi emergency');
    expect(html).not.toContain('Antrekan Test Restore terisolasi');
  });

  it('restores a released emergency lifecycle from backend history after refresh', () => {
    const closed = {
      ...request,
      status: 'CANCELLED',
      resultSummary: {
        authorizationMode: 'SINGLE_ADMIN_EMERGENCY', outcome: 'ABORTED',
        reason: 'Synthetic incident reason persisted in the approved request.',
        rollbackPlan: 'Keep the synthetic target isolated and preserve the source.',
        emergencyRequestId: request.id,
      },
    } as BackupRestoreView;
    const html = renderToStaticMarkup(<EmergencyRecoveryControl
      enabled frozen={false} stateUnavailable={false} overrideActive={false} generation={4}
      freezeRequestId={null} freezeIncident={null} activeSuperAdmins={1}
      canonicalTarget="synthetic-target-identity" ownerAuthorizationConfigured
      safetyBackups={[]} productionRequests={[closed]} testRestores={[]}
    />);

    expect(html).toContain('Insiden ditutup: ABORTED. Write Freeze telah dilepas.');
    expect(html).toContain('Validasi emergency tercatat · Selesai');
    expect(html).toContain('Insiden ditutup · Selesai');
    expect(html).toContain('Write Freeze dilepas · Selesai');
    expect(html).toContain('Synthetic incident reason persisted in the approved request.');
    expect(html).toContain('Keep the synthetic target isolated and preserve the source.');
  });

  it('generates a valid stable-format incident identifier from the selected request session', () => {
    const incident = createEmergencyIncidentReference(new Date('2026-12-15T12:00:00.000Z'), 'abcdef12-3456-7890');
    expect(incident).toBe('DRILL-20261215-ABCDEF12');
    expect(incident).toMatch(/^[A-Za-z0-9-]{8,80}$/);
  });
});
