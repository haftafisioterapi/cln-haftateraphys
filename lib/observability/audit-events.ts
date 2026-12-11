/**
 * Presentasi audit event — satu sumber untuk label, kategori, dan klasifikasi
 * keamanan. Dipakai Beranda Superadmin dan daftar aktivitas dashboard staff.
 *
 * Hanya action yang benar-benar ditulis aplikasi (lihat `recordAudit`,
 * `createAuditLog`, dan server actions) yang boleh berada di sini. Menambah
 * event sintetis dilarang.
 */

export type AuditEventCategory =
  'auth' | 'user' | 'permission' | 'backup' | 'restore' | 'settings' | 'clinical' | 'system';

export type AuditEventPresentation = {
  /** Kalimat penjelas panjang (dipakai list aktivitas). */
  description: string;
  /** Frasa pendek untuk kalimat grup, mis. "berhasil login". */
  phrase: string;
  category: AuditEventCategory;
  /**
   * Event yang bila dikelompokkan dapat menyembunyikan informasi penting.
   * Event ini tidak boleh digabung pada ringkasan dashboard.
   */
  securitySensitive: boolean;
};

const EVENT_PRESENTATION: Record<string, AuditEventPresentation> = {
  'user.login': {
    description: 'Login ke sistem',
    phrase: 'berhasil login',
    category: 'auth',
    securitySensitive: false,
  },
  'user.logout': {
    description: 'Keluar dari sistem',
    phrase: 'keluar dari sistem',
    category: 'auth',
    securitySensitive: false,
  },
  'auth.password-changed': {
    description: 'Mengubah kata sandi akun',
    phrase: 'mengubah kata sandi',
    category: 'auth',
    securitySensitive: true,
  },
  'user.password-reset-requested': {
    description: 'Meminta reset kata sandi',
    phrase: 'meminta reset kata sandi',
    category: 'auth',
    securitySensitive: true,
  },
  'user.verification-requested': {
    description: 'Meminta verifikasi email',
    phrase: 'meminta verifikasi email',
    category: 'auth',
    securitySensitive: false,
  },
  'user.create': {
    description: 'Membuat akun pengguna baru',
    phrase: 'membuat akun pengguna',
    category: 'user',
    securitySensitive: true,
  },
  'user.update': {
    description: 'Memperbarui data pengguna',
    phrase: 'memperbarui data pengguna',
    category: 'user',
    securitySensitive: true,
  },
  'user.suspend': {
    description: 'Menonaktifkan akun pengguna',
    phrase: 'menonaktifkan akun pengguna',
    category: 'user',
    securitySensitive: true,
  },
  'user.reactivate': {
    description: 'Mengaktifkan kembali akun pengguna',
    phrase: 'mengaktifkan kembali akun pengguna',
    category: 'user',
    securitySensitive: true,
  },
  'user.delete': {
    description: 'Menghapus akun pengguna',
    phrase: 'menghapus akun pengguna',
    category: 'user',
    securitySensitive: true,
  },
  'user.session.revoke': {
    description: 'Mencabut sesi pengguna',
    phrase: 'mencabut sesi pengguna',
    category: 'user',
    securitySensitive: true,
  },
  'user.session.revoke_others': {
    description: 'Mencabut seluruh sesi lain milik pengguna',
    phrase: 'mencabut seluruh sesi lain',
    category: 'user',
    securitySensitive: true,
  },
  'role.assign': {
    description: 'Menetapkan role pengguna',
    phrase: 'mengubah role pengguna',
    category: 'permission',
    securitySensitive: true,
  },
  'settings.update': {
    description: 'Memperbarui pengaturan sistem',
    phrase: 'memperbarui pengaturan sistem',
    category: 'settings',
    securitySensitive: true,
  },
  'profile.update': {
    description: 'Memperbarui profil',
    phrase: 'memperbarui profil',
    category: 'system',
    securitySensitive: false,
  },
  'backup.requested': {
    description: 'Meminta pembuatan backup',
    phrase: 'meminta pembuatan backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.started': {
    description: 'Backup mulai diproses',
    phrase: 'menjalankan backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.completed': {
    description: 'Backup selesai',
    phrase: 'menyelesaikan backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.failed': {
    description: 'Backup gagal',
    phrase: 'mengalami backup gagal',
    category: 'backup',
    securitySensitive: true,
  },
  'backup.cancelled': {
    description: 'Backup dibatalkan',
    phrase: 'membatalkan backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.retried': {
    description: 'Mengulang backup',
    phrase: 'mengulang backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.deleted': {
    description: 'Menghapus berkas backup',
    phrase: 'menghapus berkas backup',
    category: 'backup',
    securitySensitive: true,
  },
  'backup.downloaded': {
    description: 'Mengunduh berkas backup',
    phrase: 'mengunduh berkas backup',
    category: 'backup',
    securitySensitive: true,
  },
  'backup.verified': {
    description: 'Verifikasi integritas backup berhasil',
    phrase: 'memverifikasi integritas backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.verification.failed': {
    description: 'Verifikasi integritas backup gagal',
    phrase: 'menemukan verifikasi backup gagal',
    category: 'backup',
    securitySensitive: true,
  },
  'backup.verify.requested': {
    description: 'Meminta verifikasi integritas backup',
    phrase: 'meminta verifikasi backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.retention.updated': {
    description: 'Memperbarui kebijakan retensi backup',
    phrase: 'memperbarui retensi backup',
    category: 'backup',
    securitySensitive: true,
  },
  'backup.retention.requested': {
    description: 'Meminta penerapan retensi backup',
    phrase: 'meminta penerapan retensi',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.retention.applied': {
    description: 'Menerapkan retensi backup',
    phrase: 'menerapkan retensi backup',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.retention.dry-run': {
    description: 'Menjalankan simulasi retensi backup',
    phrase: 'menjalankan simulasi retensi',
    category: 'backup',
    securitySensitive: false,
  },
  'backup.scheduler.run': {
    description: 'Scheduler backup dijalankan',
    phrase: 'menjalankan scheduler backup',
    category: 'backup',
    securitySensitive: false,
  },
  'restore.requested': {
    description: 'Meminta pemulihan data',
    phrase: 'meminta pemulihan data',
    category: 'restore',
    securitySensitive: true,
  },
  'restore.approved': {
    description: 'Menyetujui pemulihan data',
    phrase: 'menyetujui pemulihan data',
    category: 'restore',
    securitySensitive: true,
  },
  'restore.rejected': {
    description: 'Menolak permintaan pemulihan data',
    phrase: 'menolak pemulihan data',
    category: 'restore',
    securitySensitive: true,
  },
  'restore.completed': {
    description: 'Pemulihan data selesai',
    phrase: 'menyelesaikan pemulihan data',
    category: 'restore',
    securitySensitive: true,
  },
  'restore.failed': {
    description: 'Pemulihan data gagal',
    phrase: 'mengalami pemulihan gagal',
    category: 'restore',
    securitySensitive: true,
  },
  'patient.create': {
    description: 'Mendaftarkan pasien baru',
    phrase: 'mendaftarkan pasien',
    category: 'clinical',
    securitySensitive: false,
  },
  'patient.update': {
    description: 'Memperbarui data pasien',
    phrase: 'memperbarui data pasien',
    category: 'clinical',
    securitySensitive: false,
  },
  'patient.archive': {
    description: 'Mengarsipkan data pasien',
    phrase: 'mengarsipkan data pasien',
    category: 'clinical',
    securitySensitive: false,
  },
  'patient.restore': {
    description: 'Memulihkan data pasien',
    phrase: 'memulihkan data pasien',
    category: 'clinical',
    securitySensitive: false,
  },
  'patient.assign': {
    description: 'Menetapkan terapis pasien',
    phrase: 'menetapkan terapis pasien',
    category: 'clinical',
    securitySensitive: false,
  },
  'patient.program.complete': {
    description: 'Menyelesaikan program terapi pasien',
    phrase: 'menyelesaikan program pasien',
    category: 'clinical',
    securitySensitive: false,
  },
  'intake.submit': {
    description: 'Mengirim formulir intake',
    phrase: 'mengirim formulir intake',
    category: 'clinical',
    securitySensitive: false,
  },
  'intake.draft': {
    description: 'Menyimpan draft formulir intake',
    phrase: 'menyimpan draft intake',
    category: 'clinical',
    securitySensitive: false,
  },
  'intake.review': {
    description: 'Meninjau formulir intake',
    phrase: 'meninjau formulir intake',
    category: 'clinical',
    securitySensitive: false,
  },
  'intake.accept': {
    description: 'Menerima formulir intake',
    phrase: 'menerima formulir intake',
    category: 'clinical',
    securitySensitive: false,
  },
  'intake.reject': {
    description: 'Menolak formulir intake',
    phrase: 'menolak formulir intake',
    category: 'clinical',
    securitySensitive: false,
  },
  'intake.archive': {
    description: 'Mengarsipkan form awal',
    phrase: 'mengarsipkan form awal',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.create': {
    description: 'Membuat janji temu baru',
    phrase: 'membuat janji temu',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.update': {
    description: 'Memperbarui janji temu',
    phrase: 'memperbarui janji temu',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.cancel': {
    description: 'Membatalkan janji temu',
    phrase: 'membatalkan janji temu',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.complete': {
    description: 'Menyelesaikan janji temu',
    phrase: 'menyelesaikan janji temu',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.reschedule_requested': {
    description: 'Meminta penjadwalan ulang',
    phrase: 'meminta penjadwalan ulang',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.no_show': {
    description: 'Menandai pasien tidak hadir',
    phrase: 'menandai tidak hadir',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.request': {
    description: 'Mengajukan permintaan jadwal',
    phrase: 'mengajukan permintaan jadwal',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.request.cancel': {
    description: 'Membatalkan permintaan jadwal',
    phrase: 'membatalkan permintaan jadwal',
    category: 'clinical',
    securitySensitive: false,
  },
  'appointment.request.expire': {
    description: 'Permintaan jadwal kedaluwarsa',
    phrase: 'melewati batas permintaan jadwal',
    category: 'clinical',
    securitySensitive: false,
  },
  'therapist.schedule.update': {
    description: 'Memperbarui jadwal kerja terapis',
    phrase: 'memperbarui jadwal terapis',
    category: 'settings',
    securitySensitive: false,
  },
  'therapist.time_off.create': {
    description: 'Menambahkan waktu tidak tersedia terapis',
    phrase: 'menambahkan waktu tidak tersedia',
    category: 'settings',
    securitySensitive: false,
  },
  'therapist.time_off.delete': {
    description: 'Menghapus waktu tidak tersedia terapis',
    phrase: 'menghapus waktu tidak tersedia',
    category: 'settings',
    securitySensitive: false,
  },
  'document.upload': {
    description: 'Mengunggah dokumen',
    phrase: 'mengunggah dokumen',
    category: 'clinical',
    securitySensitive: false,
  },
  'document.archive': {
    description: 'Mengarsipkan dokumen',
    phrase: 'mengarsipkan dokumen',
    category: 'clinical',
    securitySensitive: false,
  },
  'record.export': {
    description: 'Mengekspor rekam medis',
    phrase: 'mengekspor rekam medis',
    category: 'clinical',
    securitySensitive: true,
  },
  'consent.granted': {
    description: 'Menyetujui persetujuan privasi',
    phrase: 'menyetujui persetujuan privasi',
    category: 'clinical',
    securitySensitive: false,
  },
  'consent.withdrawn': {
    description: 'Mencabut persetujuan privasi',
    phrase: 'mencabut persetujuan privasi',
    category: 'clinical',
    securitySensitive: false,
  },
  'progress.create': {
    description: 'Mencatat evaluasi rekam medis',
    phrase: 'mencatat rekam medis',
    category: 'clinical',
    securitySensitive: false,
  },
  'progress.update': {
    description: 'Memperbarui rekam medis',
    phrase: 'memperbarui rekam medis',
    category: 'clinical',
    securitySensitive: false,
  },
  'progress.finalize': {
    description: 'Memfinalisasi rekam medis',
    phrase: 'memfinalisasi rekam medis',
    category: 'clinical',
    securitySensitive: false,
  },
  'progress.amend': {
    description: 'Mengamendemen rekam medis',
    phrase: 'mengamendemen rekam medis',
    category: 'clinical',
    securitySensitive: false,
  },
  'treatment_plan.save': {
    description: 'Menyimpan rencana terapi',
    phrase: 'menyimpan rencana terapi',
    category: 'clinical',
    securitySensitive: false,
  },
  'home_program.save': {
    description: 'Menyimpan program latihan rumah',
    phrase: 'menyimpan program latihan',
    category: 'clinical',
    securitySensitive: false,
  },
  'therapy_progress.attachment.attach': {
    description: 'Melampirkan berkas pada rekam medis',
    phrase: 'melampirkan berkas rekam medis',
    category: 'clinical',
    securitySensitive: false,
  },
  'therapy_progress.attachment.export': {
    description: 'Mengekspor lampiran rekam medis',
    phrase: 'mengekspor lampiran rekam medis',
    category: 'clinical',
    securitySensitive: true,
  },
};

const PREFIX_FALLBACKS: { prefix: string; description: string; phrase: string; category: AuditEventCategory }[] = [
  {
    prefix: 'appointment.',
    description: 'Pembaruan janji temu',
    phrase: 'memperbarui janji temu',
    category: 'clinical',
  },
  { prefix: 'intake.', description: 'Pembaruan form awal', phrase: 'memperbarui form awal', category: 'clinical' },
  { prefix: 'patient.', description: 'Pembaruan data pasien', phrase: 'memperbarui data pasien', category: 'clinical' },
  {
    prefix: 'progress.',
    description: 'Pembaruan rekam medis',
    phrase: 'memperbarui rekam medis',
    category: 'clinical',
  },
  { prefix: 'session.', description: 'Pembaruan sesi terapi', phrase: 'memperbarui sesi terapi', category: 'clinical' },
  { prefix: 'backup.', description: 'Aktivitas backup', phrase: 'menjalankan aktivitas backup', category: 'backup' },
  {
    prefix: 'restore.',
    description: 'Aktivitas pemulihan data',
    phrase: 'menjalankan pemulihan data',
    category: 'restore',
  },
  { prefix: 'user.', description: 'Aktivitas pengguna', phrase: 'melakukan aktivitas pengguna', category: 'user' },
];

export function getAuditEventPresentation(action: string): AuditEventPresentation {
  const known = EVENT_PRESENTATION[action];
  if (known) return known;

  const fallback = PREFIX_FALLBACKS.find((entry) => action.startsWith(entry.prefix));
  if (fallback) {
    return {
      description: fallback.description,
      phrase: fallback.phrase,
      category: fallback.category,
      securitySensitive: false,
    };
  }

  return {
    description: 'Aktivitas terrekam',
    phrase: 'melakukan aktivitas terrekam',
    category: 'system',
    securitySensitive: false,
  };
}

export function isSecuritySensitiveAction(action: string): boolean {
  return getAuditEventPresentation(action).securitySensitive;
}

/** Action yang dikenali sebagai event keamanan/administrasi (exclusive bucket). */
const SECURITY_ACTIONS = [
  'role.assign',
  'user.suspend',
  'user.reactivate',
  'user.delete',
  'user.session.revoke',
  'user.session.revoke_others',
  'auth.password-changed',
  'user.password-reset-requested',
  'settings.update',
  'backup.verification.failed',
  'restore.failed',
  'backup.retention.updated',
  'record.export',
] as const;

const ADMIN_ACTIONS = [
  'user.create',
  'user.update',
  'backup.requested',
  'backup.completed',
  'backup.failed',
  'backup.cancelled',
  'backup.retried',
  'backup.deleted',
  'backup.downloaded',
  'backup.verified',
  'backup.verify.requested',
  'backup.retention.requested',
  'backup.retention.applied',
  'backup.retention.dry-run',
  'backup.scheduler.run',
  'restore.requested',
  'restore.approved',
  'restore.rejected',
  'restore.completed',
  'therapist.schedule.update',
  'therapist.time_off.create',
  'therapist.time_off.delete',
] as const;

export type AuditActivityBucket = 'login' | 'security' | 'admin' | 'other';

export const SECURITY_TREND_ACTIONS: readonly string[] = SECURITY_ACTIONS;
export const ADMIN_TREND_ACTIONS: readonly string[] = ADMIN_ACTIONS;

/**
 * Klasifikasi bucket eksklusif untuk tren aktivitas sistem.
 *
 * Urutan penting: event keamanan diklasifikasikan lebih dulu daripada
 * administrasi agar satu record tidak dihitung pada dua series (AC-D10).
 * Login hanya menghitung `user.login` (login berhasil). Login gagal belum
 * dicatat aplikasi sehingga tidak boleh ditampilkan sebagai angka 0.
 */
export function classifyAuditActivity(action: string): AuditActivityBucket {
  if (action === 'user.login') return 'login';
  if ((SECURITY_ACTIONS as readonly string[]).includes(action)) return 'security';
  if ((ADMIN_ACTIONS as readonly string[]).includes(action)) return 'admin';
  return 'other';
}

/** Event yang tidak boleh digabung dalam ringkasan dashboard. */
export function mustRemainIndividual(action: string): boolean {
  return isSecuritySensitiveAction(action);
}
