import type { TestRestoreTargetCode } from './config';

export const TEST_RESTORE_TARGET_LABEL: Record<TestRestoreTargetCode, string> = {
  READY: 'Target terkonfigurasi.',
  DISABLED: 'Uji pemulihan nonaktif.',
  DATABASE_TARGET_MISSING: 'URL atau allowlist target database uji belum diisi.',
  DATABASE_TARGET_INVALID: 'Target database uji tidak lolos pemeriksaan isolasi.',
  RESTORE_TARGET_MISSING: 'Bucket, kredensial, atau allowlist R2 uji belum lengkap.',
  RESTORE_TARGET_MISMATCH: 'Identitas bucket R2 uji berbeda dari allowlist.',
  RESTORE_BUCKET_INVALID: 'Nama bucket R2 uji tidak valid.',
  RESTORE_BUCKET_EQUALS_SOURCE: 'Bucket R2 uji sama dengan bucket dokumen aktif.',
  RESTORE_BUCKET_EQUALS_BACKUP: 'Bucket R2 uji sama dengan bucket backup.',
  RESTORE_CREDENTIAL_INVALID: 'Format kredensial R2 uji tidak valid.',
  RESTORE_CREDENTIAL_REUSED: 'Kredensial R2 uji dipakai juga oleh bucket operasional.',
  RESTORE_ENDPOINT_INVALID: 'Endpoint R2 uji harus berupa HTTPS resmi untuk akun dan yurisdiksi bucket.',
  RESTORE_SOURCE_CONFIG_INVALID: 'Konfigurasi bucket dokumen sumber tidak valid.',
  RESTORE_BACKUP_CONFIG_INVALID: 'Konfigurasi bucket backup tidak valid.',
  RESTORE_STORAGE_UNREACHABLE: 'Listing bucket R2 uji gagal. Periksa bucket, endpoint, dan koneksi.',
  RESTORE_PERMISSION_INSUFFICIENT: 'R2 menolak listing bucket uji. Periksa token dan izin bucket.',
  RESTORE_PERMISSION_SCOPE_TOO_BROAD: 'Kredensial uji dapat membaca daftar objek bucket operasional.',
  RESTORE_PERMISSION_SCOPE_UNVERIFIED: 'Penolakan akses bucket operasional belum dapat dibuktikan.',
};

export const RECOVERY_SOURCE_LABEL = {
  AVAILABLE: 'Kunci artefak tersedia.',
  KEYRING_MISSING: 'Keyring backup belum dikonfigurasi.',
  KEYRING_INVALID: 'Konfigurasi keyring backup tidak valid.',
  HISTORICAL_KEY_UNAVAILABLE: 'Kunci historis artefak tidak tersedia pada keyring.',
  ARTIFACT_KEY_MISSING: 'ID kunci artefak belum dapat dibuktikan.',
  BACKUP_STORAGE_UNAVAILABLE: 'Penyimpanan backup tidak dapat diakses.',
  BACKUP_NOT_VERIFIED: 'Backup belum selesai dan terverifikasi, atau tidak lagi tersedia.',
  ARTIFACT_MISSING: 'Manifest atau arsip backup yang diperlukan tidak tersedia.',
  MANIFEST_UNVERIFIED: 'Manifest backup tidak dapat diperiksa.',
  MANIFEST_INVALID: 'Identitas atau integritas manifest backup tidak valid.',
  RECOVERY_POINT_MISSING: 'Waktu snapshot backup belum tercatat.',
} as const;

export type RecoverySourceCode = keyof typeof RECOVERY_SOURCE_LABEL;

export type RecoveryReadiness = 'VERIFIED' | 'NEEDS_VERIFICATION' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';

export type ReadinessInput = {
  now: Date;
  latestCompletedAt: Date | null;
  latestVerifiedAt: Date | null;
  latestTestRestoreAt: Date | null;
  latestTestRestoreStatus: 'COMPLETED' | 'FAILED' | null;
  testRestoreTargetReady: boolean;
  /** Database RPO applies only to scopes with an explicit policy. */
  rpoHours?: number;
  testRestoreMaxAgeDays: number;
  storageAvailable: boolean;
  encryptionAvailable: boolean;
  encryptionIssue?: string;
  sourceIssue?: string;
  sourceBlocked?: boolean;
  snapshotEquivalenceVerified?: boolean;
  workerHealthy: boolean;
  schedulerHealthy: boolean;
};

export type ReadinessResult = {
  status: RecoveryReadiness;
  reasons: string[];
  ageHours: number | null;
  testRestoreAgeDays: number | null;
};

export function evaluateRecoveryPointRpo(input: {
  recoveryPointAt: Date | null;
  now: Date;
  rpoHours: number;
  acceptEmergencyException?: boolean;
}) {
  if (!input.recoveryPointAt || Number.isNaN(input.recoveryPointAt.getTime())) return { eligible: false, code: 'RECOVERY_POINT_MISSING' as const, ageHours: null };
  const ageHours = (input.now.getTime() - input.recoveryPointAt.getTime()) / 3_600_000;
  if (ageHours < 0) return { eligible: false, code: 'RECOVERY_POINT_FUTURE' as const, ageHours };
  if (ageHours > input.rpoHours) return input.acceptEmergencyException
    ? { eligible: true, code: 'EMERGENCY_RPO_EXCEPTION' as const, ageHours }
    : { eligible: false, code: 'RPO_EXCEEDED' as const, ageHours };
  return { eligible: true, code: 'WITHIN_RPO' as const, ageHours };
}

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
    reasons.push(input.encryptionIssue ?? 'Kunci enkripsi backup tidak tersedia.');
  }
  if (input.sourceIssue) reasons.push(input.sourceIssue);
  if (input.snapshotEquivalenceVerified === false) reasons.push('Kesetaraan snapshot database belum dibuktikan.');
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
      status: !input.encryptionAvailable || !input.storageAvailable || input.sourceBlocked ? 'CRITICAL' : input.sourceIssue ? 'NEEDS_VERIFICATION' : 'UNKNOWN',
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

  if (ageHours !== null && ageHours < 0) {
    reasons.unshift('Waktu recovery point berada di masa depan relatif terhadap jam pemeriksaan; titik ini tidak memenuhi freshness/RPO.');
    return { status: 'CRITICAL', reasons, ageHours, testRestoreAgeDays };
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
  if (testRestoreAgeDays !== null && testRestoreAgeDays < 0) {
    reasons.push('Waktu test restore berada di masa depan relatif terhadap jam pemeriksaan.');
  }
  if (!input.testRestoreTargetReady) {
    reasons.push('Test restore nonaktif atau target terisolasi tidak tersedia; hasil historis tidak membuktikan kemampuan pemulihan saat ini.');
  } else if (testRestoreAgeDays === null) {
    reasons.push('Belum ada test restore berhasil pada target terisolasi yang saat ini dikonfigurasi.');
  } else if (testRestoreAgeDays > input.testRestoreMaxAgeDays) {
    reasons.push(`Test restore terakhir lebih dari ${input.testRestoreMaxAgeDays} hari.`);
  }

  if (input.rpoHours !== undefined && ageHours !== null && ageHours > input.rpoHours * 2) {
    reasons.unshift(`Recovery point terverifikasi lebih tua dari ${input.rpoHours * 2} jam.`);
    return { status: 'CRITICAL', reasons, ageHours, testRestoreAgeDays };
  }

  if (input.rpoHours !== undefined && ageHours !== null && ageHours > input.rpoHours) {
    reasons.unshift(`RPO ${input.rpoHours} jam terlampaui oleh recovery point terverifikasi.`);
    return { status: 'WARNING', reasons, ageHours, testRestoreAgeDays };
  }

  if (
    !input.testRestoreTargetReady ||
    !input.latestTestRestoreAt ||
    (testRestoreAgeDays !== null && testRestoreAgeDays < 0) ||
    input.latestTestRestoreStatus !== 'COMPLETED' ||
    (testRestoreAgeDays !== null && testRestoreAgeDays > input.testRestoreMaxAgeDays)
  ) {
    return { status: 'WARNING', reasons, ageHours, testRestoreAgeDays };
  }

  if (!input.workerHealthy || !input.schedulerHealthy || input.sourceIssue || input.snapshotEquivalenceVerified === false) {
    return { status: 'WARNING', reasons, ageHours, testRestoreAgeDays };
  }

  return {
    status: 'VERIFIED',
    reasons: [input.rpoHours === undefined
      ? 'Backup terverifikasi dan uji pemulihan terisolasi terbaru berhasil; tidak ada target RPO khusus untuk cakupan ini.'
      : `Backup terverifikasi dalam RPO ${input.rpoHours} jam dan uji pemulihan terisolasi terbaru berhasil.`],
    ageHours,
    testRestoreAgeDays,
  };
}

export function computeScheduleHealth(nextRunAt: Date | null, now: Date, enabled: boolean) {
  if (!enabled) return 'DISABLED' as const;
  if (!nextRunAt) return 'UNKNOWN' as const;
  const lateMs = now.getTime() - nextRunAt.getTime();
  if (lateMs > 60 * 60_000) return 'MISSED' as const;
  if (lateMs >= 0) return 'DUE' as const;
  return 'SCHEDULED' as const;
}
