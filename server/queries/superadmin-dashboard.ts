import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { appointments, auditLogs, backupSchedules, profiles, users } from '@/db/schema';
import { requireSession } from '@/lib/auth/require-session';
import { ForbiddenError, hasPermission, PERMISSIONS } from '@/lib/permissions';
import {
  ALERT_ACTION_TARGETS,
  ALERT_THRESHOLDS,
  countBySeverity,
  highestSeverity,
  severityPolicy,
  sortAlerts,
  type AlertCoverage,
  type AlertSeverity,
  type SystemAlert,
} from '@/lib/observability/alert-policy';
import {
  classifyAuditActivity,
  getAuditEventPresentation,
  type AuditEventCategory,
} from '@/lib/observability/audit-events';
import {
  aggregateIntegrationStatus,
  presentStatus,
  type IntegrationCriticality,
  resolveFreshness,
  FRESHNESS_THRESHOLDS_MS,
  type DataFreshness,
  type IntegrationStatus,
} from '@/lib/observability/status';
import { formatDateTime, jakartaDayKey, shortDayLabel, OBSERVABILITY_TIMEZONE } from '@/lib/observability/format';
import { getDatabaseHealth, getBackupOverview, type BackupOverview } from '@/server/queries/backup';
import { getDashboardStats } from '@/server/queries/dashboard-stats';
import { getMaintenanceFlags, decideMaintenance } from '@/lib/maintenance';
import { listObjectsFrom, readR2ConfigFromEnv } from '@/lib/storage/r2';
import { getEmailConfigurationStatus, checkBrevoDelivery, type BrevoEvidence } from '@/lib/email/send-email';
import { checkSentryIntegration, type SentryHealthSnapshot } from '@/lib/monitoring/sentry-health';
import {
  getFullSystemRpoPolicyNote,
  isBackupFailureUnrecovered,
  resolveBackupStorageStatus,
  resolveBackupWorkerHealth,
  resolveEmailIntegrationStatus,
} from '@/lib/observability/superadmin-health';

/**
 * Aggregation layer Beranda Superadmin — System Control Center.
 *
 * Aturan modul ini:
 * - Authorization diperiksa di sini (bukan hanya di halaman). Query tidak
 *   pernah mempercayai pemanggil.
 * - Setiap domain punya kontrak bertipe dan state eksplisit; kegagalan satu
 *   domain tidak menjatuhkan dashboard.
 * - Semua angka berasal dari database/health check aktual. Tidak ada mock.
 * - `null`/`UNKNOWN` tidak pernah diganti `0`.
 */

type SectionState = 'ok' | 'empty' | 'unavailable' | 'not_configured' | 'unknown';

type SectionError = { code: string; message: string };

const SAFE_ERROR: SectionError = {
  code: 'SECTION_UNAVAILABLE',
  message: 'Data bagian ini tidak dapat dimuat saat ini. Bagian lain tetap tersedia.',
};

type SectionResult<T> = { ok: true; data: T } | { ok: false; error: SectionError };

async function safeSection<T>(loader: () => Promise<T>): Promise<SectionResult<T>> {
  try {
    return { ok: true, data: await loader() };
  } catch (error) {
    // Jangan bocorkan pesan mentah provider/database ke client.
    console.error('[superadmin-dashboard] section failed', {
      name: error instanceof Error ? error.name : 'unknown',
      message: process.env.NODE_ENV === 'production' ? undefined : String(error).slice(0, 300),
    });
    return { ok: false, error: SAFE_ERROR };
  }
}

/**
 * Aturan akses murni (tanpa I/O) agar dapat diuji terpisah dan dipakai ulang
 * oleh route/API lain tanpa menduplikasi logika otorisasi.
 */
export function assertSuperadminControlCenterRole(role: string): void {
  if (role !== 'SUPER_ADMIN') {
    throw new ForbiddenError('Beranda System Control Center hanya untuk Super Admin.');
  }
}

/** Guard tunggal untuk seluruh data System Control Center. Default deny. */
export async function requireSuperadminControlCenterAccess() {
  const { session, role } = await requireSession({ redirectToLogin: false });
  assertSuperadminControlCenterRole(role);
  // Data pengguna dan audit adalah inti dashboard ini. Tanpa keduanya, seluruh
  // agregasi harus gagal tertutup — bukan menampilkan dashboard kosong.
  for (const permission of [PERMISSIONS.USER_LIST, PERMISSIONS.AUDIT_READ]) {
    if (!hasPermission(role, permission)) {
      throw new ForbiddenError('Izin administrasi yang diperlukan tidak tersedia.');
    }
  }
  return {
    session,
    capabilities: {
      canCreateBackup: hasPermission(role, PERMISSIONS.BACKUP_VIEW) && hasPermission(role, PERMISSIONS.BACKUP_CREATE),
      canViewBackup: hasPermission(role, PERMISSIONS.BACKUP_VIEW),
      canViewAudit: hasPermission(role, PERMISSIONS.AUDIT_READ),
      canManageUsers: hasPermission(role, PERMISSIONS.USER_LIST),
      canViewMaintenance: hasPermission(role, PERMISSIONS.SETTINGS_MANAGE),
    },
  };
}

/* ───────────────────────────── Integration health ──────────────────────────── */

export type IntegrationCategory = 'database' | 'storage' | 'worker' | 'scheduler' | 'email' | 'monitoring' | 'platform';

export type IntegrationHealthEntry = {
  id: string;
  name: string;
  description: string;
  category: IntegrationCategory;
  /** Menentukan bobot terhadap status sistem keseluruhan. */
  criticality: IntegrationCriticality;
  status: IntegrationStatus;
  statusLabel?: string;
  /** Konfigurasi lengkap bukan berarti layanan sehat — dipisah eksplisit. */
  configurationReady: boolean;
  detail: string;
  latencyMs: number | null;
  checkedAt: string | null;
  stale: boolean;
  quiet?: boolean;
  action: { label: string; href: string } | null;
};

export type SystemHealthSummary = {
  state: SectionState;
  status: IntegrationStatus;
  statusLabel: string;
  integrations: IntegrationHealthEntry[];
  counts: {
    total: number;
    operational: number;
    degraded: number;
    outage: number;
    maintenance: number;
    notConfigured: number;
    unknown: number;
  };
  checkedAt: string;
  stale: boolean;
  maintenance: { active: boolean; until: string | null };
  monitoringConfigured: boolean;
  errors: SectionError[];
};

const HEALTH_TIMEOUT_MS = 10_000;
const STORAGE_HEALTH_TIMEOUT_MS = 6_000;
const HEALTH_SUCCESS_TTL_MS = 60_000;
/** Kegagalan di-cache lebih singkat agar gangguan transien tidak menempel lama. */
const HEALTH_FAILURE_TTL_MS = 15_000;

type CachedHealth = {
  at: number;
  status: IntegrationStatus;
  detail: string;
  latencyMs: number | null;
  configurationReady?: boolean;
  statisticsReachable?: boolean;
};

let documentStorageCache: CachedHealth | null = null;
let emailHealthCache: CachedHealth | null = null;

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Health dokumen R2: satu request metadata (list 1 objek) — tidak membuat,
 * tidak mengubah, tidak menghapus objek. Hasil di-cache 60 detik.
 */
async function checkDocumentStorage(force = false): Promise<CachedHealth> {
  if (force === false && documentStorageCache) {
    const ttl =
      documentStorageCache.status === 'OPERATIONAL' || documentStorageCache.status === 'NOT_CONFIGURED'
        ? HEALTH_SUCCESS_TTL_MS
        : HEALTH_FAILURE_TTL_MS;
    if (Date.now() - documentStorageCache.at < ttl) return documentStorageCache;
  }

  const config = (() => {
    try {
      return readR2ConfigFromEnv('R2_');
    } catch {
      return null;
    }
  })();

  if (!config) {
    const value: CachedHealth = {
      at: Date.now(),
      status: 'NOT_CONFIGURED',
      detail: 'Bucket dokumen belum dikonfigurasi pada environment ini.',
      latencyMs: null,
    };
    documentStorageCache = value;
    return value;
  }

  const started = Date.now();
  try {
    // Dua sampel kecil (maksimal 1 objek per permintaan) agar cold TLS tidak
    // dilaporkan sebagai degradasi. Satu sampel gagal tidak menggagalkan
    // pemeriksaan selama sampel lain berhasil. Tidak ada operasi tulis.
    const samples: number[] = [];
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const attemptStarted = Date.now();
      try {
        await withTimeout(listObjectsFrom(config, { maxKeys: 1 }), STORAGE_HEALTH_TIMEOUT_MS);
        samples.push(Date.now() - attemptStarted);
      } catch (error) {
        lastError = error;
      }
    }
    if (samples.length === 0) throw lastError ?? new Error('storage-check-failed');

    const latencyMs = Math.min(...samples);
    const value: CachedHealth = {
      at: Date.now(),
      status: latencyMs > 3_000 ? 'DEGRADED' : 'OPERATIONAL',
      detail: latencyMs > 3_000 ? 'Bucket dokumen merespons lebih lambat dari ambang.' : 'Bucket dokumen dapat dibaca.',
      latencyMs,
    };
    documentStorageCache = value;
    return value;
  } catch (error) {
    const timedOut = error instanceof Error && error.message === 'timeout';
    // Timeout berarti status belum dapat dipastikan, bukan bukti layanan mati.
    const value: CachedHealth = {
      at: Date.now(),
      status: timedOut ? 'DEGRADED' : 'OUTAGE',
      detail: timedOut
        ? 'Pemeriksaan bucket dokumen melewati batas waktu; status belum dapat dipastikan.'
        : 'Bucket dokumen tidak dapat diakses dengan kredensial saat ini.',
      latencyMs: null,
    };
    documentStorageCache = value;
    return value;
  }
}

/**
 * Health email: hanya validasi kredensial + keterjangkauan API (GET read-only).
 * Tidak mengirim email. Telemetri pengiriman belum tersedia di aplikasi.
 */
async function checkEmailIntegration(force = false): Promise<CachedHealth> {
  if (force === false && emailHealthCache) {
    const ttl = emailHealthCache.statisticsReachable ? HEALTH_SUCCESS_TTL_MS : HEALTH_FAILURE_TTL_MS;
    if (Date.now() - emailHealthCache.at < ttl) return emailHealthCache;
  }

  const emailConfiguration = getEmailConfigurationStatus();
  if (!emailConfiguration.provider) {
    const value: CachedHealth = {
      at: Date.now(), status: 'NOT_CONFIGURED', detail: 'EMAIL_PROVIDER tidak valid.', latencyMs: null,
      configurationReady: false,
    };
    emailHealthCache = value;
    return value;
  }
  if (!emailConfiguration.configured) {
    const value: CachedHealth = {
      at: Date.now(),
      status: 'NOT_CONFIGURED',
      detail: 'Provider email belum dikonfigurasi (EMAIL_PROVIDER_API_KEY / EMAIL_FROM kosong).',
      latencyMs: null,
      configurationReady: false,
    };
    emailHealthCache = value;
    return value;
  }

  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const provider = emailConfiguration.provider;
  const started = Date.now();
  try {
    // Pemeriksaan read-only: tidak mengirim email dan tidak membuat resource.
    const response = await fetch(emailConfiguration.endpoints!.healthUrl, {
      redirect: 'error',
      method: 'GET',
      headers: provider === 'brevo' ? { 'api-key': apiKey! } : { authorization: `Bearer ${apiKey}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - started;

    if (response.status === 401) {
      const value: CachedHealth = {
        at: Date.now(),
        status: 'OUTAGE',
        detail: 'Credential provider email tidak valid.',
        latencyMs,
        configurationReady: true,
      };
      emailHealthCache = value;
      return value;
    }

    if (provider === 'resend') {
      const value: CachedHealth = {
      at: Date.now(), status: 'UNKNOWN',
      detail: 'API Resend dapat dijangkau; bukti pengiriman yang diterima aplikasi belum tersedia.',
        latencyMs,
      configurationReady: true,
      };
      emailHealthCache = value;
      return value;
    }

    if (response.status === 403) {
      const value: CachedHealth = {
        at: Date.now(), status: 'UNKNOWN',
        detail: 'Endpoint statistik menolak scope API key. Ini tidak membuktikan izin pengiriman transactional ditolak.',
        latencyMs, configurationReady: true,
      };
      emailHealthCache = value;
      return value;
    }

    if (!response.ok) {
      const value: CachedHealth = {
        at: Date.now(),
        status: response.status >= 500 ? 'OUTAGE' : 'DEGRADED',
        detail: response.status >= 500
          ? 'Provider email sedang tidak tersedia.'
          : `Provider email menolak pemeriksaan (HTTP ${response.status}).`,
        latencyMs,
        configurationReady: true,
      };
      emailHealthCache = value;
      return value;
    }

    const value: CachedHealth = {
      at: Date.now(),
      status: 'UNKNOWN',
      statisticsReachable: true,
      detail: 'API statistik Brevo dapat diakses.',
      latencyMs,
      configurationReady: true,
    };
    emailHealthCache = value;
    return value;
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    const value: CachedHealth = {
      at: Date.now(),
      status: timedOut ? 'UNKNOWN' : 'OUTAGE',
      detail: timedOut
        ? 'Pemeriksaan provider email melewati batas waktu; status belum dapat dipastikan.'
        : 'Provider email tidak dapat dihubungi pada pemeriksaan terakhir.',
      latencyMs: null,
      configurationReady: true,
    };
    emailHealthCache = value;
    return value;
  }
}

const emailFailureLabels = new Map([
  ['configuration_missing', 'konfigurasi tidak lengkap'], ['sender_invalid', 'alamat pengirim tidak valid'],
  ['provider_rejected', 'ditolak provider'], ['provider_rate_limited', 'limit provider tercapai'],
  ['provider_unavailable', 'provider tidak tersedia'], ['transport_error', 'provider tidak dapat dihubungi'],
]);

async function loadEmailDeliveryEvidence() {
  const db = getDb();
  const isBrevo = sql`${auditLogs.meta}->>'provider' = 'brevo'`;
  const authActions = ['user.password-reset-requested', 'user.verification-requested'];
  const [[accepted], [failed]] = await Promise.all([
    db.select({ createdAt: auditLogs.createdAt,
      messageId: sql<string | null>`${auditLogs.meta}->>'providerMessageId'`,
    }).from(auditLogs).where(and(isBrevo,
      inArray(auditLogs.action, [...authActions, 'email.provider-accepted', 'recovery.notification-email-accepted']),
      sql`${auditLogs.meta}->>'emailSent' = 'true'`,
    )).orderBy(desc(auditLogs.createdAt)).limit(1),
    db.select({ createdAt: auditLogs.createdAt,
      code: sql<string | null>`${auditLogs.meta}->>'failureCode'`,
      httpStatus: sql<string | null>`coalesce(${auditLogs.meta}->>'providerHttpStatus', ${auditLogs.meta}->>'httpStatus')`,
    }).from(auditLogs).where(and(isBrevo,
      inArray(auditLogs.action, [...authActions, 'email.provider-rejected', 'recovery.notification-email-failed']),
      sql`${auditLogs.meta}->>'emailSent' = 'false'`,
      sql`coalesce(${auditLogs.meta}->>'failureCode', '') <> 'sandbox_recipient_blocked'`,
    )).orderBy(desc(auditLogs.createdAt)).limit(1),
  ]);
  const delivery = accepted?.messageId ? await checkBrevoDelivery(accepted.messageId) : null;
  return {
    acceptedAt: accepted?.createdAt.toISOString() ?? null,
    delivery,
    failure: failed ? {
      at: failed.createdAt.toISOString(),
      label: (failed.code && emailFailureLabels.get(failed.code)) || 'pengiriman gagal',
      httpStatus: failed.httpStatus && /^[45]\d{2}$/.test(failed.httpStatus) ? failed.httpStatus : null,
    } : null,
  };
}

type IntegrationInput = {
  database: BackupOverview['database'];
  backup: BackupOverview | null;
  documentStorage: CachedHealth;
  email: CachedHealth;
  lastEmailAcceptedAt: string | null;
  emailFailure: { at: string; label: string; httpStatus: string | null } | null;
  delivery: BrevoEvidence | null;
  sentry: SentryHealthSnapshot | null;
  auditAvailable: boolean;
  maintenanceActive: boolean;
  maintenanceUntil: string | null;
  now: Date;
};

function buildIntegrations(input: IntegrationInput): IntegrationHealthEntry[] {
  const { backup, now } = input;
  const entries: IntegrationHealthEntry[] = [];

  // 1. Neon PostgreSQL — bukti: koneksi read-only terukur.
  entries.push({
    id: 'neon-postgres',
    name: 'Neon PostgreSQL',
    description: 'Database utama: konektivitas dan latensi kueri.',
    category: 'database',
    criticality: 'critical',
    status:
      input.database.status === 'CONNECTED'
        ? 'OPERATIONAL'
        : input.database.status === 'DEGRADED'
          ? 'DEGRADED'
          : 'OUTAGE',
    configurationReady: Boolean(process.env.DATABASE_URL),
    detail: input.database.detail,
    latencyMs: input.database.latencyMs,
    checkedAt: now.toISOString(),
    stale: false,
    action: { label: 'Lihat pemeliharaan', href: ALERT_ACTION_TARGETS.maintenance },
  });

  // 2. Cloudflare R2 — bucket dokumen.
  entries.push({
    id: 'r2-documents',
    name: 'Cloudflare R2 · Dokumen',
    description: 'Penyimpanan dokumen pasien (bucket privat).',
    category: 'storage',
    criticality: 'critical',
    status: input.documentStorage.status,
    configurationReady: input.documentStorage.status !== 'NOT_CONFIGURED',
    detail: input.documentStorage.detail,
    latencyMs: input.documentStorage.latencyMs,
    checkedAt: new Date(input.documentStorage.at).toISOString(),
    stale: resolveFreshness(new Date(input.documentStorage.at), FRESHNESS_THRESHOLDS_MS.systemHealth, now) === 'stale',
    action: { label: 'Lihat pengaturan', href: ALERT_ACTION_TARGETS.settings },
  });

  // 3. Cloudflare R2 — bucket backup.
  if (backup) {
    const storageCheckedAt = backup.storage.checkedAt;
    const storage = resolveBackupStorageStatus({
      configured: backup.config.backupStorageConfigured,
      probe: backup.storage.status,
      latencyMs: backup.storage.latencyMs,
    });
    const archiveHealth = backup.latestCompleted?.verificationStatus === 'VERIFIED'
      ? 'Arsip terakhir terverifikasi.'
      : backup.latestCompleted?.verificationStatus === 'FAILED'
        ? 'Verifikasi integritas arsip terakhir gagal.'
        : backup.latestCompleted
          ? 'Verifikasi integritas arsip terakhir belum selesai.'
          : 'Kesehatan integritas arsip belum diketahui.';
    entries.push({
      id: 'r2-backups',
      name: 'Cloudflare R2 · Backup',
      description: 'Penyimpanan arsip backup terenkripsi (bucket terpisah).',
      category: 'storage',
      criticality: 'critical',
      status: storage.status,
      statusLabel: storage.label,
      configurationReady: backup.config.backupStorageConfigured,
      detail: `${backup.storage.detail} ${archiveHealth}`,
      latencyMs: backup.storage.latencyMs,
      checkedAt: storageCheckedAt,
      stale: resolveFreshness(storageCheckedAt, FRESHNESS_THRESHOLDS_MS.systemHealth, now) === 'stale',
      action: { label: 'Kelola backup', href: ALERT_ACTION_TARGETS.backupOverview },
    });
  } else {
    entries.push({
      id: 'r2-backups',
      name: 'Cloudflare R2 · Backup',
      description: 'Penyimpanan arsip backup terenkripsi (bucket terpisah).',
      category: 'storage',
      criticality: 'critical',
      status: 'UNKNOWN',
      configurationReady: false,
      detail: 'Status penyimpanan backup tidak dapat diverifikasi pada permintaan ini.',
      latencyMs: null,
      checkedAt: null,
      stale: false,
      action: { label: 'Kelola backup', href: ALERT_ACTION_TARGETS.backupOverview },
    });
  }

  // 4. Worker backup — heartbeat aktivitas dipisah dari scheduler yang dapat idle.
  const workerHealth = backup
    ? resolveBackupWorkerHealth({
        now,
        activeJobs: backup.counts.active,
        workerConfigured: backup.config.workerConfigured,
        workerHeartbeatAt: backup.worker.lastHeartbeatAt,
        schedulerHeartbeatAt: backup.scheduler.lastHeartbeatAt,
        latestSuccessfulAt: backup.lastSuccessful?.completedAt ?? null,
        latestFailureAt: backup.latestFailureAt,
      })
    : null;
  entries.push({
    id: 'backup-worker',
    name: 'Worker Backup',
    description: 'Eksekutor job backup di luar siklus request web.',
    category: 'worker',
    criticality: 'important',
    status: workerHealth?.status ?? 'UNKNOWN',
    statusLabel: workerHealth?.statusLabel,
    configurationReady: workerHealth?.configurationReady ?? false,
    detail: workerHealth?.detail ?? 'Status worker tidak dapat diverifikasi pada permintaan ini.',
    latencyMs: null,
    checkedAt: workerHealth?.checkedAt ?? null,
    stale: workerHealth?.stale ?? false,
    action: { label: 'Lihat jadwal', href: ALERT_ACTION_TARGETS.backupSchedule },
  });

  // 5. Scheduler — bukti: heartbeat + jadwal berikutnya.
  entries.push({
    id: 'backup-scheduler',
    name: 'Scheduler Backup',
    description: 'Penjadwal backup otomatis dan deteksi jadwal terlewat.',
    category: 'scheduler',
    criticality: 'important',
    status: !backup
      ? 'UNKNOWN'
      : backup.scheduler.healthy
        ? 'OPERATIONAL'
        : backup.scheduler.lastHeartbeatAt
          ? 'OUTAGE'
          : 'UNKNOWN',
    configurationReady: Boolean(backup?.nextScheduled) || Boolean(backup?.scheduler.lastHeartbeatAt),
    detail: !backup
      ? 'Status scheduler tidak dapat diverifikasi pada permintaan ini.'
      : backup.scheduler.healthy
        ? 'Heartbeat scheduler diterima dalam batas waktu.'
        : 'Tidak ada heartbeat scheduler dalam batas waktu.',
    latencyMs: null,
    checkedAt: backup?.scheduler.lastHeartbeatAt ?? null,
    stale: backup?.scheduler.lastHeartbeatAt
      ? resolveFreshness(
          backup.scheduler.lastHeartbeatAt,
          ALERT_THRESHOLDS.schedulerHeartbeatStaleMinutes * 60_000,
          now,
        ) === 'stale'
      : false,
    action: { label: 'Atur jadwal', href: ALERT_ACTION_TARGETS.backupSchedule },
  });

  // 6. Email transaksional — config, endpoint probe, dan audited send acceptance terpisah.
  const emailStatus = resolveEmailIntegrationStatus({
    configured: Boolean(input.email.configurationReady),
    endpointStatus: input.email.statisticsReachable ? 'OPERATIONAL' : input.email.status,
    acceptedAt: input.lastEmailAcceptedAt,
    failedAt: input.emailFailure?.at,
    delivery: input.delivery,
    now,
  });
  const delivery = input.delivery;
  const acceptance = input.lastEmailAcceptedAt
    ? `Permintaan diterima provider pada ${formatDateTime(input.lastEmailAcceptedAt)}.`
    : input.auditAvailable ? 'Belum ada penerimaan tercatat.' : 'Audit pengiriman tidak tersedia.';
  const failure = input.emailFailure;
  const failureDetail = failure
    ? ` Kegagalan terakhir pada ${formatDateTime(failure.at)} (${failure.label}${failure.httpStatus ? `, HTTP ${failure.httpStatus}` : ''}).`
    : '';
  const outcome = { delivered: 'Diterima server tujuan', deferred: 'Ditunda', blocked: 'Diblokir',
    bounced: 'Dikembalikan', rejected: 'Ditolak', unknown: 'Belum terverifikasi' };
  const deliveryDetail = delivery?.eventAt
    ? `${outcome[delivery.outcome]} pada ${formatDateTime(delivery.eventAt)}.${emailStatus.deliveryFresh ? '' : ' Bukti lebih dari 24 jam. Belum ada bukti pengiriman terbaru.'}`
    : delivery?.httpStatus === 403 ? 'Izin baca event Brevo ditolak.'
    : delivery && delivery.httpStatus !== 200 ? 'Pemeriksaan event Brevo tidak berhasil.'
    : 'Hasil pengiriman belum terverifikasi.';
  entries.push({
    id: 'transactional-email',
    name: 'Email Transaksional',
    description: 'Notifikasi email akun dan verifikasi.',
    category: 'email',
    criticality: 'optional',
    status: emailStatus.status,
    quiet: Boolean(emailStatus.status === 'UNKNOWN' && input.email.statisticsReachable
      && delivery?.eventAt && !emailStatus.deliveryFresh),
    configurationReady: Boolean(input.email.configurationReady),
    detail: `${input.email.detail} ${acceptance}${failureDetail} ${deliveryDetail}`,
    latencyMs: input.email.latencyMs,
    checkedAt: new Date(Math.min(input.email.at, delivery?.checkedAt ?? input.email.at)).toISOString(),
    stale: resolveFreshness(new Date(input.email.at), FRESHNESS_THRESHOLDS_MS.systemHealth, now) === 'stale',
    action: { label: 'Lihat pengaturan', href: ALERT_ACTION_TARGETS.settings },
  });

  const sentry = input.sentry;
  entries.push({
    id: 'error-monitoring',
    name: 'Monitoring Error',
    description: 'Pelaporan error server dan browser.',
    category: 'monitoring',
    criticality: 'optional',
    status: sentry?.status ?? 'UNKNOWN',
    configurationReady: sentry?.configurationReady ?? false,
    detail: sentry?.latestEventAt && (sentry.stale || sentry.status === 'OPERATIONAL')
      ? `Proyek Sentry terverifikasi. Event terakhir yang teramati pada ${formatDateTime(sentry.latestEventAt)} (${sentry.stale ? 'lebih dari 24 jam' : 'dalam 24 jam terakhir'}).`
      : sentry?.detail ?? 'Pemeriksaan penerimaan event Sentry tidak tersedia.',
    latencyMs: sentry?.latencyMs ?? null,
    checkedAt: sentry ? new Date(sentry.at).toISOString() : null,
    stale: sentry?.stale ?? false,
    quiet: sentry?.projectVerification === 'PROJECT_VERIFIED' && (sentry.stale || sentry.matchedEventCount === 0),
    action: null,
  });

  // 8. Runtime aplikasi — bukti: halaman ini dirender oleh proses yang sama.
  entries.push({
    id: 'app-runtime',
    name: 'Aplikasi Hafta',
    description: 'Runtime yang melayani permintaan dashboard.',
    category: 'platform',
    criticality: 'important',
    status: input.maintenanceActive ? 'MAINTENANCE' : 'OPERATIONAL',
    configurationReady: true,
    detail: input.maintenanceActive
      ? `Akses publik dibatasi sampai ${input.maintenanceUntil ?? 'waktu yang ditentukan'}.`
      : 'Runtime melayani permintaan dashboard saat pemeriksaan.',
    latencyMs: null,
    checkedAt: now.toISOString(),
    stale: false,
    action: { label: 'Lihat pemeliharaan', href: ALERT_ACTION_TARGETS.maintenance },
  });

  return entries;
}

/* ─────────────────────────────── User distribution ─────────────────────────── */

export type UserRoleBucket = {
  role: string;
  label: string;
  count: number;
  percentage: number;
  suspended: number;
};

export type UserDistribution = {
  state: SectionState;
  total: number;
  active: number;
  suspended: number;
  unverified: number;
  roleCount: number;
  roles: UserRoleBucket[];
  /** Sistem v1: satu `accountType` per akun, jadi bucket role eksklusif. */
  multiRoleSupported: false;
  checkedAt: string;
  stale: boolean;
  error: SectionError | null;
};

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  THERAPIST: 'Fisioterapis',
  STAFF: 'Staf',
  USER: 'Pasien',
  TANPA_ROLE: 'Tanpa role',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

async function loadUserDistribution(now: Date): Promise<UserDistribution> {
  const db = getDb();
  const roleExpression = sql<string>`coalesce(${profiles.accountType}::text, 'TANPA_ROLE')`;

  const rows = await db
    .select({
      role: roleExpression,
      total: sql<number>`count(*)::int`,
      suspended: sql<number>`(count(*) filter (where ${users.suspendedAt} is not null))::int`,
      unverified: sql<number>`(count(*) filter (where ${users.emailVerified} = false and ${users.suspendedAt} is null))::int`,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .groupBy(roleExpression)
    .orderBy(desc(sql`count(*)`));

  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const suspended = rows.reduce((sum, row) => sum + row.suspended, 0);
  const unverified = rows.reduce((sum, row) => sum + row.unverified, 0);

  const roles: UserRoleBucket[] = rows.map((row) => ({
    role: row.role,
    label: roleLabel(row.role),
    count: row.total,
    suspended: row.suspended,
    percentage: total > 0 ? Math.round((row.total / total) * 1000) / 10 : 0,
  }));

  return {
    state: total === 0 ? 'empty' : 'ok',
    total,
    active: total - suspended,
    suspended,
    unverified,
    roleCount: roles.filter((role) => role.role !== 'TANPA_ROLE').length,
    roles,
    multiRoleSupported: false,
    checkedAt: now.toISOString(),
    stale: false,
    error: null,
  };
}

/* ─────────────────────────────── Activity trend ────────────────────────────── */

export type ActivityTrendSeriesKey = 'login' | 'security' | 'admin';

export type ActivityTrendBucket = {
  date: string;
  label: string;
  login: number;
  security: number;
  admin: number;
  other: number;
};

export type SystemActivityTrend = {
  state: SectionState;
  windowDays: number;
  timezone: string;
  buckets: ActivityTrendBucket[];
  totals: {
    login: number;
    security: number;
    admin: number;
    other: number;
    events: number;
  };
  series: { key: ActivityTrendSeriesKey; label: string }[];
  telemetryComplete: boolean;
  supportsFailedLogin: false;
  supportsDeliveryTelemetry: false;
  checkedAt: string;
  stale: boolean;
  error: SectionError | null;
};

const TREND_WINDOW_DAYS = 30;

function jakartaStartOfDay(daysAgo: number, now: Date): Date {
  const key = jakartaDayKey(new Date(now.getTime() - daysAgo * 86_400_000));
  return new Date(`${key}T00:00:00+07:00`);
}

async function loadActivityTrend(now: Date): Promise<SystemActivityTrend> {
  const db = getDb();
  const windowDays = TREND_WINDOW_DAYS;
  const from = jakartaStartOfDay(windowDays - 1, now);

  const dayExpression = sql<string>`to_char((${auditLogs.createdAt} at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;

  // Satu agregasi: jumlah per (hari, action). Klasifikasi bucket dilakukan di
  // aplikasi memakai `classifyAuditActivity()` agar taksonomi tren tidak
  // diduplikasi di SQL dan bucket tetap eksklusif (tanpa double counting).
  const rows = await db
    .select({
      day: dayExpression,
      action: auditLogs.action,
      count: sql<number>`count(*)::int`,
    })
    .from(auditLogs)
    .where(gte(auditLogs.createdAt, from))
    .groupBy(dayExpression, auditLogs.action);

  const byDay = new Map<string, ActivityTrendBucket>();
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const key = jakartaDayKey(new Date(now.getTime() - offset * 86_400_000));
    byDay.set(key, { date: key, label: shortDayLabel(key), login: 0, security: 0, admin: 0, other: 0 });
  }

  for (const row of rows) {
    const bucket = byDay.get(row.day);
    if (!bucket) continue;
    const classification = classifyAuditActivity(row.action);
    if (classification === 'login') bucket.login += row.count;
    else if (classification === 'security') bucket.security += row.count;
    else if (classification === 'admin') bucket.admin += row.count;
    else bucket.other += row.count;
  }

  const buckets = [...byDay.values()];
  const totals = buckets.reduce(
    (accumulator, bucket) => ({
      login: accumulator.login + bucket.login,
      security: accumulator.security + bucket.security,
      admin: accumulator.admin + bucket.admin,
      other: accumulator.other + bucket.other,
      events: accumulator.events + bucket.login + bucket.security + bucket.admin + bucket.other,
    }),
    { login: 0, security: 0, admin: 0, other: 0, events: 0 },
  );

  return {
    state: totals.events === 0 ? 'empty' : 'ok',
    windowDays,
    timezone: OBSERVABILITY_TIMEZONE,
    buckets,
    totals,
    series: [
      { key: 'login', label: 'Login berhasil' },
      { key: 'admin', label: 'Aksi administrasi' },
      { key: 'security', label: 'Event keamanan' },
    ],
    telemetryComplete: true,
    supportsFailedLogin: false,
    supportsDeliveryTelemetry: false,
    checkedAt: now.toISOString(),
    stale: false,
    error: null,
  };
}

/* ───────────────────────────── Recent system activity ──────────────────────── */

export type SystemActivityItem = {
  id: string;
  action: string;
  title: string;
  phrase: string;
  category: AuditEventCategory;
  actorName: string | null;
  count: number;
  lastAt: string;
  securitySensitive: boolean;
  severity: 'info' | 'warning' | 'critical';
  detailHref: string;
};

export type RecentSystemActivity = {
  state: SectionState;
  items: SystemActivityItem[];
  windowConsidered: number;
  groupedLoginEvents: number;
  checkedAt: string;
  stale: boolean;
  error: SectionError | null;
};

const RECENT_ACTIVITY_FETCH = 40;
const RECENT_ACTIVITY_DISPLAY = 5;
const LOGIN_GROUP_WINDOW_MS = 6 * 60 * 60_000;

async function loadRecentSystemActivity(now: Date): Promise<RecentSystemActivity> {
  const db = getDb();
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      createdAt: auditLogs.createdAt,
      actorName: users.name,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(sql`${auditLogs.action} <> 'user.logout'`)
    .orderBy(desc(auditLogs.createdAt))
    .limit(RECENT_ACTIVITY_FETCH);

  const items: SystemActivityItem[] = [];
  const loginGroups = new Map<string, SystemActivityItem>();
  let groupedLoginEvents = 0;

  for (const row of rows) {
    const presentation = getAuditEventPresentation(row.action);
    const actorName = row.actorName ?? 'Sistem';

    if (row.action === 'user.login' && !presentation.securitySensitive) {
      const existing = loginGroups.get(actorName);
      const at = row.createdAt.getTime();
      if (
        existing &&
        Math.abs(existing.lastAt ? new Date(existing.lastAt).getTime() - at : 0) <= LOGIN_GROUP_WINDOW_MS
      ) {
        existing.count += 1;
        groupedLoginEvents += 1;
        continue;
      }
      const item: SystemActivityItem = {
        id: row.id,
        action: row.action,
        title: presentation.description,
        phrase: presentation.phrase,
        category: presentation.category,
        actorName: row.actorName,
        count: 1,
        lastAt: row.createdAt.toISOString(),
        securitySensitive: presentation.securitySensitive,
        severity: 'info',
        detailHref: ALERT_ACTION_TARGETS.auditLogs,
      };
      loginGroups.set(actorName, item);
      items.push(item);
      continue;
    }

    items.push({
      id: row.id,
      action: row.action,
      title: presentation.description,
      phrase: presentation.phrase,
      category: presentation.category,
      actorName: row.actorName,
      count: 1,
      lastAt: row.createdAt.toISOString(),
      securitySensitive: presentation.securitySensitive,
      severity: presentation.securitySensitive
        ? row.action === 'restore.failed' || row.action === 'backup.verification.failed'
          ? 'critical'
          : 'warning'
        : 'info',
      detailHref: ALERT_ACTION_TARGETS.auditLogs,
    });
  }

  const visible = items
    .slice()
    .sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime())
    .slice(0, RECENT_ACTIVITY_DISPLAY);

  return {
    state: visible.length === 0 ? 'empty' : 'ok',
    items: visible,
    windowConsidered: rows.length,
    groupedLoginEvents,
    checkedAt: now.toISOString(),
    stale: false,
    error: null,
  };
}

/* ──────────────────────────── Security signal summary ──────────────────────── */

export type SecuritySignalSummary = {
  state: SectionState;
  openSignals: number;
  highestSeverity: AlertSeverity | null;
  signals: SystemAlert[];
  incidentSourceConfigured: boolean;
  failedLoginTelemetry: boolean;
  windowDays: number;
  limitations: string[];
  checkedAt: string;
  stale: boolean;
  error: SectionError | null;
};

async function loadSecuritySignals(now: Date): Promise<SecuritySignalSummary> {
  const db = getDb();
  const windowDays = ALERT_THRESHOLDS.privilegedRoleChangeWindowDays;
  const since = new Date(now.getTime() - windowDays * 86_400_000);

  const rows = await db
    .select({
      action: auditLogs.action,
      createdAt: auditLogs.createdAt,
      actorName: users.name,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(
      and(
        gte(auditLogs.createdAt, since),
        inArray(auditLogs.action, ['role.assign', 'user.suspend', 'user.session.revoke', 'user.session.revoke_others']),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(100);

  const signals: SystemAlert[] = [];

  const roleChanges = rows.filter((row) => row.action === 'role.assign');
  if (roleChanges.length > 0) {
    const latest = roleChanges[0];
    signals.push({
      id: 'security.privileged-role-change',
      domain: 'security',
      severity: 'P2',
      title: 'Perubahan role pengguna tercatat',
      description: `${roleChanges.length} perubahan role terjadi dalam ${windowDays} hari terakhir.`,
      impact: 'Perubahan role harus dapat ditelusuri ke permintaan administratif yang sah.',
      service: 'Manajemen pengguna',
      detectedAt: latest.createdAt.toISOString(),
      state: 'OPEN',
      action: { label: 'Tinjau pengguna', href: ALERT_ACTION_TARGETS.users },
      evidence: `Audit ${roleChanges.length} aksi role.assign oleh ${latest.actorName ?? 'aktor tidak dikenal'}.`,
    });
  }

  const suspensionWindow = rows.filter(
    (row) =>
      row.action === 'user.suspend' &&
      now.getTime() - row.createdAt.getTime() <= ALERT_THRESHOLDS.accountSuspensionBurstWindowHours * 3_600_000,
  );
  if (suspensionWindow.length >= ALERT_THRESHOLDS.accountSuspensionBurstCount) {
    signals.push({
      id: 'security.account-suspension-burst',
      domain: 'security',
      severity: 'P2',
      title: 'Penonaktifan akun meningkat',
      description: `${suspensionWindow.length} akun dinonaktifkan dalam ${ALERT_THRESHOLDS.accountSuspensionBurstWindowHours} jam.`,
      impact: 'Bisa menandakan respons insiden atau kesalahan operasional yang perlu dikonfirmasi.',
      service: 'Manajemen pengguna',
      detectedAt: suspensionWindow[0].createdAt.toISOString(),
      state: 'OPEN',
      action: { label: 'Tinjau pengguna', href: ALERT_ACTION_TARGETS.users },
      evidence: `Audit ${suspensionWindow.length} aksi user.suspend dalam jendela waktu kebijakan.`,
    });
  }

  const revocations = rows.filter((row) => row.action.startsWith('user.session.revoke'));
  if (revocations.length > 0) {
    const latest = revocations[0];
    signals.push({
      id: 'security.session-revocation',
      domain: 'security',
      severity: 'P3',
      title: 'Pencabutan sesi tercatat',
      description: `${revocations.length} pencabutan sesi pengguna dalam ${windowDays} hari terakhir.`,
      impact: 'Pastikan pencabutan sesi memang dilakukan untuk mitigasi yang terdokumentasi.',
      service: 'Sesi & perangkat',
      detectedAt: latest.createdAt.toISOString(),
      state: 'OPEN',
      action: { label: 'Lihat log audit', href: ALERT_ACTION_TARGETS.auditLogs },
      evidence: `Audit ${revocations.length} aksi user.session.revoke.`,
    });
  }

  const sorted = sortAlerts(signals);

  return {
    state: 'ok',
    openSignals: sorted.length,
    highestSeverity: highestSeverity(sorted),
    signals: sorted,
    // Aplikasi belum memiliki pencatatan insiden keamanan terverifikasi.
    incidentSourceConfigured: false,
    failedLoginTelemetry: false,
    windowDays,
    limitations: [
      'Login gagal belum dicatat, sehingga tidak dapat dihitung sebagai indikator keamanan.',
      'Belum ada tabel insiden keamanan; angka di atas adalah sinyal dari log audit, bukan insiden terverifikasi.',
    ],
    checkedAt: now.toISOString(),
    stale: false,
    error: null,
  };
}

/* ─────────────────────────── Backup & recovery summary ─────────────────────── */

export type BackupRecoverySummary = {
  state: SectionState;
  lastSuccessful: {
    reference: string;
    completedAt: string | null;
    recoveryPointAt: string | null;
    fileSizeBytes: number | null;
    verificationStatus: string;
  } | null;
  latestFailureAt: string | null;
  failureAfterLastSuccessful: boolean;
  nextScheduled: { name: string; type: string; nextRunAt: string; health: string } | null;
  automaticBackup: { enabled: boolean; enabledSchedules: number; totalSchedules: number };
  integrity: {
    status: 'VERIFIED' | 'PENDING' | 'FAILED' | 'UNKNOWN';
    reference: string | null;
    verifiedAt: string | null;
  };
  testRestore: { lastCompletedAt: string | null; lastStatus: 'COMPLETED' | 'FAILED' | null; reference: string | null };
  readiness: { status: string; reasons: string[] };
  rpo: {
    targetHours: number;
    recoveryPointAgeHours: number | null;
    satisfied: boolean | null;
    schedulePolicyNote: string | null;
  };
  rto: { targetHours: number; lastDrillAvailable: boolean };
  worker: { configured: boolean; healthy: boolean; lastHeartbeatAt: string | null };
  scheduler: { healthy: boolean; lastHeartbeatAt: string | null };
  configuration: {
    backupStorageConfigured: boolean;
    encryptionConfigured: boolean;
    workerConfigured: boolean;
    directDatabaseConfigured: boolean;
    /** Identifier kunci aktif — bukan material kunci/secret. */
    currentEncryptionKeyId: string | null;
  };
  counts: { failed: number; active: number; pendingVerification: number };
  checkedAt: string;
  stale: boolean;
  error: SectionError | null;
};

function mapBackupSummary(
  overview: BackupOverview,
  enabledSchedules: number,
  totalSchedules: number,
  now: Date,
): BackupRecoverySummary {
  const lastSuccessful = overview.lastSuccessful;
  const readinessStatus = overview.readiness.status;
  const rpoSatisfied =
    overview.metrics.lastRecoveryPointAgeHours === null
      ? null
      : overview.metrics.lastRecoveryPointAgeHours <= overview.rpoHours;

  const integrityStatus: BackupRecoverySummary['integrity']['status'] = overview.latestCompleted
    ? overview.latestCompleted.verificationStatus === 'FAILED'
      ? 'FAILED'
      : overview.latestCompleted.verificationStatus === 'VERIFIED'
        ? 'VERIFIED'
        : 'PENDING'
    : overview.latestVerified
      ? 'VERIFIED'
      : 'UNKNOWN';

  return {
    state: lastSuccessful ? 'ok' : 'empty',
    lastSuccessful: lastSuccessful
      ? {
          reference: lastSuccessful.reference,
          completedAt: lastSuccessful.completedAt,
          recoveryPointAt: lastSuccessful.recoveryPointAt,
          fileSizeBytes: lastSuccessful.fileSizeBytes,
          verificationStatus: lastSuccessful.verificationStatus,
        }
      : null,
    latestFailureAt: overview.latestFailureAt,
    failureAfterLastSuccessful: isBackupFailureUnrecovered(
      overview.latestFailureAt,
      lastSuccessful?.completedAt ?? null,
    ),
    nextScheduled: overview.nextScheduled
      ? {
          name: overview.nextScheduled.name,
          type: overview.nextScheduled.type,
          nextRunAt: overview.nextScheduled.nextRunAt,
          health: overview.nextScheduled.health,
        }
      : null,
    automaticBackup: {
      enabled: enabledSchedules > 0,
      enabledSchedules,
      totalSchedules,
    },
    integrity: {
      status: integrityStatus,
      reference: overview.latestVerified?.reference ?? overview.latestCompleted?.reference ?? null,
      verifiedAt: overview.latestVerified?.verifiedAt ?? null,
    },
    testRestore: {
      lastCompletedAt: overview.testRestore.lastCompletedAt,
      lastStatus: overview.testRestore.lastStatus,
      reference: overview.testRestore.lastReference,
    },
    readiness: { status: readinessStatus, reasons: overview.readiness.reasons },
    rpo: {
      targetHours: overview.rpoHours,
      recoveryPointAgeHours: overview.metrics.lastRecoveryPointAgeHours,
      satisfied: rpoSatisfied,
      schedulePolicyNote: getFullSystemRpoPolicyNote({
        rpoHours: overview.rpoHours,
        enabledSchedules: overview.enabledSchedules,
      }),
    },
    rto: { targetHours: overview.rtoHours, lastDrillAvailable: Boolean(overview.testRestore.lastCompletedAt) },
    worker: {
      configured: Boolean(overview.config.workerConfigured),
      healthy: overview.worker.healthy,
      lastHeartbeatAt: overview.worker.lastHeartbeatAt,
    },
    scheduler: { healthy: overview.scheduler.healthy, lastHeartbeatAt: overview.scheduler.lastHeartbeatAt },
    configuration: {
      backupStorageConfigured: overview.config.backupStorageConfigured,
      encryptionConfigured: overview.config.encryptionConfigured,
      workerConfigured: Boolean(overview.config.workerConfigured),
      directDatabaseConfigured: overview.config.directDatabaseConfigured,
      currentEncryptionKeyId: overview.config.currentEncryptionKeyId,
    },
    counts: {
      failed: overview.counts.failed,
      active: overview.counts.active,
      pendingVerification: overview.counts.pendingVerification,
    },
    checkedAt: now.toISOString(),
    stale: false,
    error: null,
  };
}

/* ─────────────────────────────── Clinical summary ──────────────────────────── */

export type ClinicalOperationsSummary = {
  state: SectionState;
  activePatients: number | null;
  draftRecords: number | null;
  todaySessions: number | null;
  submittedIntakes: number | null;
  checkedAt: string;
  stale: boolean;
  scope: 'aggregate';
  error: SectionError | null;
};

async function loadClinicalSummary(now: Date): Promise<ClinicalOperationsSummary> {
  const db = getDb();
  const todayKey = jakartaDayKey(now);

  const [stats, todayRows] = await Promise.all([
    getDashboardStats({ redirectToLogin: false }),
    db
      .select({ value: sql<number>`count(*)::int` })
      .from(appointments)
      .where(
        and(
          sql`to_char(${appointments.scheduledDate}, 'YYYY-MM-DD') = ${todayKey}`,
          sql`${appointments.status} in ('SCHEDULED','CONFIRMED','COMPLETED')`,
        ),
      ),
  ]);

  return {
    state: 'ok',
    activePatients: stats.kpis.activePatients,
    draftRecords: stats.kpis.draftRecords,
    todaySessions: todayRows[0]?.value ?? 0,
    submittedIntakes: stats.kpis.submittedIntakes,
    checkedAt: now.toISOString(),
    stale: false,
    scope: 'aggregate',
    error: null,
  };
}

/* ────────────────────────────── Attention queue ────────────────────────────── */

export type AttentionQueue = {
  state: SectionState;
  alerts: SystemAlert[];
  counts: Record<AlertSeverity, number>;
  highestSeverity: AlertSeverity | null;
  coverage: AlertCoverage;
  monitoringConfigured: boolean;
  /** Acknowledgment belum dipersistensi pada v1. */
  acknowledgmentSupported: false;
  checkedAt: string;
  stale: boolean;
  errors: SectionError[];
};

export function buildAttentionAlerts(input: {
  backup: BackupRecoverySummary | null;
  system: SystemHealthSummary | null;
  security: SecuritySignalSummary | null;
  maintenance: { active: boolean; until: string | null };
  now: Date;
}): SystemAlert[] {
  const alerts: SystemAlert[] = [];
  const now = input.now;
  const staleMs = ALERT_THRESHOLDS.workerHeartbeatStaleMinutes * 60_000;

  if (input.backup) {
    const backup = input.backup;

    if (backup.rpo.schedulePolicyNote) {
      alerts.push({
        id: 'backup.rpo-policy',
        domain: 'recovery',
        severity: 'P3',
        title: 'Tinjau interval backup Full System',
        description: backup.rpo.schedulePolicyNote,
        impact: 'Recovery point dapat melewati target RPO sebelum jadwal berikutnya.',
        service: 'Backup & Recovery',
        detectedAt: backup.checkedAt,
        state: 'OPEN',
        action: { label: 'Lihat jadwal', href: ALERT_ACTION_TARGETS.backupSchedule },
        evidence: 'Interval jadwal aktif dibandingkan dengan target RPO.',
      });
    }

    if (!backup.configuration.backupStorageConfigured || !backup.configuration.encryptionConfigured) {
      alerts.push({
        id: 'config.backup-incomplete',
        domain: 'configuration',
        severity: 'P1',
        title: 'Konfigurasi backup belum lengkap',
        description: !backup.configuration.backupStorageConfigured
          ? 'Bucket backup belum dikonfigurasi sehingga arsip tidak dapat disimpan.'
          : 'Kunci enkripsi backup belum dikonfigurasi sehingga arsip tidak dapat dibuat.',
        impact: 'Tidak ada recovery point baru yang dapat diandalkan sampai konfigurasi dilengkapi.',
        service: 'Backup & Recovery',
        detectedAt: null,
        state: 'OPEN',
        action: { label: 'Buka Backup & Recovery', href: ALERT_ACTION_TARGETS.backupOverview },
        evidence: 'Pemeriksaan konfigurasi backup pada environment aktif.',
      });
    }

    if (!backup.lastSuccessful) {
      alerts.push({
        id: 'backup.none-completed',
        domain: 'backup',
        severity: backup.configuration.backupStorageConfigured ? 'P1' : 'P2',
        title: 'Belum ada backup yang selesai',
        description: 'Belum ada job backup berstatus COMPLETED pada sistem.',
        impact: 'Belum ada recovery point yang terbukti dapat dipulihkan.',
        service: 'Backup & Recovery',
        detectedAt: null,
        state: 'OPEN',
        action: { label: 'Buat backup pertama', href: ALERT_ACTION_TARGETS.backupOverview },
        evidence: 'Tidak ditemukan job backup COMPLETED (bukan dihapus) pada tabel backup_jobs.',
      });
    }

    if (backup.rpo.recoveryPointAgeHours !== null && backup.rpo.satisfied === false) {
      alerts.push({
        id: 'backup.rpo-exceeded',
        domain: 'recovery',
        severity: backup.rpo.recoveryPointAgeHours > backup.rpo.targetHours * 2 ? 'P0' : 'P1',
        title: 'Recovery point melewati target RPO',
        description: `Recovery point terverifikasi berumur ${Math.round(backup.rpo.recoveryPointAgeHours)} jam, melewati target ${backup.rpo.targetHours} jam.`,
        impact: 'Kehilangan data maksimum yang dapat ditoleransi sudah terlampaui.',
        service: 'Backup & Recovery',
        detectedAt: backup.lastSuccessful?.completedAt ?? null,
        state: 'OPEN',
        action: { label: 'Lihat riwayat backup', href: ALERT_ACTION_TARGETS.backupHistory },
        evidence: `backup_jobs.recovery_point_at terakhir terverifikasi; target RPO ${backup.rpo.targetHours} jam.`,
      });
    }

    if (backup.integrity.status === 'FAILED') {
      alerts.push({
        id: 'backup.integrity-failed',
        domain: 'backup',
        severity: 'P1',
        title: 'Verifikasi integritas backup gagal',
        description: 'Job backup terakhir tidak lolos verifikasi checksum/integritas.',
        impact: 'Arsip terbaru tidak boleh diandalkan sebagai recovery point.',
        service: 'Backup & Recovery',
        detectedAt: backup.checkedAt,
        state: 'OPEN',
        action: { label: 'Lihat detail backup', href: ALERT_ACTION_TARGETS.backupHistory },
        evidence: 'backup_jobs.verification_status = FAILED pada job terbaru.',
      });
    }

    if (backup.failureAfterLastSuccessful) {
      alerts.push({
        id: 'backup.failed-recent',
        domain: 'backup',
        severity: backup.readiness.status === 'CRITICAL' ? 'P1' : 'P2',
        title: 'Kegagalan backup terbaru belum pulih',
        description: `Job FAILED pada ${formatDateTime(backup.latestFailureAt)} lebih baru dari backup sukses terakhir.`,
        impact: 'Perlindungan backup terakhir perlu diperiksa; job sukses yang lebih baru akan menutup indikator aktif ini.',
        service: 'Backup & Recovery',
        detectedAt: backup.latestFailureAt,
        state: 'OPEN',
        action: { label: 'Lihat riwayat backup', href: ALERT_ACTION_TARGETS.backupHistory },
        evidence: 'Timestamp job FAILED terbaru dibandingkan dengan timestamp job COMPLETED terbaru; riwayat tetap disimpan.',
      });
    }

    if (backup.counts.active > 0 && !backup.worker.healthy) {
      alerts.push({
        id: 'backup.worker-unavailable',
        domain: 'backup',
        severity: 'P2',
        title: 'Worker backup tidak memiliki heartbeat',
        description: backup.worker.lastHeartbeatAt
          ? `Heartbeat terakhir ${backup.worker.lastHeartbeatAt}; ambang ${Math.round(staleMs / 60_000)} menit.`
          : 'Worker belum pernah mengirim heartbeat.',
        impact: 'Job backup yang diantrekan tidak akan dieksekusi.',
        service: 'Worker Backup',
        detectedAt: backup.worker.lastHeartbeatAt,
        state: 'OPEN',
        action: { label: 'Lihat jadwal backup', href: ALERT_ACTION_TARGETS.backupSchedule },
        evidence: 'app_settings.backup_worker_heartbeat_at lebih tua dari ambang kebijakan.',
      });
    }

    if (backup.automaticBackup.enabled && !backup.scheduler.healthy) {
      alerts.push({
        id: 'backup.scheduler-unavailable',
        domain: 'backup',
        severity: 'P2',
        title: 'Scheduler backup tidak aktif',
        description: 'Tidak ada heartbeat scheduler dalam batas waktu.',
        impact: 'Backup otomatis tidak akan diantrekan sesuai jadwal.',
        service: 'Scheduler Backup',
        detectedAt: backup.scheduler.lastHeartbeatAt,
        state: 'OPEN',
        action: { label: 'Atur jadwal', href: ALERT_ACTION_TARGETS.backupSchedule },
        evidence: 'app_settings.backup_scheduler_heartbeat_at lebih tua dari ambang kebijakan.',
      });
    }

    if (backup.nextScheduled?.health === 'MISSED') {
      alerts.push({
        id: 'backup.schedule-missed',
        domain: 'backup',
        severity: 'P2',
        title: 'Jadwal backup terlewat',
        description: `Jadwal "${backup.nextScheduled.name}" melewati waktu eksekusi.`,
        impact: 'RPO berisiko terlampaui bila keterlambatan berlanjut.',
        service: 'Scheduler Backup',
        detectedAt: backup.nextScheduled.nextRunAt,
        state: 'OPEN',
        action: { label: 'Atur jadwal', href: ALERT_ACTION_TARGETS.backupSchedule },
        evidence: 'backup_schedules.next_run_at melewati toleransi keterlambatan.',
      });
    }

    const testRestoreFailed = backup.testRestore.lastStatus === 'FAILED';
    if (testRestoreFailed) {
      alerts.push({
        id: 'recovery.test-restore-failed',
        domain: 'recovery',
        severity: 'P1',
        title: 'Test restore terakhir gagal',
        description: 'Pemulihan uji ke database terisolasi tidak berhasil.',
        impact: 'Kesiapan pemulihan belum terbukti meskipun arsip ada.',
        service: 'Backup & Recovery',
        detectedAt: backup.testRestore.lastCompletedAt,
        state: 'OPEN',
        action: { label: 'Buka pemulihan', href: ALERT_ACTION_TARGETS.backupRecovery },
        evidence: 'backup_restores(kind = TEST).status = FAILED pada percobaan terakhir.',
      });
    } else if (!backup.testRestore.lastCompletedAt) {
      alerts.push({
        id: 'recovery.test-restore-missing',
        domain: 'recovery',
        severity: 'P2',
        title: 'Belum ada test restore',
        description: 'Belum ada pemulihan uji yang tercatat berhasil.',
        impact: 'Integritas arsip tidak otomatis berarti data dapat dipulihkan.',
        service: 'Backup & Recovery',
        detectedAt: null,
        state: 'OPEN',
        action: { label: 'Buka pemulihan', href: ALERT_ACTION_TARGETS.backupRecovery },
        evidence: 'Tidak ditemukan backup_restores(kind = TEST, status = COMPLETED).',
      });
    }
  }

  if (input.system) {
    for (const entry of input.system.integrations.filter((item) => item.status === 'UNKNOWN' && !item.quiet)) {
      alerts.push({
        id: `health.unverified.${entry.id}`,
        domain: 'configuration',
        severity: 'P3',
        title: `${entry.name} belum terverifikasi`,
        description: entry.detail,
        impact: 'Ketersediaan layanan belum dapat dipastikan dari bukti aplikasi.',
        service: entry.name,
        detectedAt: entry.checkedAt,
        state: 'UNKNOWN',
        action: entry.action,
        evidence: entry.detail,
      });
    }
    const database = input.system.integrations.find((entry) => entry.id === 'neon-postgres');
    if (database && database.status === 'OUTAGE') {
      alerts.push({
        id: 'database.outage',
        domain: 'database',
        severity: 'P0',
        title: 'Database tidak dapat dihubungi',
        description: database.detail,
        impact: 'Seluruh data dan operasi klinis berisiko tidak tersedia.',
        service: 'Neon PostgreSQL',
        detectedAt: database.checkedAt,
        state: 'OPEN',
        action: { label: 'Lihat pemeliharaan', href: ALERT_ACTION_TARGETS.maintenance },
        evidence: 'Health check koneksi read-only gagal pada pemeriksaan terakhir.',
      });
    }

    const documents = input.system.integrations.find((entry) => entry.id === 'r2-documents');
    if (documents && documents.status === 'OUTAGE') {
      alerts.push({
        id: 'storage.documents-unavailable',
        domain: 'backup',
        severity: 'P1',
        title: 'Penyimpanan dokumen tidak dapat diakses',
        description: documents.detail,
        impact: 'Unggah dan unduh dokumen pasien berisiko gagal.',
        service: 'Cloudflare R2 · Dokumen',
        detectedAt: documents.checkedAt,
        state: 'OPEN',
        action: { label: 'Lihat pengaturan', href: ALERT_ACTION_TARGETS.settings },
        evidence: 'Pemeriksaan metadata bucket dokumen gagal.',
      });
    }

    const backupStorage = input.system.integrations.find((entry) => entry.id === 'r2-backups');
    if (backupStorage && backupStorage.status === 'OUTAGE') {
      alerts.push({
        id: 'storage.backups-unavailable',
        domain: 'backup',
        severity: 'P1',
        title: 'Penyimpanan backup tidak dapat diakses',
        description: backupStorage.detail,
        impact: 'Backup baru tidak dapat diunggah dan arsip lama tidak dapat diverifikasi.',
        service: 'Cloudflare R2 · Backup',
        detectedAt: backupStorage.checkedAt,
        state: 'OPEN',
        action: { label: 'Buka Backup & Recovery', href: ALERT_ACTION_TARGETS.backupOverview },
        evidence: 'Pemeriksaan metadata bucket backup gagal.',
      });
    }

    const monitoring = input.system.integrations.find((entry) => entry.id === 'error-monitoring');
    if (monitoring && ['DEGRADED', 'OUTAGE', 'NOT_CONFIGURED'].includes(monitoring.status)) {
      alerts.push({
        id: 'config.monitoring', domain: 'configuration', severity: 'P3',
        title: 'Periksa pemantauan error', description: monitoring.detail,
        impact: 'Penerimaan event belum dapat dipastikan.', service: monitoring.name,
        detectedAt: monitoring.checkedAt, state: 'OPEN', action: monitoring.action, evidence: monitoring.detail,
      });
    }
    const email = input.system.integrations.find((entry) => entry.id === 'transactional-email');
    if (email && (email.status === 'OUTAGE' || email.status === 'DEGRADED')) {
      alerts.push({
        id: 'config.email-outage',
        domain: 'configuration',
        severity: 'P2',
        title: 'Email transaksional bermasalah',
        description: email.detail,
        impact: 'Verifikasi akun dan notifikasi email dapat gagal terkirim.',
        service: 'Email Transaksional',
        detectedAt: email.checkedAt,
        state: 'OPEN',
        action: { label: 'Lihat pengaturan', href: ALERT_ACTION_TARGETS.settings },
        evidence: email.detail,
      });
    }

    const emailNotConfigured = input.system.integrations.find((entry) => entry.id === 'transactional-email');
    if (emailNotConfigured?.status === 'NOT_CONFIGURED') {
      alerts.push({
        id: 'config.email-not-configured',
        domain: 'configuration',
        severity: 'P3',
        title: 'Email transaksional belum dikonfigurasi',
        description: 'Kredensial provider email belum diisi pada environment ini.',
        impact: 'Fitur yang bergantung pada email tidak dapat diverifikasi.',
        service: 'Email Transaksional',
        detectedAt: null,
        state: 'OPEN',
        action: { label: 'Lihat pengaturan', href: ALERT_ACTION_TARGETS.settings },
        evidence: 'EMAIL_PROVIDER_API_KEY / EMAIL_FROM kosong.',
      });
    }
  }

  if (input.security) {
    for (const signal of input.security.signals) {
      alerts.push(signal);
    }
  }

  if (input.maintenance.active) {
    alerts.push({
      id: 'maintenance.active',
      domain: 'maintenance',
      severity: 'P3',
      title: 'Mode pemeliharaan aktif',
      description: `Akses publik dibatasi${input.maintenance.until ? ` sampai ${input.maintenance.until}` : ''}.`,
      impact: 'Pasien dan staf non-Super Admin tidak dapat mengakses aplikasi.',
      service: 'Aplikasi Hafta',
      detectedAt: null,
      state: 'OPEN',
      action: { label: 'Buka pemeliharaan', href: ALERT_ACTION_TARGETS.maintenance },
      evidence: 'app_settings.maintenance_mode bernilai aktif dan berada dalam jendela pemeliharaan.',
    });
  }

  return sortAlerts(alerts);
}

/* ──────────────────────────────── Composition ──────────────────────────────── */

export type SuperadminDashboardData = {
  generatedAt: string;
  timezone: string;
  system: SystemHealthSummary;
  users: UserDistribution;
  security: SecuritySignalSummary;
  backup: BackupRecoverySummary;
  attention: AttentionQueue;
  trend: SystemActivityTrend;
  activity: RecentSystemActivity;
  clinical: ClinicalOperationsSummary;
  freshness: Record<
    'systemHealth' | 'attentionQueue' | 'users' | 'trend' | 'activity' | 'backup' | 'clinical',
    DataFreshness
  >;
  errors: SectionError[];
  capabilities: {
    canCreateBackup: boolean;
    canViewBackup: boolean;
    canViewAudit: boolean;
    canManageUsers: boolean;
    canViewMaintenance: boolean;
  };
};

function emptySectionError(withBackup: boolean): SectionError {
  return withBackup
    ? SAFE_ERROR
    : { code: 'NO_PERMISSION', message: 'Data bagian ini memerlukan izin Backup & Recovery.' };
}

export async function getSuperadminDashboard(): Promise<SuperadminDashboardData> {
  const { capabilities } = await requireSuperadminControlCenterAccess();
  const now = new Date();
  const errors: SectionError[] = [];

  const maintenanceFlags = await getMaintenanceFlags().catch(() => null);
  const maintenanceDecision = maintenanceFlags ? decideMaintenance({ flags: maintenanceFlags }) : null;
  const maintenance = {
    active: maintenanceDecision?.mode === 'maintenance',
    until: maintenanceFlags?.until?.trim() ? maintenanceFlags.until : null,
  };

  const [
    backupResult,
    usersResult,
    trendResult,
    activityResult,
    securityResult,
    clinicalResult,
    documentsResult,
    emailResult,
    emailEvidenceResult,
    sentryResult,
  ] = await Promise.all([
    capabilities.canViewBackup ? safeSection(() => getBackupOverview()) : null,
    safeSection(() => loadUserDistribution(now)),
    safeSection(() => loadActivityTrend(now)),
    safeSection(() => loadRecentSystemActivity(now)),
    safeSection(() => loadSecuritySignals(now)),
    safeSection(() => loadClinicalSummary(now)),
    safeSection(() => checkDocumentStorage()),
    safeSection(() => checkEmailIntegration()),
    safeSection(() => loadEmailDeliveryEvidence()),
    safeSection(() => checkSentryIntegration()),
  ]);

  const backupOverview = backupResult && backupResult.ok ? backupResult.data : null;
  const backupSectionError = backupResult && !backupResult.ok ? backupResult.error : null;

  // Jumlah jadwal otomatis yang aktif — satu agregasi ringan pada tabel yang sama
  // dengan modul backup (bukan orchestration kedua).
  let enabledSchedules = 0;
  let totalSchedules = 0;
  if (capabilities.canViewBackup) {
    try {
      const db = getDb();
      const [row] = await db
        .select({
          total: sql<number>`count(*)::int`,
          enabled: sql<number>`(count(*) filter (where ${backupSchedules.enabled} = true))::int`,
        })
        .from(backupSchedules);
      totalSchedules = row?.total ?? 0;
      enabledSchedules = row?.enabled ?? 0;
    } catch {
      enabledSchedules = 0;
      totalSchedules = 0;
    }
  }

  const documentStorage: CachedHealth =
    documentsResult && documentsResult.ok
      ? documentsResult.data
      : { at: Date.now(), status: 'UNKNOWN', detail: 'Pemeriksaan bucket dokumen gagal dijalankan.', latencyMs: null };
  const emailHealth: CachedHealth =
    emailResult && emailResult.ok
      ? emailResult.data
      : {
          at: Date.now(), status: 'UNKNOWN', detail: 'Pemeriksaan provider email gagal dijalankan.',
          latencyMs: null, configurationReady: false,
        };
  const emailEvidence = emailEvidenceResult?.ok ? emailEvidenceResult.data : null;

  const integrations = buildIntegrations({
    database: backupOverview?.database ?? await getDatabaseHealth(),
    backup: backupOverview,
    documentStorage,
    email: emailHealth,
    lastEmailAcceptedAt: emailEvidence?.acceptedAt ?? null,
    emailFailure: emailEvidence?.failure ?? null,
    auditAvailable: emailEvidence !== null,
    delivery: emailEvidence?.delivery ?? null,
    sentry: sentryResult?.ok ? sentryResult.data : null,
    maintenanceActive: maintenance.active,
    maintenanceUntil: maintenance.until,
    now,
  });

  const status = aggregateIntegrationStatus(
    integrations.map((entry) => ({
      status: entry.stale && entry.status === 'OPERATIONAL' ? 'UNKNOWN' : entry.status,
      criticality: entry.criticality,
    })),
  );
  const system: SystemHealthSummary = {
    state: integrations.length === 0 ? 'unknown' : 'ok',
    status,
    statusLabel: presentStatus(status).label,
    integrations,
    counts: {
      total: integrations.length,
      operational: integrations.filter((entry) => entry.status === 'OPERATIONAL').length,
      degraded: integrations.filter((entry) => entry.status === 'DEGRADED').length,
      outage: integrations.filter((entry) => entry.status === 'OUTAGE').length,
      maintenance: integrations.filter((entry) => entry.status === 'MAINTENANCE').length,
      notConfigured: integrations.filter((entry) => entry.status === 'NOT_CONFIGURED').length,
      unknown: integrations.filter((entry) => entry.status === 'UNKNOWN').length,
    },
    checkedAt: now.toISOString(),
    stale: integrations.some((entry) => entry.stale),
    maintenance,
    monitoringConfigured: integrations.find((entry) => entry.id === 'error-monitoring')?.configurationReady ?? false,
    errors: backupSectionError ? [backupSectionError] : [],
  };
  if (backupSectionError) errors.push(backupSectionError);
  if (documentsResult && !documentsResult.ok) errors.push(documentsResult.error);
  if (emailResult && !emailResult.ok) errors.push(emailResult.error);
  if (emailEvidenceResult && !emailEvidenceResult.ok) errors.push(emailEvidenceResult.error);

  const users: UserDistribution = usersResult.ok
    ? usersResult.data
    : {
        state: 'unavailable',
        total: 0,
        active: 0,
        suspended: 0,
        unverified: 0,
        roleCount: 0,
        roles: [],
        multiRoleSupported: false,
        checkedAt: now.toISOString(),
        stale: false,
        error: usersResult.error,
      };
  if (!usersResult.ok) errors.push(usersResult.error);

  const security: SecuritySignalSummary = securityResult.ok
    ? securityResult.data
    : {
        state: 'unavailable',
        openSignals: 0,
        highestSeverity: null,
        signals: [],
        incidentSourceConfigured: false,
        failedLoginTelemetry: false,
        windowDays: ALERT_THRESHOLDS.privilegedRoleChangeWindowDays,
        limitations: ['Sumber sinyal keamanan tidak dapat dibaca pada permintaan ini.'],
        checkedAt: now.toISOString(),
        stale: false,
        error: securityResult.error,
      };
  if (!securityResult.ok) errors.push(securityResult.error);

  const backup: BackupRecoverySummary = backupOverview
    ? mapBackupSummary(backupOverview, enabledSchedules, totalSchedules, now)
    : {
        state: capabilities.canViewBackup ? 'unavailable' : 'not_configured',
        lastSuccessful: null,
        latestFailureAt: null,
        failureAfterLastSuccessful: false,
        nextScheduled: null,
        automaticBackup: { enabled: false, enabledSchedules: 0, totalSchedules: 0 },
        integrity: { status: 'UNKNOWN', reference: null, verifiedAt: null },
        testRestore: { lastCompletedAt: null, lastStatus: null, reference: null },
        readiness: { status: 'UNKNOWN', reasons: [emptySectionError(capabilities.canViewBackup).message] },
        rpo: { targetHours: 0, recoveryPointAgeHours: null, satisfied: null, schedulePolicyNote: null },
        rto: { targetHours: 0, lastDrillAvailable: false },
        worker: { configured: false, healthy: false, lastHeartbeatAt: null },
        scheduler: { healthy: false, lastHeartbeatAt: null },
        configuration: {
          backupStorageConfigured: false,
          encryptionConfigured: false,
          workerConfigured: false,
          directDatabaseConfigured: false,
          currentEncryptionKeyId: null,
        },
        counts: { failed: 0, active: 0, pendingVerification: 0 },
        checkedAt: now.toISOString(),
        stale: false,
        error: emptySectionError(capabilities.canViewBackup),
      };

  const alerts = buildAttentionAlerts({
    backup: backupOverview ? backup : null,
    system,
    security: securityResult.ok ? securityResult.data : null,
    maintenance,
    now,
  });

  const coverage: AlertCoverage = {
    database: integrations.find((entry) => entry.id === 'neon-postgres')?.status !== 'UNKNOWN',
    backup: capabilities.canViewBackup && Boolean(backupOverview),
    security: securityResult.ok,
    maintenance: Boolean(maintenanceFlags),
  };
  const monitoringConfigured = coverage.database || coverage.backup || coverage.security;

  const attention: AttentionQueue = {
    state: !monitoringConfigured ? 'not_configured' : alerts.length === 0 ? 'empty' : 'ok',
    alerts,
    counts: countBySeverity(alerts),
    highestSeverity: highestSeverity(alerts),
    coverage,
    monitoringConfigured,
    acknowledgmentSupported: false,
    checkedAt: now.toISOString(),
    stale: false,
    errors: [...new Set(errors.map((error) => error.code))].map(
      (code) => errors.find((error) => error.code === code) ?? SAFE_ERROR,
    ),
  };

  const trend: SystemActivityTrend = trendResult.ok
    ? trendResult.data
    : {
        state: 'unavailable',
        windowDays: TREND_WINDOW_DAYS,
        timezone: OBSERVABILITY_TIMEZONE,
        buckets: [],
        totals: { login: 0, security: 0, admin: 0, other: 0, events: 0 },
        series: [
          { key: 'login', label: 'Login berhasil' },
          { key: 'admin', label: 'Aksi administrasi' },
          { key: 'security', label: 'Event keamanan' },
        ],
        telemetryComplete: false,
        supportsFailedLogin: false,
        supportsDeliveryTelemetry: false,
        checkedAt: now.toISOString(),
        stale: false,
        error: trendResult.error,
      };
  if (!trendResult.ok) errors.push(trendResult.error);

  const activity: RecentSystemActivity = activityResult.ok
    ? activityResult.data
    : {
        state: 'unavailable',
        items: [],
        windowConsidered: 0,
        groupedLoginEvents: 0,
        checkedAt: now.toISOString(),
        stale: false,
        error: activityResult.error,
      };
  if (!activityResult.ok) errors.push(activityResult.error);

  const clinical: ClinicalOperationsSummary = clinicalResult.ok
    ? clinicalResult.data
    : {
        state: 'unavailable',
        activePatients: null,
        draftRecords: null,
        todaySessions: null,
        submittedIntakes: null,
        checkedAt: now.toISOString(),
        stale: false,
        scope: 'aggregate',
        error: clinicalResult.error,
      };
  if (!clinicalResult.ok) errors.push(clinicalResult.error);

  const generatedAt = now.toISOString();

  return {
    generatedAt,
    timezone: OBSERVABILITY_TIMEZONE,
    system,
    users,
    security,
    backup,
    attention,
    trend,
    activity,
    clinical,
    freshness: {
      systemHealth: resolveFreshness(generatedAt, FRESHNESS_THRESHOLDS_MS.systemHealth, now),
      attentionQueue: resolveFreshness(generatedAt, FRESHNESS_THRESHOLDS_MS.attentionQueue, now),
      users: resolveFreshness(users.checkedAt, FRESHNESS_THRESHOLDS_MS.users, now),
      trend: resolveFreshness(trend.checkedAt, FRESHNESS_THRESHOLDS_MS.trend, now),
      activity: resolveFreshness(activity.checkedAt, FRESHNESS_THRESHOLDS_MS.activity, now),
      backup: resolveFreshness(backup.checkedAt, FRESHNESS_THRESHOLDS_MS.backup, now),
      clinical: resolveFreshness(clinical.checkedAt, FRESHNESS_THRESHOLDS_MS.clinical, now),
    },
    errors,
    capabilities,
  };
}
