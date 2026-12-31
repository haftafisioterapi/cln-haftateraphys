import type { IntegrationStatus } from './status';

export type BackupStorageProbe = 'CONNECTED' | 'DEGRADED' | 'DISCONNECTED' | 'NOT_CONFIGURED' | 'UNKNOWN';

export function resolveBackupStorageStatus(input: {
  configured: boolean;
  probe: BackupStorageProbe;
  latencyMs: number | null;
}) {
  if (!input.configured || input.probe === 'NOT_CONFIGURED') {
    return { status: 'NOT_CONFIGURED' as const, label: undefined };
  }
  if (input.probe === 'DISCONNECTED') return { status: 'OUTAGE' as const, label: undefined };
  if (input.probe === 'UNKNOWN') return { status: 'UNKNOWN' as const, label: undefined };
  if (input.probe === 'DEGRADED' || (input.latencyMs !== null && input.latencyMs > 3_000)) {
    return { status: 'DEGRADED' as const, label: 'Latensi tinggi' };
  }
  return { status: 'OPERATIONAL' as const, label: undefined };
}

function isRecent(value: string | null, now: Date, maxAgeMs: number) {
  if (!value) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= now.getTime() + 30_000 && now.getTime() - timestamp < maxAgeMs;
}

export function isBackupFailureUnrecovered(latestFailureAt: string | null, latestSuccessfulAt: string | null) {
  if (!latestFailureAt) return false;
  const failure = Date.parse(latestFailureAt);
  if (!Number.isFinite(failure)) return false;
  if (!latestSuccessfulAt) return true;
  const success = Date.parse(latestSuccessfulAt);
  return !Number.isFinite(success) || failure > success;
}

export function resolveBackupWorkerHealth(input: {
  now: Date;
  activeJobs: number;
  workerConfigured: boolean;
  workerHeartbeatAt: string | null;
  schedulerHeartbeatAt: string | null;
  latestSuccessfulAt: string | null;
  latestFailureAt: string | null;
}) {
  const activeJob = input.activeJobs > 0;
  const workerFresh = isRecent(input.workerHeartbeatAt, input.now, activeJob ? 15 * 60_000 : 3 * 60 * 60_000);
  const schedulerFresh = isRecent(input.schedulerHeartbeatAt, input.now, 3 * 60 * 60_000);
  const unrecoveredFailure = isBackupFailureUnrecovered(input.latestFailureAt, input.latestSuccessfulAt);
  let status: IntegrationStatus;
  let statusLabel: string | undefined;
  let detail: string;

  if (activeJob && !workerFresh) {
    status = 'OUTAGE';
    detail = 'Ada job backup aktif, tetapi heartbeat worker tidak diterima dalam 15 menit terakhir.';
  } else if (unrecoveredFailure) {
    status = input.latestSuccessfulAt ? 'DEGRADED' : 'OUTAGE';
    detail = input.latestSuccessfulAt
      ? 'Job backup gagal setelah backup sukses terakhir; kegagalan terbaru belum dipulihkan oleh job yang lebih baru.'
      : 'Job backup gagal dan belum ada backup sukses setelahnya.';
  } else if (workerFresh) {
    status = 'OPERATIONAL';
    statusLabel = activeJob ? undefined : 'Siaga';
    detail = activeJob
      ? 'Worker memiliki heartbeat baru saat menjalankan job.'
      : 'Worker terdeteksi aktif; tidak ada job backup yang sedang berjalan.';
  } else if (schedulerFresh) {
    status = 'UNKNOWN';
    statusLabel = 'Idle';
    detail = 'Heartbeat scheduler baru diterima, tetapi heartbeat eksekusi worker tidak tersedia; tidak ada job aktif.';
  } else if (input.workerConfigured || input.workerHeartbeatAt || input.schedulerHeartbeatAt) {
    status = 'UNKNOWN';
    detail = 'Tidak ada job aktif dan tidak ada heartbeat worker atau scheduler yang cukup baru untuk menilai eksekusi.';
  } else {
    status = 'NOT_CONFIGURED';
    detail = 'Konfigurasi worker tidak tersedia pada runtime ini dan belum ada heartbeat historis.';
  }

  const configurationReady = Boolean(input.workerConfigured || input.workerHeartbeatAt || input.schedulerHeartbeatAt);
  const stale = activeJob && !workerFresh;
  return {
    status,
    statusLabel,
    detail,
    configurationReady,
    stale,
    checkedAt: input.workerHeartbeatAt,
    schedulerFresh,
    workerFresh,
    unrecoveredFailure,
  };
}

export function resolveEmailIntegrationStatus(input: {
  configured: boolean;
  endpointStatus: IntegrationStatus;
  acceptedAt: string | null;
  failedAt?: string | null;
  delivery?: Pick<import('@/lib/email/send-email').BrevoEvidence, 'eventAt' | 'outcome'> | null;
  now: Date;
}) {
  if (!input.configured) {
    return { status: 'NOT_CONFIGURED' as const, deliveryFresh: false };
  }
  const deliveryFresh = isRecent(input.delivery?.eventAt ?? null, input.now, 24 * 60 * 60_000);
  if (input.endpointStatus === 'OUTAGE' || input.endpointStatus === 'DEGRADED') {
    return { status: input.endpointStatus, deliveryFresh };
  }
  if (input.failedAt && isRecent(input.failedAt, input.now, 24 * 60 * 60_000)
    && (!input.acceptedAt || Date.parse(input.failedAt) >= Date.parse(input.acceptedAt))) {
    return { status: 'DEGRADED' as const, deliveryFresh };
  }
  if (deliveryFresh && input.delivery && input.delivery.outcome !== 'unknown') {
    if (input.delivery.outcome !== 'delivered') return { status: 'DEGRADED' as const, deliveryFresh };
    if (input.acceptedAt && input.endpointStatus === 'OPERATIONAL') return { status: 'OPERATIONAL' as const, deliveryFresh };
  }
  return { status: 'UNKNOWN' as const, deliveryFresh };
}

export function getFullSystemRpoPolicyNote(input: {
  rpoHours: number;
  enabledSchedules: readonly { type: string; frequency: string; hour: number; timezone: string }[];
}) {
  const fullSystemDaily = input.enabledSchedules.find((schedule) =>
    schedule.type === 'FULL_SYSTEM' && schedule.frequency === 'DAILY');
  if (!fullSystemDaily || input.rpoHours >= 24) return null;
  const time = `${String(fullSystemDaily.hour).padStart(2, '0')}:00 ${fullSystemDaily.timezone || 'Asia/Jakarta'}`;
  if (input.enabledSchedules.some((s) => s.type === 'DATABASE' && s.frequency === 'EVERY_4_HOURS')) {
    return `Database dijadwalkan setiap 4 jam. RPO ${input.rpoHours} jam dinilai dari titik pemulihan terverifikasi. Full System berjalan harian pukul ${time}, sehingga intervalnya tetap 24 jam.`;
  }
  return `Kebijakan perlu ditinjau: Full System berjalan harian pukul ${time} (interval 24 jam), lebih jarang dari target RPO ${input.rpoHours} jam. Target dan jadwal tidak diubah.`;
}
