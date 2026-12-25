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
  now: Date;
}) {
  if (!input.configured) {
    return { status: 'NOT_CONFIGURED' as const, deliveryFresh: false };
  }
  const deliveryFresh = isRecent(input.acceptedAt, input.now, 24 * 60 * 60_000);
  const deliveryFailedRecently = isRecent(input.failedAt ?? null, input.now, 24 * 60 * 60_000);
  if (input.endpointStatus === 'OUTAGE') {
    return { status: 'OUTAGE' as const, deliveryFresh, deliveryFailedRecently };
  }
  const acceptedAt = input.acceptedAt ? Date.parse(input.acceptedAt) : Number.NEGATIVE_INFINITY;
  const failedAt = input.failedAt ? Date.parse(input.failedAt) : Number.NEGATIVE_INFINITY;
  if (deliveryFailedRecently && failedAt > acceptedAt) {
    return { status: 'DEGRADED' as const, deliveryFresh, deliveryFailedRecently };
  }
  if (deliveryFresh) return { status: 'OPERATIONAL' as const, deliveryFresh, deliveryFailedRecently };
  return { status: 'UNKNOWN' as const, deliveryFresh, deliveryFailedRecently };
}

export function describeEmailAcceptanceEvidence(input: {
  available: boolean;
  acceptedAt: string | null;
  failedAt?: string | null;
  failureCode?: string | null;
  providerHttpStatus?: number | null;
  now: Date;
}) {
  if (!input.available) {
    return 'Audit penerimaan pengiriman aplikasi tidak dapat dibaca; ketiadaan bukti belum dapat disimpulkan.';
  }
  if (!input.acceptedAt) {
    if (input.failedAt) {
      const failure = input.failureCode ? ` (${input.failureCode})` : '';
      const response = input.providerHttpStatus ? `; respons provider HTTP ${input.providerHttpStatus}` : '';
      return `Aplikasi mencatat percobaan email terakhir gagal sebelum ada acceptance provider${failure}${response}, pada ${input.failedAt}.`;
    }
    return 'Provider email dapat diakses, tetapi belum ditemukan catatan penerimaan pengiriman melalui aplikasi Hafta.';
  }
  if (input.failedAt && Date.parse(input.failedAt) > Date.parse(input.acceptedAt)
    && isRecent(input.failedAt, input.now, 24 * 60 * 60_000)) {
    const failure = input.failureCode ? ` (${input.failureCode})` : '';
    const response = input.providerHttpStatus ? `; respons provider HTTP ${input.providerHttpStatus}` : '';
    return `Percobaan email terakhir gagal sebelum acceptance provider${failure}${response}, pada ${input.failedAt}; acceptance sebelumnya tercatat ${input.acceptedAt}.`;
  }
  return isRecent(input.acceptedAt, input.now, 24 * 60 * 60_000)
    ? `Aplikasi mencatat provider menerima pengiriman pada ${input.acceptedAt}; ini bukan bukti delivery ke inbox.`
    : `Catatan acceptance terakhir dari aplikasi adalah ${input.acceptedAt} dan sudah lebih dari 24 jam.`;
}

export function getFullSystemRpoPolicyNote(input: {
  rpoHours: number;
  enabledSchedules: readonly { type: string; frequency: string; hour: number; timezone: string }[];
}) {
  const fullSystemDaily = input.enabledSchedules.find((schedule) =>
    schedule.type === 'FULL_SYSTEM' && schedule.frequency === 'DAILY');
  if (!fullSystemDaily || input.rpoHours >= 24) return null;
  const time = `${String(fullSystemDaily.hour).padStart(2, '0')}:00 ${fullSystemDaily.timezone || 'Asia/Jakarta'}`;
  return `Kebijakan perlu ditinjau: Full System berjalan harian pukul ${time} (interval 24 jam), lebih jarang dari target RPO ${input.rpoHours} jam. Target dan jadwal tidak diubah.`;
}
