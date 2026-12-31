# Backup & Disaster Recovery — Configuration Guide

> Jangan menempelkan credential asli ke dokumen, issue, chat, atau screenshot.
> Nilai di bawah adalah placeholder.

## 1. Neon PostgreSQL

### Direct connection

`pg_dump` dan `pg_restore` membutuhkan **unpooled/direct** connection, bukan
endpoint `-pooler`. Salin dari Neon Console → Connection Details → Direct
connection (atau “unpooled”).

```env
DIRECT_URL=postgresql://<user>:<password>@<direct-host>/<database>?sslmode=require
```

Verifikasi:

```bash
pnpm backup:verify-config
```

`backup:verify-config` memeriksa format URL, keberadaan alat, dan akses
`ListObjectsV2` apabila bucket dikonfigurasi. Konfirmasi koneksi Neon langsung,
izin dump, akses tulis/baca objek, dan pemulihan dengan job sintetis di lingkungan
terisolasi.

`pg_dump --version` dan `pg_restore --version` harus tersedia di PATH mesin worker. Jika tidak:

```bash
# macOS (contoh)
brew install postgresql@17
```

Versi client harus kompatibel dengan server. Server version dicatat di manifest.

### Least privilege

Gunakan role khusus backup bila memungkinkan. Role ini harus dapat membaca seluruh
objek dalam scope:

```sql
-- Contoh; sesuaikan dengan role Neon yang tersedia.
-- Jangan menjalankan di production tanpa review.
GRANT USAGE ON SCHEMA public TO hafta_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO hafta_backup;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hafta_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO hafta_backup;
```

Row Level Security: gunakan role owner/`BYPASSRLS` atau pastikan policy tidak
menyembunyikan baris yang harus dicadangkan. Verifikasi dengan membandingkan
hitungan baris pada test restore.

### Batasan logical backup

`pg_dump` tidak mencakup database roles/password, cluster settings, replication
slots, tablespace fisik, atau konfigurasi managed Neon. Lihat manifest
`database.limitations` dan `recovery-runbook.md`.

### Point-in-Time Recovery (PITR)

Audit paket Neon yang aktif sebelum mengklaim PITR tersedia. Jika didukung,
integrasikan melalui Neon API dengan credential terbatas dan tampilkan recovery
window aktual. Jangan menonaktifkan proteksi native Neon hanya karena Hafta
memiliki backup logis. Saat ini integrasi PITR **belum diimplementasikan** dan
status paket belum diaudit pada environment ini.

## 2. Cloudflare R2

### Bucket backup terpisah

1. Cloudflare Dashboard → R2 → Create bucket: `haftafisio-db-backups`.
2. Pastikan **Private**; jangan aktifkan Public Development URL atau custom domain.
3. Buat API token R2 khusus dengan **Object Read & Write**, dibatasi hanya ke
   bucket `haftafisio-db-backups`.
4. Buat token kedua untuk bucket dokumen `haftafisio-documents` (jika belum ada),
   dibatasi hanya ke bucket tersebut. Token dokumen **tidak** boleh mengakses
   bucket backup.
5. Untuk backup dokumen, worker memakai token dokumen read (bucket source) dan
   token backup write. Pisahkan kredensial sesuai kemampuan R2.

```env
BACKUP_R2_ACCOUNT_ID=<account-id>
BACKUP_R2_ACCESS_KEY_ID=<backup-token-key>
BACKUP_R2_SECRET_ACCESS_KEY=<backup-token-secret>
BACKUP_R2_BUCKET_NAME=haftafisio-db-backups
# Opsional; default https://<account>.r2.cloudflarestorage.com
BACKUP_R2_ENDPOINT=
```

### Object lifecycle / protection (disarankan)

- Aktifkan Object Lock / Bucket Lock bila paket mendukung, minimal untuk manifest
  dan backup harian yang telah diverifikasi.
- Lifecycle rule boleh menghapus hanya prefix backup yang sudah melewati retensi.
  Jangan mengaktifkan rule destruktif sebelum diuji pada bucket sintetis.
- Pertimbangkan salinan off-site terenkripsi di akun/provider berbeda. Dua bucket
  dalam akun Cloudflare yang sama bukan perlindungan penuh terhadap kegagalan akun.

## 3. Encryption key

Buat 32 byte acak:

```bash
openssl rand -base64 32
```

```env
BACKUP_ENCRYPTION_KEY=<base64-32-byte>
BACKUP_ENCRYPTION_KEY_ID=k1
```

Rotasi:

```env
BACKUP_ENCRYPTION_KEY_ID=k2
BACKUP_ENCRYPTION_KEY=<base64-key-k2>
BACKUP_ENCRYPTION_KEYS={"k1":"<base64-key-k1>","k2":"<base64-key-k2>"}
```

- Simpan key di secret manager, **bukan** di bucket backup, database, atau repo.
- Key lama wajib tersedia sampai seluruh arsip yang memakainya kedaluwarsa.
- Key id tercatat di manifest; tanpa key yang cocok arsip tidak dapat dibuka.
- Uji pemulihan key pada drill bencana. Jangan mengandalkan satu laptop.

## 4. Worker

Worker adalah proses Node.js jangka panjang dengan akses ke PostgreSQL client
tools, filesystem sementara yang aman, dan R2.

```bash
pnpm backup:worker          # loop
pnpm backup:worker --once   # satu pengambilan dari antrean
```

Environment minimal worker:

```env
DATABASE_URL=...
DIRECT_URL=...
BACKUP_R2_*...
R2_*...                     # kredensial dokumen (read)
BACKUP_ENCRYPTION_KEY...
BACKUP_ENCRYPTION_KEY_ID...
APP_VERSION=<deploy-version>
BACKUP_MIGRATION_VERSION=0039
```

### Pilihan hosting (rekomendasi)

| Option | Fitur | Catatan |
| --- | --- | --- |
| Fly.io Machine / Railway / Render worker | long-running, persistent disk opsional, secret manager | Pilih region dekat Neon; batasi egress; monitor biaya |
| VPS (systemd) | kontrol penuh, pg_dump lokal | Wajib hardening, firewall, patching, secret store |
| Vercel HTTP worker route | mudah, tetapi batas durasi/ukuran | Hanya untuk backup kecil; Pro maxDuration hingga 800 detik; tidak cocok untuk database besar |

Estimasi biaya bergantung ukuran database, durasi, dan egress. Verifikasi harga
resmi penyedia sebelum memilih; jangan menganggap free tier cukup untuk data klinis.

### Dispatch dari aplikasi

```env
BACKUP_WORKER_URL=https://worker.example.com/api/backup/worker
BACKUP_WORKER_AUTH_SECRET=<random-long-secret>
```

Dispatch HTTP bersifat opsional bila worker CLI berjalan. Mulai satu proses CLI
di terminal terpisah untuk pengembangan, setelah `.env` menunjuk ke database dan
bucket uji terisolasi yang sudah dimigrasi. Aplikasi dan worker menggunakan
database antrean yang sama. Jalankan `pnpm backup:worker` dari root repositori.
Periksa heartbeat worker di tab Ringkasan. Berhenti dengan Ctrl+C. Worker
menyelesaikan job yang sedang berjalan sebelum keluar.

Untuk produksi, jalankan perintah yang sama sebagai layanan dengan restart
otomatis dan secret store. Bila memilih jalur HTTP, isi URL endpoint dan secret
yang sama pada pengirim dan host worker. Heartbeat HTTP tercatat ketika endpoint
menerima panggilan autentik. Polling CLI juga mencatat heartbeat saat antrean kosong.

## 5. Scheduler

Endpoint:

```text
GET/POST /api/cron/backup-scheduler
Authorization: Bearer <CRON_SECRET>
```

Panggil setiap 15–60 menit dari cron eksternal (GitHub Actions, Cloudflare Cron,
uptime service, atau Vercel Cron bila paket mendukung frekuensi tersebut).
**Jangan** mengandalkan browser Superadmin.

Jadwal default dibuat nonaktif. Aktifkan dari tab **Jadwal Backup** setelah
meninjau worker, bucket, key, dan retensi. Waktu mengikuti `Asia/Jakarta` dan
disimpan UTC.

## 6. Uji pemulihan terisolasi

| Tipe backup | Komponen yang diuji | Konfigurasi wajib |
| --- | --- | --- |
| Database | Database Neon | Target database uji |
| Dokumen | Dokumen R2 | Bucket uji R2 |
| Sistem lengkap | Database, dokumen, dan referensi dokumen pada database hasil restore | Kedua target |

Aktifkan `BACKUP_TEST_RESTORE_ENABLED=true` pada aplikasi uji dan worker yang
memproses antrean yang sama. Semua variabel tetap server-only. Konfigurasi
target yang berubah setelah permintaan dibuat mengharuskan pengajuan baru.

Aplikasi, verifier, dan worker memakai urutan pemuatan environment Next.js.
Samakan `NODE_ENV` dan konfigurasi proses. Untuk memakai endpoint R2 bawaan,
set `R2_ENDPOINT=` tanpa kutip tambahan. Endpoint HTTPS eksplisit harus berupa
origin R2 resmi untuk akun dan yurisdiksi bucket.

Pemeriksaan `ENCRYPTION` pada verifier memvalidasi keyring aktif. Dashboard
juga memeriksa kunci yang dibutuhkan backup terpilih dari manifest bertanda tangan.
Jika record lama belum mencatat ID kunci, aplikasi memakai metadata artefak R2
atau membaca header envelope untuk objek dokumen lama. Uji pemulihan masih
memverifikasi payload secara kriptografis. Pertahankan kunci yang tercatat dalam
artefak lama pada `BACKUP_ENCRYPTION_KEYS` selama artefak itu masih dibutuhkan.

Status uji nonaktif dan target belum lengkap muncul terpisah dari status enkripsi.
Uji database memerlukan URL database uji dan identitas allowlist. Uji dokumen
memerlukan seluruh konfigurasi bucket uji berikut. Uji sistem lengkap memerlukan
kedua target. Di Ringkasan, titik pemulihan database berasal dari waktu snapshot
backup database atau sistem lengkap yang memenuhi pemeriksaan sumber. Waktu
selesainya backup dan waktu drill berhasil ditampilkan terpisah.

### Target database

1. Di Neon, pilih project uji terpisah seperti `hafta-restore-test`. Buat branch dan
   database khusus drill. Salin endpoint **langsung**, matikan opsi pooled di
   dialog koneksi, lalu buat role yang dapat membuat dan mengganti objek schema
   pada database uji. Batasi akses role ke project uji tersebut.
2. Set `BACKUP_TEST_DATABASE_URL` dengan URL koneksi target dan SSL.
   Set `BACKUP_TEST_DATABASE_TARGET` dengan identitas
   `<endpoint-neon-langsung>:5432/<nama-database>`, tanpa username atau password.
3. Pastikan `DATABASE_URL` aplikasi dan variasi direct/unpooled yang dipakai
   mencatat endpoint aplikasi sebenarnya. Worker menolak endpoint yang sama
   sekalipun nama database berbeda atau aplikasi memakai alias pooler.
4. Pasang `pg_dump`, `pg_restore`, dan `psql` kompatibel pada worker. Restore
   memakai sertifikat sistem dengan verifikasi hostname. Siapkan volume temp
   terenkripsi dengan ruang untuk artefak, dump, dan SQL sementara.

Backup baru memakai snapshot transaksi yang sama untuk dump dan fingerprint
tabel aplikasi di schema `public`. Worker membandingkan definisi tabel, kolom,
constraint, jumlah baris, dan fingerprint isi. Jumlah sequence schema `public`
dibandingkan dengan inventaris arsip. Ini belum membuktikan nilai sequence
satu per satu, role database, atau konfigurasi Neon. Arsip lama tetap dapat
dipulihkan. Bukti fingerprint snapshot hanya tersedia pada backup yang
merekamnya.

### Target dokumen

1. Di Cloudflare R2, buat bucket privat khusus drill, misalnya
   `haftafisio-restore-test`. Biarkan Public Development URL dan Custom Domain
   nonaktif. Jangan gunakan bucket itu pada konfigurasi aplikasi pasien.
2. Di **Manage R2 API Tokens**, buat token **Object Read & Write** dengan
   cakupan hanya untuk bucket uji. Simpan access key dan secret di pengelola
   secret. Gunakan token terpisah untuk bucket dokumen sumber dan bucket backup.
3. Set `BACKUP_TEST_R2_ACCOUNT_ID`, `BACKUP_TEST_R2_ACCESS_KEY_ID`,
   `BACKUP_TEST_R2_SECRET_ACCESS_KEY`, dan `BACKUP_TEST_R2_BUCKET_NAME`.
   Set `BACKUP_TEST_R2_TARGET` ke `<account-id>/<nama-bucket-uji>`.
   `BACKUP_TEST_R2_ENDPOINT` opsional untuk bucket default. Bucket regional
   memerlukan origin R2 yang sesuai dan identitas
   `<account-id>/<eu|fedramp|us>/<nama-bucket-uji>`.
4. Buat Object Lifecycle Rule untuk prefix `drills/` dengan masa simpan yang
   disetujui pemilik data. Aktifkan pula pembersihan multipart upload yang
   belum selesai. Drill gagal dapat menyisakan objek terisolasi untuk diperiksa
   hingga aturan lifecycle membersihkannya.
5. Jalankan `pnpm backup:verify-config`. Saat uji diaktifkan, Recovery, verifier,
   dan worker menggunakan pemeriksaan yang sama. Token uji harus bisa melakukan
   listing pada bucket uji dan menerima HTTP 403 ketika mencoba listing kedua
   bucket operasional. Pemeriksaan ini hanya membuktikan izin listing. Verifikasi
   cakupan token **Object Read & Write** di Cloudflare sebelum menjalankan drill
   sintetis untuk membuktikan akses tulis dan baca kembali. [Cakupan token R2](https://developers.cloudflare.com/r2/api/tokens/)

Worker hanya memakai storage R2 dari konfigurasi sumber `R2_*` untuk
pencadangan dokumen. Tabel dokumen dipakai untuk memeriksa referensi. Listing
ringkasan Cloudflare dapat berbeda dari listing langsung. Untuk membuktikan
identitas artefak lama, bandingkan checksum plaintext dari manifest
terenkripsi yang telah diverifikasi dengan checksum objek sumber yang relevan.

Sistem lengkap menggabungkan hasil kedua komponen pada satu permintaan.
Capture database dan R2 berjalan pada waktu berbeda. Kesesuaian referensi
diperiksa pada database hasil restore, tanpa menjalankan aplikasi, cron,
email, WhatsApp, webhook, atau pengiriman notifikasi pasien di target tersebut.

### Pemeriksaan operasional

Atur `APP_ENV` ke `development`, `staging`, atau `production` pada worker.
Worker memakai metadata tersebut untuk backup baru. Nama branch Neon tidak
menentukan lingkungan. Kunci lama dipertahankan di `BACKUP_ENCRYPTION_KEYS`
selama artefak terkait masih disimpan.

Jalankan worker kontinu dengan `pnpm backup:worker`. Gunakan pemicu cron
terpisah untuk `/api/cron/backup-scheduler` dan simpan `CRON_SECRET` dalam
secret manager. Ukur selang jadwal, keterlambatan cron, antrean, dan durasi
dump, upload, serta verifikasi. Jadwal setiap enam jam sudah menghabiskan
seluruh anggaran RPO enam jam sebelum memperhitungkan keterlambatan.
Pantau heartbeat dan waktu setiap tahap dari data operasi sebelum menyatakan
RPO atau RTO terpenuhi.

Rujukan penyedia [token R2 dengan cakupan bucket](https://developers.cloudflare.com/r2/api/tokens/)
dan [restore PostgreSQL 18](https://www.postgresql.org/docs/18/app-pgrestore.html).

## 7. Pemulihan produksi

`BACKUP_RECOVERY_APPROVAL_POLICY=DUAL_APPROVAL` adalah default. Catat backup
sumber, identitas target cutover dari runbook, dampak, dan alasan. Super Admin
lain harus meninjau permintaan. Permintaan lama tanpa identitas target dapat
ditarik oleh pemohon. Persetujuan tersebut mencatat persetujuan administratif,
sementara cutover tetap mengikuti runbook dan langkah verifikasi operasional.

Pemohon dapat membuka **Pemulihan → Riwayat recovery → Tarik permintaan**,
mengisi alasan minimal sepuluh karakter, dan mengonfirmasi. Hanya permintaan
produksi yang masih menunggu persetujuan dapat ditarik. Status dan audit
disimpan dalam transaksi yang sama.

Mode darurat admin tunggal dinonaktifkan. Nilai konfigurasi lain memblokir
pengajuan dan persetujuan produksi. MFA pada login staf belum memberikan
bukti re-autentikasi yang terikat ke ID permintaan, backup, dan target serta
dapat dikonsumsi sekali dengan kedaluwarsa. Sebelum mengaktifkan mode darurat,
pemilik harus menyetujui kebijakan, mekanisme step-up kuat, konfirmasi target
dan dampak, backup pengaman, maintenance window, prosedur rollback, audit,
serta notifikasi aktivasi. Terapkan melalui persetujuan kebijakan terpisah.

## 8. Deployment checklist

- [ ] Migration diterapkan (`pnpm db:migrate`).
- [ ] `BACKUP_R2_*` terverifikasi (`pnpm backup:verify-config`).
- [ ] `R2_*` dokumen tetap berfungsi.
- [ ] Key enkripsi tersimpan di secret manager + salinan recovery offline.
- [ ] `DIRECT_URL` unpooled, bukan `-pooler`.
- [ ] `pg_dump`, `pg_restore`, dan `psql` tersedia di worker.
- [ ] Worker berjalan dan heartbeat muncul.
- [ ] Cron scheduler memanggil endpoint dan heartbeat muncul.
- [ ] Manual backup menghasilkan backup VERIFIED.
- [ ] Test restore terisolasi berhasil.
- [ ] Retention dry-run diverifikasi.
- [ ] Download 60 detik diuji.
- [ ] Audit log dan notifikasi diperiksa.
- [ ] Runbook DR diuji tanpa dashboard.
- [ ] Approval/owner insiden ditetapkan.
