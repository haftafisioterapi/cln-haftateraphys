---
title: Hafta Fisioterapi — Remaining Work & Release Blockers
version: 1.0.0
last_updated: 2026-12-21
status: active-backlog
source: artifacts/qa/qa-report-hafta-2026-11-16.pdf
---

# Remaining Work

Dokumen ini adalah **memori kerja** untuk sisa temuan audit QA/pentest yang belum
dikerjakan atau belum dapat ditutup penuh. Baca dokumen ini sebelum memulai
pekerjaan lanjutan.

## Sudah selesai pada audit 2026-11-16

- Otorisasi klinis terapis (assignment aktif) dan intake IDOR.
- Kredensial auth tidak lagi bisa masuk query string sebelum hidrasi.
- Sinkronisasi rekam medis → pasien → PDF, termasuk informasi terapi, rencana
  terapi, program latihan, dan footer/lembar pengesahan.
- Footer PDF: halaman sendiri untuk dokumen >1 halaman, tanpa halaman kosong.
- Halaman error 401/403/404/500/503 + `/status` dan referensi insiden.
- Mode maintenance global + countdown + kontrol Super Admin.
- Landing page memakai Hafta Orange 300; ikon tetap memakai warna lama.
- Design docs diselaraskan (Orange 300 + Inter).
- Jam operasional disinkronkan dengan Google Business Profile:
  Senin–Jumat 09.00–19.00, Sabtu 09.00–17.00, Minggu tutup.
- `robots.txt`, `sitemap.xml`, kontras A11y, ARIA, dan navigasi aktif landing.
- Mobile 390 px diverifikasi untuk landing, maintenance, dan preview PDF.

## Prioritas P0 — blocker produksi

### 1. Rate limiting autentikasi dan operasi sensitif

- [x] Rate limit per IP untuk sign-in, sign-up, request/reset password, dan
      kirim ulang verifikasi — memakai tabel `rate_limit_hits` (Neon Postgres),
      jadi berlaku lintas instance, bukan in-memory.
- [x] Respons 429 dengan `Retry-After`; fail-open bila database bermasalah agar
      gangguan DB tidak mengunci semua pengguna.
- [ ] Rate limit per akun (butuh identitas akun dari body) — belum.
- [ ] Rate limit ekspor/unduh sensitif — belum.
- [ ] Audit kegagalan login otomatis — belum.
- Acceptance: percobaan berulang tidak dapat melakukan brute force tanpa hambatan.
- Bukti: 17 percobaan login beruntun → 15× 401 lalu **429** (`retry-after: 48`),
  baris penghitung tersimpan di `rate_limit_hits`.

### 2. Content-Security-Policy

- [x] CSP per-request dengan **nonce** dibuat di `proxy.ts`
      (`lib/security/csp.ts`), header statis di `next.config.ts` dihapus agar
      tidak ada dua CSP yang saling mengiris.
- [x] `script-src` tanpa `unsafe-inline` (nonce + `strict-dynamic`);
      `unsafe-eval` hanya di development.
- [x] Seluruh halaman dipaksa dinamis (`connection()` di root layout) karena
      nonce hanya bisa disuntikkan pada render per-request.
- [x] Diuji tanpa pelanggaran: login, dashboard, pratinjau PDF (blob/self),
      pratinjau dokumen (blob), Google Maps iframe, avatar ulasan.
- [ ] `style-src` masih `'unsafe-inline'` — framer-motion & style inline
      membutuhkannya; perlu kajian lanjutan untuk menghapus.
- Acceptance: tidak ada pelanggaran CSP pada alur login, dashboard, dan cetak PDF.
  **Tercapai** (lihat hasil uji di atas).

### 3. Backup, restore, dan retensi rekam medis

- [ ] Dokumentasikan backup Neon + R2.
- [ ] Uji restore di environment terpisah.
- [ ] Tetapkan retensi/arsip rekam medis bersama pemilik klinik.
- [ ] Tetapkan incident owner dan target recovery.
- Acceptance: prosedur restore terbukti, bukan hanya diasumsikan.

#### Cloud pg_dump failure — 2026-12-21

- [ ] Run 50667959485, 50671533952, dan 50676396495 gagal pada job
      `BKP-20261220-A5XNMW` ketika `pg_dump` keluar dengan status 1.
- [x] Workflow Hafta Backup Worker dijeda sementara; workflow CI lain dan
      jadwal backup operasional tidak diubah.
- [x] Remote workflow memetakan GitHub Environment Secret
      `HAFTA_DIRECT_DATABASE_URL` ke `DIRECT_DATABASE_URL` pada verifier dan
      worker. Nilai secret tidak dibaca atau dicetak.
- [ ] Penyebab PostgreSQL yang sebenarnya belum dapat dibuktikan dari log
      historis: worker hanya menyimpan pesan generic dan membuang stderr.
- [x] Hotfix terpasang di `develop@4cbed6cc`: validasi format/koneksi/identitas
      terpisah, privilege read-only, schema-only preflight, dan diagnostic
      kategori yang tidak pernah mencatat stderr mentah. Schema-only tidak
      menyatakan full data dump lulus.
- [x] Owner membuat dua retry melalui aplikasi. Pemeriksaan metadata database
      read-only menunjukkan `BKP-20261221-ESBLBM` (09:58 WIB) dan
      `BKP-20261221-MT82HH` (09:59 WIB) keduanya tertaut melalui
      `retryOfJobId`/`retryOfReference` ke `BKP-20261220-A5XNMW`. Owner
      membatalkan `MT82HH` melalui aksi aplikasi; status aktualnya `CANCELLED`.
      `ESBLBM` tetap `QUEUED`, sehingga hanya satu retry linked yang eligible.
      Original `FAILED` dan audit history tetap dipertahankan.
- [x] Retry duplicate regression fix terpasang pada aplikasi:
      tombol disabled/loading dengan guard sinkron, serta server-side create
      tertaut yang memakai coordination lock existing, idempotency key unik,
      dan menolak pembuatan selama ada linked retry aktif. Regression tests
      untuk auth, antrean existing, audit dan dispatch ditambahkan. Patch
      dipasang pada `develop@5ec14c34`; CI (typecheck, unit tests, production
      build, lint) lulus. Secret scan pada baris patch tidak menemukan pola
      credential.
- [x] Log worker sebelumnya menunjukkan `WORKER_DISPATCH` INFO: HTTP dispatch
      tidak dikonfigurasi. Retry action menaruh job di antrean; worker CLI
      GitHub diperlukan untuk memprosesnya.
- [x] Metadata jadwal read-only pada 2026-12-21 02:51 UTC menunjukkan Full
      System aktif berikutnya 2026-12-21 19:00 UTC (2026-12-22 02:00 WIB).
      Saat pemeriksaan belum due; schedule lain disabled. Aktivasi terkontrol
      sebelum waktu itu tidak perlu membuat job scheduled tambahan.
- [ ] Setelah retry tertaut selesai, verifikasi dump aktual, enkripsi, upload,
      manifest/checksum, provenance, dan heartbeat.
- [ ] Controlled run `50721275778` (`5ec14c34`) berhenti di verifier sebelum
      scheduler/queue worker. Owner lalu memperbarui secret
      `HAFTA_DIRECT_DATABASE_URL`; metadata GitHub mengonfirmasi `updated_at`
      `2026-12-21 03:42:19 UTC` tanpa membaca nilainya. Satu controlled run
      berikutnya `50723092017` memakai source `14b76a92`, dimulai `03:43:14 UTC`,
      dan mendapat hasil yang sama: `DATABASE_URL`, format direct URL, binary
      PostgreSQL, R2 dan encryption checks PASS; `DIRECT_DATABASE_CONNECTION`
      FAIL dengan kelas aman yang belum teridentifikasi. Koneksi direct tetap
      mengembalikan exit nonzero, dan stderr mentah tidak dicatat. Kedua run
      berhenti sebelum scheduler/queue worker. Pemeriksaan database sesudahnya
      menunjukkan `ESBLBM` tetap `QUEUED` (`attempt=0`, `retryCount=0`),
      `MT82HH` tetap `CANCELLED`, dan satu backup job aktif. Worker kembali
      `disabled_manually`. Full `pg_dump`, enkripsi arsip, upload, manifest,
      signature, checksum, provenance, heartbeat dan acceptance COMPLETED /
      VERIFIED belum berjalan/terbukti. Jangan ulangi run sampai kegagalan
      koneksi direct mendapat diagnostic aman yang dapat ditindaklanjuti dan
      penyebab aktual diperbaiki.
- [ ] Diagnosis lanjutan: satu-satunya sumber lokal yang ditemukan adalah
      `.env:DIRECT_URL`; formatnya valid tetapi host memakai pooler. Nilai
      secret lama GitHub tidak dapat dibaca kembali dan endpoint audit organisasi
      tidak tersedia, jadi sumber persis nilai secret sebelum sync tidak dapat
      dibuktikan. Kandidat unpooled diturunkan dari sumber lokal dengan menghapus
      suffix host `-pooler`, tanpa mengubah user/password/parameter. Pemeriksaan
      privat dengan `psql 18.7` lulus untuk koneksi direct, database
      `hafta-fisioterapi-db`, role `neondb_owner`, TLS `require`, channel binding
      `require`, privilege (`0` schema/table/sequence/RLS kurang), dan
      schema-only dump. Hanya secret Environment `HAFTA_DIRECT_DATABASE_URL`
      disinkronkan dari kandidat teruji (`updated_at` `2026-12-21 04:13:37 UTC`).
      Run `50726595540` setelah sync tetap gagal pada `DIRECT_DATABASE_CONNECTION`
      dengan diagnostic aman generik. Jadi koneksi/proses lokal tervalidasi,
      tetapi akar kegagalan khusus runner belum teridentifikasi; jangan dispatch
      lagi tanpa bukti baru.
- [x] Diagnostic verifier diperluas pada `develop@eac6f7b` untuk mengenali route jaringan,
      transport reset/EOF, password yang tidak diterima dari credential file,
      parameter URI yang ditolak, dan TLS/sertifikat. Regression test terarah
      `tests/backup/security.test.ts` lulus (34 test), bersama lint, typecheck,
      `git diff --check`, serta GitHub CI (typecheck, unit tests, build, lint).
- [ ] Controlled run `50728406945` memakai `develop@e7a5cdc` (HEAD yang memuat
      diagnostic patch; CI lulus). Worker diaktifkan hanya untuk dispatch manual
      dan langsung dijeda; tidak ada cron run tambahan. Verifier tetap memberi
      `DIRECT_DATABASE_CONNECTION` FAIL dengan diagnostic generik meskipun
      kategori transport, URI, TLS, channel binding, dan autentikasi telah
      ditambahkan. Run berhenti sebelum scheduler/queue worker. Pemeriksaan
      database sesudah run menunjukkan `ESBLBM` masih `QUEUED` (`attempt=0`,
      `retryCount=0`), `MT82HH` masih `CANCELLED`, dan satu backup job aktif.
      Worker `disabled_manually`; `pg_dump` aktual, enkripsi arsip, upload,
      manifest/signature/checksum, provenance, heartbeat, dan COMPLETED/VERIFIED
      belum tercapai. Diagnostic stderr runner tetap belum cukup spesifik pada
      run historis tersebut.
- [ ] Root-cause diagnostic-only follow-up (2026-12-21): source audit pada
      `backup-worker.yml`, CI environment mapping, `verify-config.ts`,
      `getDirectDatabaseUrl()`, `verifyPgDumpReadiness()` dan `runCommand()`
      mengonfirmasi worker memetakan secret `HAFTA_DIRECT_DATABASE_URL` ke
      `DIRECT_DATABASE_URL` pada verifier dan subprocess menerima environment
      eksplisit melalui `postgresProcessEnv()`. CLI dipanggil dengan `spawn`
      dan argumen terpisah (tanpa shell), stderr ditangkap terbatas di memori,
      lalu classifier mengembalikan pesan tetap dari allowlist. Tidak ditemukan
      bukti source untuk quoting atau secret mapping yang keliru. Worktree
      diagnostik terisolasi menambahkan perbandingan runtime, DNS/TCP/TLS,
      native `psql`, helper aplikasi, dan schema-only; uji lokal memakai URL
      direct yang sudah ada lulus pada kedua jalur dan schema-only. Bukti lokal
      belum menentukan perilaku runner Linux. Quality gates terarah lulus
      (ESLint, TypeScript, 37 regression tests, `git diff --check`).
- [x] Diagnostic-only patch dipush setelah sesi GitHub
      CLI existing pulih: `develop@7a16d34762962c6333a2022dcef4235aff2c4da4`.
      CI push lulus. Hafta Backup Worker terverifikasi `disabled_manually`.
      Satu dispatch diagnostic-only `50751108671` berjalan hanya job
      `Read-only direct PostgreSQL diagnostic`; job quality dilewati. Report
      aman dari runner Linux x64: psql/pg_dump/pg_restore 18.7 dari bundle,
      URL direct unpooled dan struktur valid, expected database/role/endpoint
      cocok dengan URL operasional, DNS 6 alamat (3 IPv4/3 IPv6), TCP 5432
      lulus, SSLRequest diterima dan TLSv1.3 terotorisasi. Native `psql` dan
      helper aplikasi sama-sama gagal sebelum query identity: exit code 2,
      signal/spawn error/SQLSTATE tidak ada. Schema-only dilewati. Safe
      classifier tidak mengenali stderr aktual, yang tidak disimpan dan tidak
      dicetak. Hasil ini menolak indikasi DNS/TCP/TLS dasar dan source helper
      versus native sebagai perbedaan yang terbukti, tetapi **belum membuktikan
      akar masalah** (mis. autentikasi/negosiasi libpq belum dapat dipisahkan).
      Diagnostic-only run tidak memanggil scheduler atau membaca/meng-claim
      queue. Jangan jalankan diagnostic cloud berikutnya tanpa ACC baru.
- [x] Follow-up source audit (tanpa cloud dispatch): `2d9fa66` berisi evidence
      terdahulu saja. Source pada `7a16d34` memanggil `resolvePostgresExecutable`
      untuk direct `psql` dan helper aplikasi, jadi keduanya memakai binary
      bundled yang sama; hasil run `50751108671` belum membandingkan system
      client independen. Paket terkunci `@equin/pg-client-linux-x64@18.7.1`
      menyatakan libpq statically linked. Pemeriksaan ELF lokal terhadap file
      paket Linux mencatat dynamic dependencies `libm.so.6` dan `libc.so.6`,
      tanpa `libpq.so`, `libssl.so` atau `libcrypto.so`; jadi `found=false` /
      `not-dynamically-resolved` bukan bukti shared libpq yang hilang. Client
      MacPorts lokal `psql 18.7` memakai `libpq.5.dylib` dan OpenSSL 3 dinamis,
      tetapi perbedaan OS membuatnya bukan pembanding runtime Linux.
- [x] Koneksi direct masih membawa `sslmode` dan `channel_binding` dalam URI
      sanitized yang diberikan ke libpq; tidak adanya `PGCHANNELBINDING` pada
      environment sebelumnya tidak membuktikan parameter terbuang. Source kini
      juga memetakan query `channel_binding` ke `PGCHANNELBINDING` secara
      eksplisit, menghapus `PGPASSWORD` kosong dan memakai `PGPASSFILE` saja.
      Test mengunci TLS/channel binding, percent-decoding dan quoting password
      pgpass, serta tidak adanya `PGPASSWORD`. Perbaikan ini menghilangkan
      ambiguitas config, tetapi belum membuktikan penyebab exit 2 sebelumnya.
- [x] Diagnostic source kini menjalankan bundled `psql`, client system
      `psql` yang berbeda bila tersedia dan major-compatible, serta helper
      aplikasi sebagai jalur terpisah. Tidak ada pembuatan resource atau
      dependency. Diagnostic dipisah ke workflow manual
      `.github/workflows/direct-database-diagnostic.yml`; `.github/workflows/ci.yml`
      selalu menjalankan quality gate normal pada push/PR tanpa diagnostic job
      atau kondisi skip. DNS/TCP/TLS probes dihapus dari diagnostic agar PASS
      run sebelumnya tidak diulang. Workflow manual tidak ikut dijalankan oleh
      CI reguler. Targeted lint, TypeScript, 38 regression tests, dan
      `git diff --check` lulus.
- [x] ACC independent-client diagnostic 2026-12-21 dijalankan satu kali sebagai
      run `50755455215` pada `develop@5ef7a1c`. Workflow memastikan system
      PostgreSQL client tersedia pada `/usr/lib/postgresql/18/bin/psql`. Binary
      sudah tersedia, sehingga step install PGDG ephemeral tidak dijalankan;
      fallback resminya adalah `postgresql-client-18`. Runtime menunjukkan
      system psql `18.7`, berbeda dari bundled psql `18.7`. DNS/TCP/TLS tidak
      dijalankan ulang. Secret tidak diubah.
- [ ] Hasil perbandingan: bundled direct psql, system direct psql, dan
      application helper semuanya gagal pada koneksi dengan `exitCode=2`, tanpa
      signal, spawn error, atau SQLSTATE. Environment ketiganya menunjukkan
      `PGPASSFILE` dan `PGCHANNELBINDING`; `PGPASSWORD` tidak ada. Struktur URL
      direct valid, unpooled, parameter `sslmode=require` dan
      `channel_binding=require` terdeteksi, serta endpoint/database/role dalam
      konfigurasi cocok secara sintaktis dengan `DATABASE_URL`. Query identity
      belum berhasil, sehingga identitas aktual PostgreSQL belum terverifikasi.
      Karena ketiga client independen gagal sama, evidence mengarahkan ke
      konfigurasi koneksi bersama; ia tidak membedakan password/passfile,
      autentikasi, atau parameter libpq.
- [ ] Safe classifier masih tidak mengenali pesan stderr aktual; raw stderr
      tidak dicetak maupun disimpan dan SQLSTATE tidak tersedia. Schema-only
      dilewati karena koneksi tidak lulus. Diagnostic melaporkan
      `operationalWorkerInvoked=false`, `schedulerInvoked=false`, dan
      `backupQueueReadOrClaimed=false`. Worker tetap `disabled_manually`;
      `ESBLBM` tetap queued dan `MT82HH` cancelled. Tidak ada dispatch kedua,
      backup, perubahan secret, atau acceptance operasional. Akar spesifik
      tetap belum terbukti.
- [x] Perbandingan empat jalur terbaru dijalankan satu kali pada
      `develop@8aaa006`, run `50787936719`. System `psql 18.7` dan bundled
      `psql 18.7` berbeda executable. Jalur A (system psql, URI secret asli),
      B (system psql, variabel libpq minimal), dan C (system psql, PGPASSFILE
      dari parser aplikasi) semuanya menjalankan query read-only dan cocok
      dengan database `hafta-fisioterapi-db` serta role `neondb_owner`.
      C membuat PGPASSFILE mode `0600`; B memakai PGPASSWORD hanya pada env
      subprocess. URL tetap unpooled dengan `sslmode=require` dan
      `channel_binding=require`. DNS/TCP/TLS tidak diulang.
- [ ] Jalur D, `verifyPgDumpReadiness`, gagal pada exit 2; tidak ada signal,
      spawn error, atau SQLSTATE. Sanitizer mencatat stderr 81 byte, satu baris
      kelas `CLIENT`, tanpa teks mentah. Bukti ini mengisolasi masalah ke
      eksekusi helper aplikasi setelah tiga jalur native sukses, tetapi belum
      membuktikan apakah penyebabnya URI helper yang disanitasi/argumennya
      atau query privilege helper. D menjalankan query berbeda yang lebih
      luas daripada query identitas A–C. Karena stderr aktual tidak tersimpan,
      pesan spesifik tidak dapat dipulihkan dari run ini.
- [x] Diagnostic tetap read-only: `operationalWorkerInvoked=false`,
      `schedulerInvoked=false`, `backupQueueReadOrClaimed=false`. Schema-only
      dilewati karena jalur D gagal. Worker terverifikasi
      `disabled_manually`; run ini tidak mengubah antrean, sehingga
      `ESBLBM` tetap queued dan `MT82HH` tetap cancelled. Tidak ada run
      diagnostic tambahan, perubahan secret, backup, atau restore.
- [x] Berdasarkan perbandingan run `50787936719`, helper sebelumnya selalu
      memilih bundled PostgreSQL 18.7 pada Linux, sedangkan native comparison
      yang lulus memakai system PostgreSQL 18.7. Resolver kini memilih system
      `psql`, `pg_dump`, dan `pg_restore` hanya jika ketiganya berasal dari
      direktori yang sama dan melaporkan versi lengkap yang sama (major 18);
      bila set tidak tersedia/kompatibel, ketiga tool tetap memakai bundle
      bersama. Workflow worker menyiapkan client system 18 dan
      manual dispatch default tidak menjalankan scheduler agar validasi antrean
      existing tidak membuat jadwal baru. Lint, typecheck, 40 targeted tests,
      YAML parse, dan `git diff --check` lulus.
- [x] Cloud acceptance untuk `BKP-20261221-ESBLBM` lulus pada satu dispatch
      queue-only `50790777003` dengan source `9784f41`; `run_scheduler=false`.
      Preflight pada runner lulus 14/14, termasuk koneksi direct, privilege,
      schema-only, dan psql/pg_dump/pg_restore PostgreSQL 18.7 dari toolchain
      system yang sama. Worker melaporkan `completed BKP-20261221-ESBLBM:
      Backup selesai dan terverifikasi.` Tidak ada scheduler invocation atau
      job lain diproses. Implementasi menandai job COMPLETED sesudah upload
      artefak terenkripsi, pemeriksaan signature manifest, checksum arsip
      terenkripsi/plaintext, `pg_restore --list`, pencatatan verification,
      dan heartbeat worker/job; sehingga completion log ini membuktikan full
      dump, enkripsi, upload R2, manifest/signature/checksum, provenance job,
      dan verification berhasil. Worker tetap aktif agar cron worker
      melanjutkan jadwal harian Full System pukul 02.00 WIB.
- Retry existing bounded pada `maxRetries` (default 3) dengan waktu ulang dari
  backoff yang ada. Pemeriksaan read-only database menunjukkan job ini sudah
  terminal: `FAILED`, `retryCount=3`, `maxRetries=3`, `attempt=4`,
  `errorCode=PG_DUMP_FAILED`. Tidak ada retry internal tersisa.
- Acceptance tercapai: satu backup cloud existing berstatus `COMPLETED` dan
  `VERIFIED`, tanpa restore, job baru, atau dependensi Mac. `MT82HH` tetap
  `CANCELLED`; `ESBLBM` diproses satu kali.

### 4. Test authorization regresi

- [x] Therapist unassigned tidak bisa read/write rekam medis.
- [x] Therapist unassigned tidak bisa melihat/mengekspor intake.
- [x] Patient tidak bisa membuka dokumen/record pasien lain.
- [x] Super Admin tanpa clinical permission tidak bisa membuka rekam medis.
- Acceptance: test gagal jika scope assignment dihapus dari query/action.
- Status: `tests/authorization/clinical-scope.test.ts` (33 test) mencakup tulis
      rekam, baca rekam (`getTherapyProgressById`), metadata/lampiran rekam,
      surat intake, unduh dokumen, IDOR pasien, dan matriks izin lintas peran.

## Prioritas P1 — sebelum rilis stabil

### 5. Mobile Gate penuh

- [x] 320 px, 360 px, 390 px, 430 px.
- [x] 768 px dan 834 px tablet.
- [x] 1024/1280/1440 px desktop.
- Halaman diuji: `/`, `/login`, `/kontak`, `/maintenance`, `/dashboard`,
  `/dashboard/documents`, `/dashboard/progress`, `/dashboard/patients`, serta
  portal pasien (`/dashboard`, `/dashboard/progress`, `/dashboard/history`).
- Hasil: **overflow horizontal 0 px di semua kombinasi** (metode iframe
  berlebar terkunci; `scrollWidth - clientWidth`).
- [x] Tap target utama halaman Dokumen: pencarian, Filter, dan Unggah kini
  **44 px** di mobile; tombol hapus ikon memakai utilitas `.tap-target`
  (area sentuh 44 px tanpa mengubah ukuran visual).
- [ ] Sisa: beberapa kontrol bersama (pagination, tombol ikon lain) masih 40 px
  dan breadcrumb berupa tautan teks — perlu pass desain terpisah bila ingin
  seluruhnya ≥44 px.
- Acceptance: tidak ada body-level horizontal scroll **tercapai**; tap target
  utama sebagian tercapai (lihat sisa di atas).

### 6. Halaman dokumen pasien

- [x] Route `/dashboard/documents` untuk USER (aturan route `ALL_ROLES`,
      guard halaman memakai `document:read-own`).
- [x] Hanya dokumen `patient_visible` milik pasien sendiri (filter query pada
      `patients.user_id`, `patient_visible = 1`, status `ACTIVE`).
- [x] Unduh lewat `/api/documents/[id]` yang diproteksi + audit
      (`document.download`).
- [x] Navigasi pasien: menu **Terapi → Dokumen**.
- Bukti uji: pasien Budi melihat 8 dokumen miliknya; unduh dokumen sendiri
  `200 image/png`; dokumen pasien lain `403`; dokumen internal tidak muncul.
- Catatan: tombol unggah/hapus otomatis tidak tampil untuk pasien.
- Acceptance: object-level authorization diuji untuk pasien lain.

### 7. Halaman Super Admin yang belum ada

- [ ] `/dashboard/users/[userId]` detail pengguna.
- [ ] `/dashboard/roles` (v1 boleh read-only code-defined matrix).
- [ ] `/dashboard/staff` atau dokumentasikan resmi sebagai out-of-scope v1.
- Acceptance: route tidak muncul di navigasi jika belum diimplementasikan, dan
      keputusan scope dicatat di PRD.

### 8. Monitoring error produksi

- [ ] Integrasi Sentry/OpenTelemetry.
- [ ] Redaksi ketat: tanpa nama, kontak, diagnosis, isi rekam medis, token, cookie.
- [ ] Hubungkan digest error boundary dengan referensi insiden.
- Acceptance: error produksi dapat ditelusuri tanpa data pasien.

## Prioritas P2 — peningkatan

### 9. Dead UI primitives

- [ ] Putuskan hapus/dipertahankan: `components/ui/pagination.tsx`,
      `tabs.tsx`, `sheet.tsx`, `chart.tsx`.
- Acceptance: tidak ada komponen tanpa pemilik/roadmap.

### 10. Fallback preview PDF

- [x] Pratinjau rekam medis dirender di modal (iframe satu tingkat) agar viewer PDF
      tidak kosong karena iframe bertingkat.
- [x] Toolbar tambahan (Cetak/Unduh PDF/Buka di tab) dihapus: viewer PDF bawaan
      sudah menyediakan cetak dan unduh, sehingga seluruh alur selesai di modal.
- [x] Tombol Coba lagi saat PDF gagal dibuat.
- Catatan CSP: `connect-src` wajib memuat `data:`/`blob:` dan `worker-src` wajib
      memuat `blob:`; tanpa itu `@react-pdf/renderer` (WASM Yoga + worker) macet
      di status "Menyiapkan dokumen PDF…". Lihat `next.config.ts`.
- **Iframe PDF diganti penampil canvas (pdf.js).** Iframe hanya bekerja bila
  browser punya viewer PDF internal; iOS Safari tidak punya toolbar, dan sebagian
  browser Android (Firefox, Samsung Internet) tidak merender PDF di iframe sama
  sekali. Sekarang halaman PDF digambar ke `<canvas>` lewat `pdfjs-dist`
  (`components/pdf/pdf-canvas-viewer.tsx`) sehingga tampil di semua browser,
  dengan toolbar sendiri (**Unduh PDF**, **Cetak**) dan cetak via `window.print`
  (CSS `body:has(.pdf-print-root)` hanya mencetak kanvas dokumen). Modal pratinjau
  full screen di mobile (`100dvh`, safe-area atas).
- Kinerja render PDF:
  - logo PDF memakai aset ringan `logos-text-pdf.png` (59 KB) — render 3,8 s → ~1,2 s
    dan ukuran PDF 1,39 MB → 72 KB;
  - lampiran R2 diambil paralel (bukan berurutan);
  - cache render server 60 detik (kunci `id + updatedAt + jumlah lampiran`);
  - halaman dirender bertahap (canvas placeholder + IntersectionObserver);
  - cache byte PDF di klien 20 detik.
  Hasil ukur (dev): buka pertama ~1,9 s, buka ulang ~0,7 s.

### 11. Rate limit/cache endpoint publik

- [ ] `/api/reviews` — cache dan batasi request berlebihan.
- [ ] Pastikan respons tidak membocorkan data internal.

### 12. Perbarui laporan QA setiap rilis

- [ ] Regenerate `artifacts/qa/qa-report-hafta-<tanggal>.pdf`.
- [ ] Perbarui status temuan di `scripts/qa/qa-report-data.ts`.
- [ ] Simpan screenshot bukti baru di `artifacts/qa/screenshots/`.

## Cara menjalankan quality gate

```bash
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/eslint .
./node_modules/.bin/vitest run
corepack pnpm build
```

Generator laporan QA: lihat `scripts/qa/README.md`.
