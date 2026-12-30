# Hafta Disaster Recovery Runbook

> RST-T-20261213-7A66D3 memulihkan 31 tabel. Drill tersebut mendahului
> pengukuran ekuivalensi snapshot. Pemeriksaan read-only BKP-20261213-BAGTGR
> mengonfirmasi manifest, checksum arsip, dan bukti satu snapshot untuk 30
> tabel public. Ekuivalensi terhadap hasil restore backup ini belum diuji.
> Drill Neon dan R2 end-to-end untuk dokumen dan sistem lengkap masih terbuka.

## Recovery point eligibility and worker attempts

- Planned cutover requires a verified recovery point at or below the configured
  six-hour RPO. A future or missing snapshot timestamp is ineligible; reconcile
  clock/provenance before proceeding.
- Emergency recovery may use an older verified point only when the authorized
  operator explicitly accepts the RPO exception during Write Freeze activation.
  The application records the exception, measured age, reason, operator, and
  audit event. This does not prove provider writer containment or authorize
  cutover by itself.
- Each retry writes to an attempt-specific archive, manifest, and document
  prefix. The job row publishes only the current lease holder's artifact keys.
  Unreferenced attempt objects require lifecycle cleanup; object presence alone
  is not evidence of a successful backup.

## 0. Prasyarat yang disimpan di luar aplikasi

- Simpan salinan keyring AES-256-GCM beserta ID key aktif dan historis di vault terpisah.
- Gunakan akses read-only ke bucket backup `haftafisio-db-backups` untuk restore offline.
  Bucket dokumen aktif adalah `haftafisio-documents`. Bucket drill yang telah
  dikonfigurasi adalah `haftafisio-restore-test`. Siapkan bucket privat baru
  beserta token khusus untuk kandidat cutover.
- Simpan identitas endpoint Neon dan bucket operasional terakhir yang diketahui
  di vault. Siapkan akun operator penyedia dengan sesi baru dan MFA. Siapkan
  role Neon target, PostgreSQL client yang kompatibel, dan checkout repo sesuai format backup.
- Simpan daftar Super Admin aktif yang ditinjau pemilik, persetujuan kebijakan,
  kontak keamanan, dan lokasi log insiden di luar database Hafta. Catat perubahan
  roster agar keputusan saat outage punya dasar yang dapat diperiksa.

## 1. Aktifkan write freeze

1. Buat ID insiden dan beri tahu kontak keamanan lewat kanal independen. Catat
   recovery point yang dipilih, dampak, estimasi menit kehilangan data,
   target kandidat, dan rencana rollback.
2. Hentikan akses tulis di ingress, cron, worker operasional, integrasi, dan
   penulis langsung ke DB/R2. Tunggu request serta job yang masih aktif selesai
   dan verifikasi versi deployment lama telah berhenti. Terapkan fence di
   penyedia sesuai kebutuhan. Pertahankan akses baca sumber untuk safety backup.
3. Setel `RECOVERY_WRITE_FREEZE=true` di web dan worker yang diizinkan. Periksa
   respons 503 pada request tulis dan cron. Proxy hanya mengizinkan jalur login
   terbatas, recovery, status, dan pemeliharaan. Worker hanya mengklaim job uji
   restore dan safety backup. Kontrol aplikasi ini memeriksa pekerjaan baru.
4. Pertahankan freeze di seluruh tahapan sampai verifikasi pascacutover selesai
   atau rollback diputuskan.

## 2. Persetujuan dan staging online

### Dual Approval

Jika ada dua atau lebih Super Admin aktif, ajukan permintaan produksi.
Super Admin lain memberi persetujuan pada permintaan tersebut. Pisahkan
persetujuan aplikasi dari keputusan cutover di kanal insiden.

### Single Super Admin Emergency Recovery

1. Setelah pemilik mengotorisasi prosedur, deployment incident-scoped dapat
   mengisi `BACKUP_EMERGENCY_OWNER_APPROVAL` dengan ID persetujuan, mengatur
   `BACKUP_SINGLE_ADMIN_EMERGENCY_ENABLED=true`, dan tetap memakai
   `BACKUP_RECOVERY_APPROVAL_POLICY=DUAL_APPROVAL`. Konfigurasikan mailbox
   independen pada `BACKUP_EMERGENCY_INCIDENT_EMAIL` serta provider email
   existing. Setelan default emergency tetap `false`.
2. Siapkan cabang Neon langsung dan/atau bucket privat khusus kandidat, di luar
   resource yang dipakai aplikasi atau drill lama. Cocokkan canonical target:
   `host:5432/database` dan/atau `account[/jurisdiction]/bucket`, digabung
   dengan ` + ` untuk sistem lengkap. Isi `BACKUP_EMERGENCY_TARGET` dengan
   nilai exact. Isi `BACKUP_EMERGENCY_TARGET_IDENTIFIER` dengan ID mesin yang
   cocok dengan format target permintaan (huruf/angka/tanda hubung/garis bawah, tanpa spasi),
   misalnya `emergency-drill-sandbox`. `BACKUP_EMERGENCY_TARGET_LABEL` hanya
   untuk label manusia dan boleh mengandung spasi atau tanda baca. Nilai
   identifier yang sama harus dimasukkan pada form permintaan. Setel allowlist
   dan kredensial uji pada `BACKUP_TEST_DATABASE_*` dan/atau
   `BACKUP_TEST_R2_*`.
3. Buat permintaan produksi dan hentikan semua worker sebelum mengantrikan
   drill kandidat. Setelah freeze terkonfirmasi, jalankan worker recovery.
   Worker mewajibkan kandidat kosong dan mencatat checksum manifest pada bukti
   drill yang berhasil. Drill biasa dan drill dengan manifest berbeda tidak
   memenuhi syarat cutover darurat.
4. Gunakan klien HTTPS tepercaya dari origin Hafta dengan cookie sesi operator
   untuk `POST /api/backup/emergency`. Kirim JSON `action: "ISSUE"`, UUID
   `restoreId`, `backup` reference, `target` kanonik, `incident`, `reason`,
   `rollbackPlan`, `estimatedDataLossMinutes`, `password` dan `code` TOTP baru.
   Operator perlu sesi berusia minimal 90 detik. Simpan respons grant di memori
   klien saja. Matikan perekaman request body atau header di proxy/instrumentasi.
5. Setelah safety backup tercatat selesai terverifikasi dan drill target lulus,
   kirim `action: "CONSUME"` dengan konfirmasi, alasan, rencana rollback,
   estimasi, ID insiden, backup dan target yang identik. Tambahkan `grant` dan
   UUID `drillId`. Grant hanya berlaku selama 10 menit dan dapat digunakan
   sekali. Jika habis, mulai ulang step-up dengan TOTP baru. Apabila safety backup
   gagal atau verifikasi belum tercatat, hentikan cutover dan periksa worker.
6. `AUTHORIZED_MANUAL_CUTOVER_ONLY` mencatat keputusan emergency. Cocokkan
   audit dengan notifikasi insiden. Jika respons menampilkan
   `MANUAL_NOTIFICATION_REQUIRED`, kirim notifikasi di kanal independen
   dan catat bukti pengiriman sebelum cutover.
7. Selagi freeze aktif, gunakan control plane insiden yang masih mengacu pada
   database dan konfigurasi sumber untuk mencatat hasil manual melalui
   `action: "CLOSE"`. Kirim data konfirmasi yang sama, password dan TOTP baru,
   `outcome` (`CUTOVER_VERIFIED`, `ABORTED`, atau `ROLLED_BACK`), dan
   `outcomeEvidence` dari log insiden. Jika control plane sumber tidak tersedia,
   simpan hasil di luar Hafta untuk rekonsiliasi. Nonaktifkan kebijakan
   emergency ketika insiden berakhir.

## 3. Recovery offline saat database atau autentikasi gagal

1. Jika hanya autentikasi terganggu, perbaiki autentikasi lewat akses provider
   dan audit kejadian. Evaluasi restore hanya jika backup diperlukan.
2. Aktifkan freeze di penyedia. Verifikasi roster dan otorisasi melalui catatan
   independen. Untuk 2+ admin, pertahankan dua persetujuan yang tercatat. Untuk
   satu admin, gunakan persetujuan pemilik yang sudah tersimpan, reautentikasi dan
   MFA provider baru, dan kanal insiden independen untuk mencatat keputusan.
   Jika bukti roster atau otorisasi hilang, hentikan sebelum penulisan atau cutover.
3. Jika sumber dapat dibaca, buat safety backup dari setiap sumber yang akan
   diganti dan verifikasi artefaknya sebelum cutover. Jika sumber gagal
   diakses, simpan bukti kegagalan dan persetujuan menerima risiko tanpa safety
   backup pada kanal independen. Arsipkan sumber asli saat kembali tersedia.
4. Pilih backup terverifikasi melalui katalog. Dalam mode offline, jalankan CLI
   dengan file env privat dan policy identitas yang terpisah:

   ```bash
   pnpm backup:catalog -- --offline-env-file "$OFFLINE_ENV" --offline-policy-file "$OFFLINE_POLICY"
   pnpm backup:restore -- --offline-env-file "$OFFLINE_ENV" --offline-policy-file "$OFFLINE_POLICY" \
     --reference BKP-YYYYMMDD-XXXXXX
   ```

   Kedua file wajib canonical, regular, dan hanya dapat dibaca pemilik. Offline
   bootstrap menghapus environment turunan proses, tidak memuat `.env`, lalu
   memvalidasi allowlist sebelum mengimpor service. Jalankan target preflight
   read-only sebelum pemulihan:

   ```bash
   pnpm backup:restore -- --offline-env-file "$OFFLINE_ENV" --offline-policy-file "$OFFLINE_POLICY" \
     --offline-preflight-targets
   ```

   Policy harus disimpan terpisah dari credential dan mencantumkan canonical
   identity database source/candidate, R2 source/backup/candidate, serta satu
   target yang diizinkan. Preflight memeriksa TLS dan channel binding Neon,
   inventaris target database read-only, bucket target kosong, dan penolakan
   akses target token ke setiap protected bucket. Hentikan jika ada hasil yang
   tidak sesuai. CLI offline tidak memerlukan `DATABASE_URL`, source R2
   credential, Better Auth, Brevo, worker, scheduler, atau runtime Next.js.
   Katalog dan dry-run tetap read-only; tidak ada restore yang dilakukan.
5. Siapkan target baru dan kosong yang berbeda dari resource operasional.
   Untuk jalur offline, credential tujuan ditempatkan pada file env privat;
   identitas source, protected resources, dan allowlist target berada di file
   policy credential-free yang terpisah. Jangan menaruh source credential ke
   environment offline. Restore database memeriksa ulang target dan menolak
   schema/object user non-system sebelum menjalankan `pg_restore` dalam transaksi.
   Restore dokumen memeriksa scope target credential dengan LIST-only sebelum
   penulisan.

   ```bash
   pnpm backup:restore -- --offline-env-file "$OFFLINE_ENV" --offline-policy-file "$OFFLINE_POLICY" \
     --reference "$REF" --execute --authorize-offline-execution --incident "$INCIDENT" \
     --confirm-backup "$REF" --confirm-target "$CANONICAL_TARGET"
   ```

   CLI memerlukan authorization flag eksplisit, ID insiden, reference backup,
   dan canonical target yang cocok persis dengan policy independen. Database
   kosong diperiksa kembali dalam transaksi restore.
   Dokumen ditulis ke `drills/<restore-id>/` dengan verifikasi baca balik,
   jumlah objek dan byte. Sistem lengkap juga memeriksa referensi database.
   Kegagalan setelah salah satu komponen diterapkan harus diperlakukan sebagai
   pemulihan parsial. Isolasi target dan gunakan target baru untuk percobaan ulang.
6. Simpan ID restore, hasil verifikasi, cap waktu, persetujuan dan notifikasi
   dalam log independen. Rekonsiliasi ke audit Hafta setelah layanan pulih.

## Verifikasi, cutover manual, dan rollback

- Cocokkan sidik jari snapshot, inventory, row count, constraint dan sequence.
  Periksa nilai sequence terhadap data untuk tabel yang memakai sequence.
- Untuk dokumen saja, bandingkan inventaris hasil pemulihan dengan referensi
  DB operasional secara read-only sebelum cutover. Bila DB tidak tersedia dan
  referensi tidak bisa dibuktikan, pilih backup sistem lengkap atau tunda.
  Untuk kedua jalur dokumen, tempatkan objek terverifikasi di bucket serving
  privat baru dengan key relatif asli, tanpa awalan `drills/<restore-id>/`.
  Verifikasi kembali checksum, jumlah, dan referensi setelah penyalinan.
- Uji koneksi, login akun synthetic dan alur klinis kritis pada lingkungan
  terisolasi. Jaga pengiriman email, WhatsApp, webhook dan cron tetap mati.
  Catat manifest dan target yang sama dengan keputusan pemulihan. Lakukan
  pemeriksaan identitas terakhir tepat sebelum mengubah konfigurasi.
- Simpan konfigurasi dan resource asli untuk rollback. Persetujuan cutover
  manual harus tercatat sebelum perpindahan DB dan/atau bucket. Untuk sistem
  lengkap, pindahkan keduanya saat masih freeze. Hindari write pada kandidat
  sampai pemeriksaan akhir lolos. Catat waktu dan hasil lalu buka akses bertahap.
- Saat rollback, tutup akses tulis lagi, hentikan worker, dan kembalikan secara
  terkoordinasi konfigurasi DB/bucket lama. Verifikasi kesehatan sumber lama.
  Jika kandidat sudah menerima write, rekonsiliasi sebelum membuka layanan.
  Jika sumber lama belum sehat, pertahankan freeze dan eskalasi.

## 4. Skenario: worker tidak tersedia

- Job tetap `QUEUED`; tidak ada klaim selesai.
- Jalankan worker di host lain dengan environment yang sama.
- Periksa heartbeat worker di Overview.
- Jangan membuat job duplikat berulang; idempotency dan concurrency protection
  akan menolak/menyatukan.

## 5. Skenario: kunci enkripsi hilang

- Tanpa key yang cocok, arsip **tidak dapat dipulihkan**. Tidak ada backdoor.
- Cari salinan key di secret manager/offline vault berdasarkan key id manifest.
- Jika key benar-benar hilang: nyatakan backup tidak dapat dipulihkan, dokumentasikan
  insiden, dan gunakan recovery point lain yang key-nya tersedia.
- Jangan pernah menaruh key di bucket backup atau repo.

## 6. Skenario: akun Cloudflare tidak dapat diakses

- Gunakan salinan off-site bila tersedia. Saat ini **belum dikonfigurasi** (P1).
- Jika tidak ada salinan off-site, backup primary tidak dapat diakses sampai akun
  dipulihkan. Ini residual risk yang harus diterima pemilik atau dimitigasi.

## 7. Skenario: backup terbaru gagal diverifikasi

1. Backup tidak boleh dipakai untuk recovery.
2. Pilih recovery point terverifikasi terakhir.
3. Periksa audit/worker error (sanitized), storage, key id, dan checksum.
4. Jangan menonaktifkan verifikasi untuk “mengejar” RPO.

## 8. Pengukuran RPO/RTO

- RPO aktual = `now − recoveryPointAt` dari backup terverifikasi terbaru yang
  benar-benar dapat dipulihkan.
- RTO aktual = waktu dari keputusan recovery sampai smoke test lulus pada drill.
- Catat ukuran database, jumlah dokumen, region, worker resources, dan langkah
  yang dijalankan. Tanpa drill, RPO/RTO hanya target.

## 9. Setelah recovery

- Audit: siapa, kapan, recovery point, approval, hasil.
- Rotasi kredensial bila ada indikasi kompromi.
- Buat backup baru dan verifikasi.
- Review root cause dan perbarui runbook.
- Pastikan retensi tidak menghapus satu-satunya backup terverifikasi.
