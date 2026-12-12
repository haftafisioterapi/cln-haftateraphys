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

1. Cloudflare Dashboard → R2 → Create bucket: `haftafisio-backups`.
2. Pastikan **Private**; jangan aktifkan Public Development URL atau custom domain.
3. Buat API token R2 khusus dengan **Object Read & Write**, dibatasi hanya ke
   bucket `haftafisio-backups`.
4. Buat token kedua untuk bucket dokumen `haftafisio-documents` (jika belum ada),
   dibatasi hanya ke bucket tersebut. Token dokumen **tidak** boleh mengakses
   bucket backup.
5. Untuk backup dokumen, worker memakai token dokumen read (bucket source) dan
   token backup write. Pisahkan kredensial sesuai kemampuan R2.

```env
BACKUP_R2_ACCOUNT_ID=<account-id>
BACKUP_R2_ACCESS_KEY_ID=<backup-token-key>
BACKUP_R2_SECRET_ACCESS_KEY=<backup-token-secret>
BACKUP_R2_BUCKET_NAME=haftafisio-backups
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
Authorization: Bearer <CRON_SECRET atau BACKUP_WORKER_AUTH_SECRET>
```

Panggil setiap 15–60 menit dari cron eksternal (GitHub Actions, Cloudflare Cron,
uptime service, atau Vercel Cron bila paket mendukung frekuensi tersebut).
**Jangan** mengandalkan browser Superadmin.

Jadwal default dibuat nonaktif. Aktifkan dari tab **Jadwal Backup** setelah
meninjau worker, bucket, key, dan retensi. Waktu mengikuti `Asia/Jakarta` dan
disimpan UTC.

## 6. Test restore terisolasi

1. Buat Neon branch/database terpisah dari production.
2. Buat role yang dapat membuat schema/tabel pada target.
3. Set pada aplikasi uji dan worker yang memproses antrean lingkungan uji itu:

```env
BACKUP_TEST_RESTORE_ENABLED=true
BACKUP_TEST_DATABASE_URL=postgresql://<user>:<password>@<isolated-host>/<isolated-db>?sslmode=require
```

4. Gunakan endpoint langsung dari branch terisolasi dengan data sintetis. Guard
   worker menolak target dengan host/port/database yang sama, termasuk jika
   aplikasi memakai alias pooler Neon untuk host tersebut.
5. Jalankan test restore dari UI. Worker akan:
   - menolak backup non-VERIFIED;
   - download + decrypt + `pg_restore --list`;
   - restore ke target terisolasi;
   - memeriksa tabel kritis, foreign key, sequence, jumlah user;
   - mencatat hasil di `backup_restores` dan audit.
6. Hapus branch/database uji setelah drill sesuai kebijakan.

## 7. Production recovery

Tidak ada one-click production restore. Alur:

request → validasi eligibility → approval Superadmin kedua → maintenance window →
safety backup → restore ke target baru → verifikasi → cutover approval → cutover →
post-verification.

Jika hanya ada satu Superadmin, jangan hapus syarat approval secara diam-diam.
Gunakan compensating control tertulis dan emergency procedure (lihat runbook).

## 8. Deployment checklist

- [ ] Migration diterapkan (`pnpm db:migrate`).
- [ ] `BACKUP_R2_*` terverifikasi (`pnpm backup:verify-config`).
- [ ] `R2_*` dokumen tetap berfungsi.
- [ ] Key enkripsi tersimpan di secret manager + salinan recovery offline.
- [ ] `DIRECT_URL` unpooled, bukan `-pooler`.
- [ ] `pg_dump`/`pg_restore` tersedia di worker.
- [ ] Worker berjalan dan heartbeat muncul.
- [ ] Cron scheduler memanggil endpoint dan heartbeat muncul.
- [ ] Manual backup menghasilkan backup VERIFIED.
- [ ] Test restore terisolasi berhasil.
- [ ] Retention dry-run diverifikasi.
- [ ] Download 60 detik diuji.
- [ ] Audit log dan notifikasi diperiksa.
- [ ] Runbook DR diuji tanpa dashboard.
- [ ] Approval/owner insiden ditetapkan.
