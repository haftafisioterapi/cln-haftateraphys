import { evaluateRecoveryPointRpo } from './readiness';

export type RecoveryPurpose = 'PLANNED_CUTOVER' | 'EMERGENCY_DISASTER_RECOVERY';

export type RecoveryPointBinding = {
  capturedAt: string;
  policyHours: number;
  purpose: RecoveryPurpose;
  quarantineGeneration: number;
};

export type EmergencyRpoException = {
  acceptedBy: string;
  acceptedAt: string;
  expiresAt: string;
  backupReference: string;
  restoreId: string;
  operationReference: string;
  databaseIdentity: string;
  r2Identity: string;
  quarantineGeneration: number;
  recoveryPointAt: string;
  ageHours: number;
};

export function validateRecoveryPointBinding(value: unknown): value is RecoveryPointBinding {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const binding = value as Partial<RecoveryPointBinding>;
  return typeof binding.capturedAt === 'string' && Number.isFinite(Date.parse(binding.capturedAt)) &&
    Number.isFinite(binding.policyHours) && (binding.policyHours ?? 0) > 0 && (binding.policyHours ?? 0) <= 24 * 7 &&
    (binding.purpose === 'PLANNED_CUTOVER' || binding.purpose === 'EMERGENCY_DISASTER_RECOVERY') &&
    Number.isSafeInteger(binding.quarantineGeneration) && (binding.quarantineGeneration ?? 0) > 0;
}

export function sameRecoveryPointBinding(left: unknown, right: unknown): left is RecoveryPointBinding {
  return validateRecoveryPointBinding(left) && validateRecoveryPointBinding(right) &&
    left.capturedAt === right.capturedAt && left.policyHours === right.policyHours &&
    left.purpose === right.purpose && left.quarantineGeneration === right.quarantineGeneration;
}

export function evaluateApplicationReadyRpo(input: {
  binding: RecoveryPointBinding | null | undefined;
  now: Date;
}) {
  if (!input.binding || !validateRecoveryPointBinding(input.binding)) {
    return { eligible: false as const, exceptionRequired: false, code: 'RECOVERY_POINT_METADATA_INVALID' as const, ageHours: null };
  }
  const result = evaluateRecoveryPointRpo({
    recoveryPointAt: new Date(input.binding.capturedAt), now: input.now, rpoHours: input.binding.policyHours,
  });
  if (result.code === 'RECOVERY_POINT_MISSING' || result.code === 'RECOVERY_POINT_FUTURE') {
    return { eligible: false as const, exceptionRequired: false, code: result.code, ageHours: result.ageHours };
  }
  if (result.code === 'RPO_EXCEEDED') {
    return input.binding.purpose === 'EMERGENCY_DISASTER_RECOVERY'
      ? { eligible: true as const, exceptionRequired: true, code: result.code, ageHours: result.ageHours }
      : { eligible: false as const, exceptionRequired: false, code: result.code, ageHours: result.ageHours };
  }
  return { eligible: true as const, exceptionRequired: false, code: 'WITHIN_RPO' as const, ageHours: result.ageHours };
}

export function authorizeEmergencyRpoException(input: {
  binding: RecoveryPointBinding | null | undefined;
  now: Date;
  accepted: boolean;
  operatorId: string;
  expiresAt: Date;
  backupReference: string;
  restoreId: string;
  operationReference: string;
  databaseIdentity: string;
  r2Identity: string;
}): { eligible: boolean; code: string; exception?: EmergencyRpoException } {
  const evaluation = evaluateApplicationReadyRpo({ binding: input.binding, now: input.now });
  if (!evaluation.eligible) return { eligible: false, code: evaluation.code };
  if (!evaluation.exceptionRequired) {
    return input.accepted ? { eligible: false, code: 'RPO_EXCEPTION_NOT_REQUIRED' } : { eligible: true, code: 'WITHIN_RPO' };
  }
  if (!input.accepted) return { eligible: false, code: 'EMERGENCY_RPO_EXCEPTION_REQUIRED' };
  if (!input.binding || input.binding.purpose !== 'EMERGENCY_DISASTER_RECOVERY' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.operatorId) ||
      !Number.isFinite(input.expiresAt.getTime()) || input.expiresAt.getTime() <= input.now.getTime() ||
      input.expiresAt.getTime() - input.now.getTime() > 30 * 60_000) {
    return { eligible: false, code: 'EMERGENCY_RPO_EXCEPTION_BINDING_INVALID' };
  }
  return {
    eligible: true,
    code: 'EMERGENCY_RPO_EXCEPTION',
    exception: {
      acceptedBy: input.operatorId,
      acceptedAt: input.now.toISOString(),
      expiresAt: input.expiresAt.toISOString(),
      backupReference: input.backupReference,
      restoreId: input.restoreId,
      operationReference: input.operationReference,
      databaseIdentity: input.databaseIdentity,
      r2Identity: input.r2Identity,
      quarantineGeneration: input.binding.quarantineGeneration,
      recoveryPointAt: input.binding.capturedAt,
      ageHours: evaluation.ageHours ?? 0,
    },
  };
}
