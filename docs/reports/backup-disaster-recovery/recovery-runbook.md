# Hafta Disaster Recovery Runbook

> Status: **canonical runbook**. Last exercised end-to-end: **not yet** (blocked by
> missing isolated target and worker infrastructure). Do not mark production ready
> until this runbook has been executed and evidenced.

## 0. Prerequisites (keep offline)

- Salinan `BACKUP_ENCRYPTION_KEY` + key id lama/aktif di dua lokasi aman terpisah.
- Kredensial R2 backup read (bukan write) untuk operator darurat.
- Akses Neon project/branch dan kredensial database target.
- PostgreSQL client tools (`pg_restore`) versi kompatibel.
- Repo ini pada commit yang sesuai + `pnpm install` (tanpa perlu aplikasi hidup).
- Kontak incident owner dan approver.

Verifikasi tanpa membuka aplikasi:

```bash
pnpm backup:verify-config
```

## 1. Skenario: Hafta tidak dapat dibuka / Superadmin tidak dapat login

1. Jangan menghapus database atau bucket.
2. Cek status Neon dan Cloudflare di dashboard penyedia.
3. Jika aplikasi/DB rusak, lanjut ke skenario restore database.
4. Jika hanya auth yang rusak, jangan restore database produksi secara penuh;
   gunakan akses operator/provider dan perbaiki auth, lalu audit.

## 2. Skenario: primary database rusak / data korup

### 2.1 Tentukan recovery point

1. Buka katalog dari bucket backup (tidak butuh aplikasi):

```bash
pnpm backup:catalog
# atau
pnpm backup:catalog -- --json > /tmp/hafta-catalog.json
```

2. Pilih `reference` dengan `signatureValid: true`, tipe `DATABASE`/`FULL_SYSTEM`,
   `recoveryPointAt` terbaru yang masih memenuhi RPO.
3. Catat reference, recovery point, checksum, key id.

### 2.2 Siapkan target baru

- Buat Neon branch/database **baru** (jangan menimpa production sebagai default).
- Buat role yang dapat restore schema.
- Jangan arahkan aplikasi produksi ke target sebelum verifikasi + approval.

### 2.3 Decrypt + validasi arsip (dry-run)

```bash
export BACKUP_R2_ACCOUNT_ID=...
export BACKUP_R2_ACCESS_KEY_ID=...
export BACKUP_R2_SECRET_ACCESS_KEY=...
export BACKUP_R2_BUCKET_NAME=haftafisio-backups
export BACKUP_ENCRYPTION_KEY=...
export BACKUP_ENCRYPTION_KEY_ID=...

pnpm backup:restore -- --reference BKP-YYYYMMDD-XXXXXX --decrypt-to ./restore.dump
```

Perintah ini:

- menemukan manifest, memverifikasi HMAC signature;
- mengunduh arsip terenkripsi dan memverifikasi checksum;
- mendekripsi dan memverifikasi checksum plaintext;
- menjalankan `pg_restore --list` untuk memastikan arsip dapat dibaca.

Jika signature/checksum gagal: **berhenti**. Coba recovery point lain; jangan
melewati verifikasi.

### 2.4 Restore ke target terisolasi

```bash
export BACKUP_TEST_RESTORE_ENABLED=true
pnpm backup:restore -- \
  --reference BKP-YYYYMMDD-XXXXXX \
  --target 'postgresql://user:pass@isolated-host/db?sslmode=require' \
  --execute
```

Guard menolak target yang host/port/database-nya sama dengan database aplikasi.

### 2.5 Verifikasi target

Wajib sebelum cutover:

- `SELECT count(*)` tabel kritis: `users`, `patients`, `patient_documents`,
  `appointments`, `therapy_progress_records`, `audit_logs`.
- Foreign key dan unique constraint valid (`pg_constraint`).
- Sequence tidak berada di belakang max(id).
- Login staff pada salinan (environment terpisah, tanpa email/webhook keluar).
- Upload/download dokumen pada salinan (isolated bucket/prefix).
- Cek referensi `patient_documents.storage_key` ada pada backup dokumen/full system.
- Smoke test fitur kritis (login, pasien, appointment, rekam medis, dokumen).
- **Matikan** email, WhatsApp, cron, webhook, dan notifikasi eksternal pada salinan.

### 2.6 Cutover (butuh approval)

1. Maintenance window / mode pemeliharaan.
2. Safety backup sebelum perubahan (bila memungkinkan).
3. Dua approver (atau compensating control tertulis bila hanya satu Superadmin).
4. Update `DATABASE_URL`/`DIRECT_URL` ke target yang sudah diverifikasi.
5. Jalankan migrasi yang diperlukan.
6. Smoke test production.
7. Catat waktu cutover, recovery point, dan hasil.
8. Simpan database lama untuk rollback sampai verifikasi stabil.

### 2.7 Rollback

- Kembalikan environment variable ke database lama.
- Jangan menghapus target baru sampai rollback window berakhir.
- Audit keputusan rollback.

## 3. Skenario: dokumen hilang / bucket dokumen rusak

1. Pilih backup `DOCUMENTS` atau `FULL_SYSTEM` terverifikasi.
2. Manifest berisi mapping `sourceKey → backupKey`, checksum, ukuran, content type.
3. Dekripsi objek dengan key id pada manifest, verifikasi SHA-256.
4. Upload ke bucket/prefix target yang terisolasi terlebih dahulu.
5. Bandingkan inventaris dengan `patient_documents.storage_key`.
6. Baru lakukan cutover bucket/prefix setelah verifikasi.

> Saat ini tidak ada CLI bulk document restore. Ini outstanding work P1. Jangan
> mengklaim pemulihan dokumen selesai tanpa verifikasi objek.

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
