# Data Source Inventory — Beranda Superadmin

Setiap angka pada Beranda Superadmin harus dapat ditelusuri ke sumber kanonik.
Dokumen ini adalah kontrak data untuk `server/queries/superadmin-dashboard.ts`.

Legenda kolom:

- **Cache/freshness**: TTL di proses server dan ambang `stale` yang ditampilkan.
- **Permission**: izin yang diperiksa server sebelum data dibaca.

| # | Metric / section | Definisi | Sumber kanonik | Agregasi | Cache / freshness | Permission | Error / empty | Batasan |
|---|---|---|---|---|---|---|---|---|
| 1 | Status Sistem (overall) | Status turunan dari 8 integrasi berbobot | `buildIntegrations()` + `aggregateIntegrationStatus()` | Bobot `critical`/`important`/`optional`; urutan OUTAGE → DEGRADED → NOT_CONFIGURED → MAINTENANCE → UNKNOWN → OPERATIONAL | Dihitung per request; health row di-cache 60 dtk | `SUPER_ADMIN` + `user:list` + `audit:read` | `UNKNOWN` bila tidak ada bukti; bukan `0` | Status keseluruhan bukan rata-rata sederhana; integrasi opsional tidak menjatuhkan layanan inti |
| 2 | Integrasi beroperasi | Jumlah integrasi `OPERATIONAL` | Inventaris yang sama | `count` per status | Sama dengan #1 | Sama dengan #1 | Menampilkan `n/total`; `total` 0 hanya bila inventaris kosong (tidak terjadi) | Inventaris mengikuti layanan yang benar-benar ada di repo |
| 3 | Neon PostgreSQL | Konektivitas + latensi | `select 1` (read-only) via `getDb()` | Dua sampel, dipakai latensi minimum | Per request (2 query), timeout 4 dtk/sampel | Sama dengan #1 | `OUTAGE` bila query gagal; `DEGRADED` bila >1,5 dtk | Bukan pengukuran beban; `select 1` tidak menguji query berat |
| 4 | Cloudflare R2 · Dokumen | Keterbacaan bucket dokumen | `R2_*` + `listObjectsFrom({maxKeys:1})` | Dua sampel, latensi minimum | 60 dtk sukses / 15 dtk gagal, timeout 6 dtk | Sama dengan #1 | `NOT_CONFIGURED` bila env kosong; `OUTAGE` bila error; `DEGRADED` bila timeout/lambat | Hanya metadata list 1 objek; tidak membaca isi dokumen |
| 5 | Cloudflare R2 · Backup | Keterbacaan bucket backup | `getBackupOverview().storage` | Reuse modul backup | Cache 60 dtk di modul backup | `backup:view` | `NOT_CONFIGURED`/`OUTAGE`/`UNKNOWN` sesuai bukti | Tidak melakukan listing besar pada setiap render |
| 6 | Worker Backup | Heartbeat worker | `app_settings.backup_worker_heartbeat_at` | Umur heartbeat < 15 mnt | Per request | `backup:view` | `NOT_CONFIGURED` bila worker tidak disiapkan | Worker opsional pada dev; tanpa worker job tetap QUEUED |
| 7 | Scheduler Backup | Heartbeat + jadwal berikutnya | `app_settings.backup_scheduler_heartbeat_at`, `backup_schedules` | Umur heartbeat < 180 mnt; `computeScheduleHealth` | Per request | `backup:view` | `OUTAGE` bila heartbeat basi dan worker dikonfigurasi | Tidak membaca log cron eksternal |
| 8 | Email transaksional | Kredensial + keterjangkauan API | `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM` + `GET /domains` | Status tunggal | 60 dtk sukses / 15 dtk gagal, timeout 4 dtk | Sama dengan #1 | `NOT_CONFIGURED` bila env kosong; `OUTAGE` bila 400/401/403; `DEGRADED` bila non-2xx lain/timeout | Tidak mengirim email; telemetri pengiriman tidak tersedia |
| 9 | Monitoring error | Kesiapan konfigurasi | `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | — | Per request | Sama dengan #1 | Selalu `UNKNOWN` bila DSN ada, `NOT_CONFIGURED` bila tidak | Bukti pengiriman event tidak tersedia di dashboard |
| 10 | Aplikasi Hafta | Runtime melayani halaman | Proses yang merender dashboard | — | Per request | Sama dengan #1 | `MAINTENANCE` bila mode pemeliharaan aktif | Bukti ketersediaan satu instance, bukan seluruh region |
| 11 | Total Pengguna | Jumlah baris `users` | `users` ⟕ `profiles` | `count(*)` per bucket role | 5 mnt freshness (`FRESHNESS_THRESHOLDS_MS.users`) | `user:list` | State `unavailable` bila query gagal; `empty` bila 0 | Akun tanpa profil masuk bucket `TANPA_ROLE` (bukan dianggap `USER`) |
| 12 | Role aktif | Jumlah role berbeda yang terisi (tanpa `TANPA_ROLE`) | `profiles.account_type` | `count(distinct)` dari bucket | Sama dengan #11 | `user:list` | 0 hanya bila tidak ada profil | Satu akun = satu role (model v1) |
| 13 | Akun aktif / nonaktif | `users.suspended_at is null` / tidak null | `users` | `count(*) filter` | Sama dengan #11 | `user:list` | 0 valid karena query berhasil | Tidak ada soft-delete user; hapus = baris hilang |
| 14 | Belum verifikasi | `email_verified = false` dan tidak suspended | `users` | `count(*) filter` | Sama dengan #11 | `user:list` | 0 valid | Status verifikasi email untuk akun terundang belum ada |
| 15 | Distribusi role (donut) | Komposisi per role | Hasil #11 | Persentase = `count / total`, 1 desimal | Sama dengan #11 | `user:list` | State `empty` menampilkan pesan, tanpa slice palsu | Bucket eksklusif karena satu `accountType` per akun |
| 16 | Sinyal keamanan | Temuan dari event audit 7 hari | `audit_logs` (`role.assign`, `user.suspend`, `user.session.revoke*`) | 1 query, dibatasi 100 baris | 5 mnt freshness | `audit:read` | `unavailable` bila query gagal | **Bukan** insiden terverifikasi; login gagal tidak tercatat |
| 17 | Tren Login berhasil | Jumlah `user.login` per hari | `audit_logs` | `count(*)` group by (hari Jakarta, action) → bucket `login` | 15 mnt freshness | `audit:read` | `empty` bila 30 hari tanpa event | Hanya login sukses; tidak ada series login gagal |
| 18 | Tren Aksi administrasi | Event administratif non-sensitif | `audit_logs` | Bucket `admin` (daftar di `audit-events.ts`) | Sama dengan #17 | `audit:read` | Sama dengan #17 | Daftar action eksplisit; event klinis masuk `other` |
| 19 | Tren Event keamanan | Event sensitif (role/suspend/session/config) | `audit_logs` | Bucket `security`, eksklusif terhadap `admin` | Sama dengan #17 | `audit:read` | Sama dengan #17 | Tidak tumpang tindih dengan `admin` (diuji unit) |
| 20 | Aktivitas terbaru | 5 aktivitas/kelompok terbaru | `audit_logs` ⟕ `users` | 40 baris terbaru; login aktor sama dalam 6 jam digabung | 3 mnt freshness | `audit:read` | `empty`/`unavailable` terpisah | `user.logout` tidak ditampilkan; event sensitif tidak digabung |
| 21 | Backup terakhir berhasil | Job `COMPLETED` terbaru (bukan dihapus) | `backup_jobs` via `getBackupOverview()` | `order by completed_at desc limit 1` | Cache modul backup (storage 60 dtk) | `backup:view` | `Belum ada` bila tidak ada | Waktu job gagal tidak pernah dipakai sebagai "terakhir berhasil" |
| 22 | Recovery point | Snapshot start job terverifikasi terbaru | `backup_jobs.recovery_point_at` | `verification_status = VERIFIED` terbaru | Sama dengan #21 | `backup:view` | `null` → "Belum terukur" | Umur recovery point dihitung dari `recovery_point_at`, bukan `completed_at` |
| 23 | Integritas arsip | Status verifikasi job terbaru | `backup_jobs.verification_status` | `VERIFIED`/`PENDING`/`FAILED`/`UNKNOWN` | Sama dengan #21 | `backup:view` | `UNKNOWN` bila belum ada job | Checksum valid ≠ dapat dipulihkan |
| 24 | Test restore terakhir | Percobaan `backup_restores.kind = TEST` | `backup_restores` | Status percobaan terakhir + waktu selesai | Sama dengan #21 | `backup:view` | `Belum pernah` bila kosong | Kegagalan ditampilkan sebagai kegagalan |
| 25 | Kesiapan pemulihan | Status turunan | `lib/backup/readiness.ts` | VIKRED/NEEDS_VERIFICATION/WARNING/CRITICAL/UNKNOWN | Sama dengan #21 | `backup:view` | `UNKNOWN` tanpa bukti | `VERIFIED` butuh verifikasi + test restore dalam 31 hari |
| 26 | RPO | Target 6 jam vs umur recovery point | `BACKUP_RPO_HOURS` + #22 | `age <= target` | Sama dengan #21 | `backup:view` | `null` bila umur tidak tersedia | Target tidak pernah ditampilkan sebagai hasil aktual |
| 27 | RTO | Target 2 jam | `BACKUP_RTO_HOURS` | — | Sama dengan #21 | `backup:view` | `Belum ada drill` | Belum ada pengukuran drill aktual |
| 28 | Backup otomatis | Jumlah jadwal aktif | `backup_schedules.enabled` | `count(*) filter` | Per request | `backup:view` | 0 jadwal = "Tidak aktif" | Konfigurasi jadwal ≠ job berjalan |
| 29 | Pasien aktif (klinik) | Kasus ACTIVE + INTAKE belum diarsipkan | `getDashboardStats()` | Reuse agregasi existing | 10 mnt freshness | `appointment:list` (via stats) | `—` bila gagal | Agregat; tanpa identitas pasien |
| 30 | Sesi hari ini | Jadwal hari ini (WIB), tanpa CANCELLED/NO_SHOW | `appointments` | `count(*)` dengan filter tanggal + status | 10 mnt freshness | `appointment:list` | 0 valid karena query berhasil | Bukan jumlah sesi selesai |
| 31 | Rekam medis draft | Progress DRAFT tidak superseded | `getDashboardStats()` | Reuse | 10 mnt freshness | `progress:read` (via stats) | `—` bila gagal | Agregat seluruh klinik untuk SUPER_ADMIN |
| 32 | Intake menunggu | `SUBMITTED`/`UNDER_REVIEW` | `getDashboardStats()` | Reuse | 10 mnt freshness | via stats | `—` bila gagal | Tidak menampilkan isi intake |

## Permission matrix

| Guard | Nilai |
|---|---|
| Role | `SUPER_ADMIN` (string exact, bukan prefix) |
| Wajib | `user:list`, `audit:read` |
| Kondisional | `backup:view` untuk section backup; `backup:create` untuk aksi Buat Backup |
| Default | deny (throw `ForbiddenError`) |

## Cache & freshness

| Domain | Ambang `stale` |
|---|---|
| System health | 180 dtk |
| Attention queue | 180 dtk |
| Security signals | 300 dtk |
| Users | 600 dtk |
| Trend | 900 dtk |
| Activity | 180 dtk |
| Backup | 300 dtk |
| Clinical | 600 dtk |

Health checks memiliki TTL sendiri (60 dtk sukses, 15 dtk gagal) agar gangguan
transien tidak menempel lama pada tampilan.
