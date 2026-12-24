import { describe, expect, it } from 'vitest';
import { authorizeEmergencyRpoException, evaluateApplicationReadyRpo, sameRecoveryPointBinding, type RecoveryPointBinding } from '@/lib/backup/recovery-rpo';

const now = new Date('2026-12-17T12:00:00.000Z');
const binding = (capturedAt: string, purpose: RecoveryPointBinding['purpose'] = 'PLANNED_CUTOVER'): RecoveryPointBinding => ({
  capturedAt, policyHours: 24, purpose, quarantineGeneration: 7,
});

describe('application-ready recovery point RPO policy', () => {
  it('accepts fresh points and rejects stale planned cutover points', () => {
    expect(evaluateApplicationReadyRpo({ binding: binding('2026-12-17T11:00:00Z'), now }).eligible).toBe(true);
    expect(evaluateApplicationReadyRpo({ binding: binding('2026-12-16T11:00:00Z'), now })).toMatchObject({
      eligible: false, code: 'RPO_EXCEEDED',
    });
  });

  it('rejects missing, invalid, and future point metadata', () => {
    expect(evaluateApplicationReadyRpo({ binding: null, now }).eligible).toBe(false);
    expect(evaluateApplicationReadyRpo({ binding: binding('not-a-date'), now }).eligible).toBe(false);
    expect(evaluateApplicationReadyRpo({ binding: binding('2026-12-17T12:01:00Z'), now }).code).toBe('RECOVERY_POINT_FUTURE');
  });

  it('compares database JSONB and file bindings by validated fields rather than key order', () => {
    const point = binding('2026-12-17T11:00:00Z');
    const jsonbObject = { quarantineGeneration: 7, purpose: point.purpose, policyHours: 24, capturedAt: point.capturedAt };
    expect(JSON.stringify(point)).not.toBe(JSON.stringify(jsonbObject));
    expect(sameRecoveryPointBinding(point, jsonbObject)).toBe(true);
    expect(sameRecoveryPointBinding(point, { ...jsonbObject, quarantineGeneration: 8 })).toBe(false);
  });

  it('allows stale emergency recovery only with a fresh, bounded, operation-bound exception', () => {
    const emergency = binding('2026-12-16T11:00:00Z', 'EMERGENCY_DISASTER_RECOVERY');
    const args = {
      binding: emergency, now, accepted: true, operatorId: '33333333-3333-4333-8333-333333333333',
      expiresAt: new Date(now.getTime() + 15 * 60_000), backupReference: 'BKP-20261215-ABC234',
      restoreId: '11111111-1111-4111-8111-111111111111', operationReference: 'OFFLINE-DRILL-20261215',
      databaseIdentity: 'local-target-db', r2Identity: 'local-target-r2',
    };
    const result = authorizeEmergencyRpoException(args);
    expect(result.eligible).toBe(true);
    expect(result.exception).toMatchObject({ backupReference: args.backupReference, restoreId: args.restoreId,
      operationReference: args.operationReference, quarantineGeneration: emergency.quarantineGeneration });
    expect(authorizeEmergencyRpoException({ ...args, accepted: false }).code).toBe('EMERGENCY_RPO_EXCEPTION_REQUIRED');
    expect(authorizeEmergencyRpoException({ ...args, expiresAt: new Date(now.getTime() + 31 * 60_000) }).eligible).toBe(false);
  });
});
