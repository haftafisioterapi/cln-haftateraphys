# Operations Runbook — Hafta

Status: **draft, belum diverifikasi di production**. Dokumen ini menyiapkan
prosedur; aktivasi backup/alert memerlukan akses Neon, R2, dan platform deploy.

## 1. Health check

- Endpoint: `GET /api/health`
- `200 {status:"ok",db:"ok"}` — aplikasi + database merespons.
- `503 {status:"error",db:"unavailable"}` — database tidak dapat dijangkau.
- Tidak memuat data pengguna/secret. Gunakan untuk uptime monitor dan readiness
  check; jangan jadikan liveness yang me-restart aplikasi karena DB sesaat.

## 2. Backup dan restore

Target minimum yang perlu disetujui pemilik klinik:

| Item | Target |
|---|---|
| RPO database | ≤ 15 menit (PITR Neon) atau sesuai paket |
| RTO database | ≤ 4 jam |
| RPO dokumen R2 | ≤ 24 jam (versioning/lifecycle) |
| Uji restore | minimal 1× sebelum production, lalu 1×/kuartal |

Langkah:

1. Aktifkan backup/PITR pada project Neon production; catat retensi.
2. Aktifkan versioning + lifecycle pada bucket R2 dokumen.
3. Simpan runbook akses di password manager, bukan repository.
4. Restore drill: buat branch database dari timestamp, jalankan aplikasi staging
   terhadap branch tersebut, cocokkan jumlah `therapy_progress_records`,
   `patient_documents`, dan `audit_logs` dengan snapshot produksi.
5. Catat tanggal, operator, RPO/RTO aktual, dan anomali.

**Jangan** menjalankan restore ke database production yang sedang melayani
pengguna tanpa persetujuan dan maintenance window.

## 3. Retensi rekam medis

Belum ada keputusan retensi. Yang perlu diputuskan pemilik klinik:

- lama penyimpanan rekam aktif dan arsip;
- dasar hukum/kebijakan retensi;
- apa yang dihapus vs diarsipkan;
- retensi audit log dan dokumen;
- siapa yang berwenang menghapus.

Sampai keputusan tersedia, jangan hard-delete rekam klinis.

## 4. Monitoring dan alert

Minimal yang perlu diaktifkan:

- uptime `/api/health` (1 menit);
- error rate 5xx dan error boundary (Sentry/OpenTelemetry) dengan redaksi;
- latency p75/p95 dan TTFB;
- kegagalan cron `/api/cron/appointment-reminders`;
- kapasitas database/Neon dan storage R2;
- alert ke kanal operasional dengan escalation owner.

Redaksi wajib: tanpa nama pasien, kontak, diagnosis, isi rekam, cookie, token,
atau secret. Korelasikan `digest` error boundary dengan referensi insiden.

### 4.1 Sentry (error monitoring)

Integrasi ada di `instrumentation.ts`, `instrumentation-client.ts`,
`sentry.server.config.ts`, `sentry.edge.config.ts`, dan `lib/monitoring/`.
Project Sentry: `hafta-fisioterapi` (org `hafta-fisioterapi`).

Env yang dipakai:

```bash
SENTRY_DSN=                 # opsional; fallback NEXT_PUBLIC_SENTRY_DSN
NEXT_PUBLIC_SENTRY_DSN=     # DSN write-only untuk browser
SENTRY_AUTH_TOKEN=          # hanya CI/build, untuk upload source map
NEXT_PUBLIC_SENTRY_ENVIRONMENT=production
NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=0.1
SENTRY_ORG_SLUG=            # verifikasi project + hitung event masuk (health check)
SENTRY_PROJECT_SLUG=        # sama dengan di atas
SENTRY_HEALTH_READ_TOKEN=   # token baca untuk health check Control Center
```

Health check integrasi (`lib/monitoring/sentry-health.ts`) dijalankan server-side
oleh Control Center Super Admin: memverifikasi DSN cocok dengan project, lalu
menghitung event environment production pada 7 hari terakhir. Tanpa
`SENTRY_ORG_SLUG`/`SENTRY_PROJECT_SLUG`, status tampil `UNKNOWN` (bukan
`OPERATIONAL`), dan hasilnya di-cache singkat agar tidak membebani API Sentry.

Pengamanan data yang sudah aktif:

- `dataCollection`: user info, cookie, header, query param, HTTP body, query
  database, dan variabel stack frame tidak dikirim;
- `lib/monitoring/scrub.ts` menghapus user, query string, header/cookie, nilai
  exception, breadcrumb `console`, serta meredaksi email/telepon/NIK pada
  `message`, `extra`, `contexts`, dan `tags`;
- error alur normal (`NEXT_REDIRECT`, `forbidden`, verifikasi email, MFA) tidak
  dikirim;
- `connect-src` CSP mengizinkan hanya `*.ingest.sentry.io` dan
  `*.ingest.us.sentry.io`. Tanpa ini event browser diblokir CSP (sudah diuji).

Aktivasi setelah deploy:

1. Set env di platform deploy, lalu deploy ulang.
2. Buka halaman mana pun, picu error uji, dan pastikan event muncul di project
   Sentry dengan pesan yang sudah diredaksi.
3. Aktifkan alert: issue baru, error rate 5xx, dan kegagalan cron. Kirim ke email
   operasional + eskalasi owner.
4. Jalankan uptime monitor eksternal ke `https://<domain>/api/health` tiap 1
   menit (Sentry Uptime atau vendor lain), alert bila non-200 > 2 menit.

### 4.2 Backup database dan storage

- Neon: aktifkan PITR/backup sesuai paket project production, lalu lakukan
  restore drill ke branch baru (lihat §3).
- R2: aktifkan object versioning. Jangan tambahkan lifecycle delete untuk
  dokumen medis sebelum kebijakan retensi disetujui. Prosedur ganti akun/bucket
  ada di `docs/R2-STORAGE-MIGRATION.md`.
- Catat tanggal, operator, RPO/RTO aktual pada catatan operasional.

## 5. Maintenance mode

- Aktifkan dari `/dashboard/maintenance` (SUPER_ADMIN) atau `MAINTENANCE_MODE=force`
  sebagai kill switch darurat.
- Halaman `/maintenance` tetap dapat diakses; dashboard hanya untuk SUPER_ADMIN.
- Pastikan `maintenance_until` valid agar countdown tidak menyesatkan.
- Setelah selesai, matikan mode dan verifikasi login/dashboard.

## 6. Insiden

1. Tentukan scope: auth, data, availability, atau kebocoran.
2. Jangan menyalin data pasien ke tiket/chat; gunakan referensi insiden.
3. Jika session/cookie dicurigai bocor: cabut sesi pengguna terkait, rotasi
   secret auth, dan tinjau audit log.
4. Jika data klinis terancam: hentikan mutasi terkait, backup sebelum tindakan.
5. Catat timeline, dampak, tindakan, dan follow-up.

## 7. Session/evidence hygiene

- Jangan commit cookie/session state Playwright.
- File `evidence/auth-states/*.json` adalah token sensitif; hapus setelah QA.
- Jika sempat masuk git history, rotasi sesi dan bersihkan history dengan
  persetujuan pemilik (filter-repo/BFG).

## 8. Dependency dan rilis

- Gunakan `pnpm install --frozen-lockfile`.
- `next` dan `eslint-config-next` dipin ke versi yang diuji.
- Jangan menghapus migration yang sudah diterapkan; buat migration baru.
- Jalankan quality gate: typecheck, lint, test, build, E2E relevan.
- Production migration hanya setelah backup dan persetujuan.
