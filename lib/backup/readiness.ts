export type RecoveryReadiness = 'VERIFIED' | 'NEEDS_VERIFICATION' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

export type ReadinessInput = {
  now: Date;
  latestCompletedAt: Date | null;
  latestVerifiedAt: Date | null;
  latestTestRestoreAt: Date | null;
  latestTestRestoreStatus: 'COMPLETED' | 'FAILED' | null;
  rpoHours: number;
  testRestoreMaxAgeDays: number;
  storageAvailable: boolean;
  encryptionAvailable: boolean;
  workerHealthy: boolean;
  schedulerHealthy: boolean;
};

export type ReadinessResult = {
  status: RecoveryReadiness;
  reasons: string[];
  ageHours: number | null;
  testRestoreAgeDays: number | null;
};

/**
 * Evidence-based readiness. Never returns VERIFIED without a successful
 * integrity verification and a recent successful isolated test restore.
 */
export function computeRecoveryReadiness(input: ReadinessInput): ReadinessResult {
  const reasons: string[] = [];
  const ageHours = input.latestVerifiedAt ? (input.now.getTime() - input.latestVerifiedAt.getTime()) / 3_600_000 : null;
  const testRestoreAgeDays = input.latestTestRestoreAt
    ? (input.now.getTime() - input.latestTestRestoreAt.getTime()) / 86_400_000
    : null;

  if (!input.encryptionAvailable) {
    reasons.push('Kunci enkripsi backup tidak tersedia.');
  }
  if (!input.storageAvailable) {
    reasons.push('Penyimpanan backup tidak dapat diakses.');
  }
  if (!input.workerHealthy) {
    reasons.push('Worker backup tidak memiliki heartbeat terbaru.');
  }
  if (!input.schedulerHealthy) {
    reasons.push('Scheduler backup tidak memiliki heartbeat terbaru.');
  }

  if (!input.latestVerifiedAt) {
    return {
      status: 'UNKNOWN',
      reasons: [
        ...reasons,
        input.latestCompletedAt
          ? 'Belum ada titik pemulihan yang dapat dibuktikan dari backup terverifikasi.'
          : 'Belum ada backup yang selesai dan terverifikasi.',
      ],
      ageHours,
      testRestoreAgeDays,
    };
  }

  if (!input.storageAvailable || !input.encryptionAvailable) {
    return {
      status: 'CRITICAL',
      reasons,
      ageHours,
      testRestoreAgeDays,
    };
  }

  if (input.latestTestRestoreStatus === 'FAILED') {
    reasons.push('Test restore terakhir gagal.');
  }
  if (testRestoreAgeDays === null) {
    reasons.push('Belum pernah ada test restore terisolasi.');
  } else if (testRestoreAgeDays > input.testRestoreMaxAgeDays) {
    reasons.push(`Test restore terakhir lebih dari ${input.testRestoreMaxAgeDays} hari.`);
  }

  if (ageHours !== null && ageHours > input.rpoHours * 2) {
    reasons.unshift(`Recovery point terverifikasi lebih tua dari ${input.rpoHours * 2} jam.`);
    return { status: 'CRITICAL', reasons, ageHours, testRestoreAgeDays };
  }

  if (ageHours !== null && ageHours > input.rpoHours) {
    reasons.unshift(`RPO ${input.rpoHours} jam terlampaui oleh recovery point terverifikasi.`);
    return { status: 'WARNING', reasons, ageHours, testRestoreAgeDays };
  }

  if (
    !input.latestTestRestoreAt ||
    input.latestTestRestoreStatus !== 'COMPLETED' ||
    (testRestoreAgeDays !== null && testRestoreAgeDays > input.testRestoreMaxAgeDays)
  ) {
    return { status: 'WARNING', reasons, ageHours, testRestoreAgeDays };
  }

  if (!input.workerHealthy || !input.schedulerHealthy) {
    return { status: 'WARNING', reasons, ageHours, testRestoreAgeDays };
  }

  return {
    status: 'VERIFIED',
    reasons: ['Backup terverifikasi dalam RPO dan test restore terisolasi terbaru berhasil.'],
    ageHours,
    testRestoreAgeDays,
  };
}

export function computeScheduleHealth(nextRunAt: Date | null, now: Date, enabled: boolean) {
  if (!enabled) return 'DISABLED' as const;
  if (!nextRunAt) return 'UNKNOWN' as const;
  const lateMs = now.getTime() - nextRunAt.getTime();
  if (lateMs > 60 * 60_000) return 'MISSED' as const;
  if (lateMs > 0) return 'DUE' as const;
  return 'SCHEDULED' as const;
}
