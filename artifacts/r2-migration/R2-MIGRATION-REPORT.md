# Laporan Audit, Konfigurasi, dan Keputusan Data Cloudflare R2

**Proyek:** Hafta Fisioterapi
**Tanggal:** 12 Desember 2026
**Bucket target:** `haftafisio-documents`
**Status keseluruhan:** **PARTIAL — konfigurasi & bucket target PASS; bucket baru sengaja kosong; cutover production belum dilakukan**

> Tidak ada data pasien yang digunakan, dikirim, atau dicetak dalam pengujian ini.
> Semua berkas uji adalah data sintetis di bawah prefix `_system-checks/` dan sudah dihapus.
> Tidak ada deployment production, cutover, atau penghapusan bucket/objek lama yang dilakukan.

## 1. Ringkasan eksekutif

- Integrasi R2 existing hanya ada satu: `lib/storage/r2.ts` memakai `aws4fetch`
  (SigV4, `service: s3`, `region: auto`). Tidak ada S3 client kedua.
- Bucket target `haftafisio-documents` **berhasil terhubung** dengan konfigurasi
  environment saat ini. Bucket dapat dibaca, ditulis, diunduh, dan dihapus
  (objek sintetis).
- Seluruh 16 pemeriksaan sintetis **PASS**; 1 pemeriksaan CORS **N/A** karena
  browser tidak pernah memanggil R2 secara langsung.
- Integritas SHA-256, metadata, penolakan akses publik, presigned URL valid,
  dan penolakan presigned URL kedaluwarsa semuanya terverifikasi.
- **Tidak ada migrasi data.** Pemilik proyek memutuskan bucket baru
  **dikosongkan**; objek dari bucket lama tidak disalin. Bucket lama tidak
  dihapus dan tidak diubah.
- Karena bucket baru kosong, dokumen lama yang masih direferensikan database
  production tidak akan tersedia. Verifikasi referensi production wajib
  menunjukkan 0 referensi, atau referensi lama harus diarsipkan melalui
  prosedur yang disetujui.
- **Cutover production belum dilakukan.** Environment Vercel production tidak
  diakses/diubah. Ini memerlukan persetujuan eksplisit pemilik proyek.
- Lint, typecheck, 193 test, dan production build lulus (exit code 0).

## 2. Lingkup dan environment

| Item | Nilai |
|---|---|
| Repository | `/Users/mac/Documents/CODE/cln-haftateraphys` |
| Branch | `develop` |
| Bucket target terverifikasi | `haftafisio-documents` |
| Region | `auto` |
| Endpoint | diturunkan dari Account ID (mode `account-derived`) |
| Bucket publik | Tidak (probe tanpa signature tidak mengembalikan objek) |
| Objek di bucket target saat audit | 0 (sengaja kosong) |
| Referensi dokumen di database terkonfigurasi | 0 |
| Data dari bucket lama | Tidak dimigrasikan (keputusan pemilik) |
| Bucket lama | Tidak dihapus, tidak diubah |
| Vercel production | Tidak diakses |

Catatan: database yang terhubung pada environment lokal berisi 0 referensi
dokumen. Karena itu hasil verifikasi referensi **bukan bukti** untuk database
production. Verifikasi production harus dijalankan terpisah dengan persetujuan.

## 3. Arsitektur R2 existing

```text
Upload
  components/dashboard/documents/documents-manager.tsx
    └─ server/actions/documents.ts :: uploadDocument()
         ├─ requireSession + DOCUMENT_UPLOAD
         ├─ validasi pasien + assignment terapis
         ├─ uploadObject() ..................... lib/storage/r2.ts
         └─ insert patient_documents (+ checksum SHA-256)

Download / preview
  app/api/documents/[documentId]/route.ts
    ├─ getDocumentForDownload() ............... server/queries/documents.ts
    │    ├─ permission per role
    │    ├─ pasien: kepemilikan + patient_visible
    │    └─ terapis: assignment aktif
    └─ getObject() → stream response .......... lib/storage/r2.ts

Lampiran PDF rekam medis
  server/queries/record-attachments.ts
    └─ getObject() → data URL untuk @react-pdf/renderer
```

Fakta yang diverifikasi dari source:

- Object key: `patients/<patientId>/<uuid>.<ext>`; dibuat server-side.
- Tidak ada URL publik, `r2.dev`, atau custom domain di source.
- Tidak ada presigned URL yang disimpan atau dipakai aplikasi.
- Unduhan memakai endpoint terproteksi dan `Cache-Control: no-store`.
- Bucket privat; seluruh akses memakai kredensial server.
- `patient_documents.storage_key` adalah referensi permanen; URL tidak disimpan.

## 4. Environment variables

Nilai tidak dicetak. Nama existing dipertahankan.

| Variabel | Wajib | Scope | Keterangan |
|---|---|---|---|
| `R2_ACCOUNT_ID` | Ya | server | Account ID akun baru |
| `R2_ACCESS_KEY_ID` | Ya | server | Access key token R2 |
| `R2_SECRET_ACCESS_KEY` | Ya | server | Secret token R2 |
| `R2_BUCKET_NAME` | Ya | server | `haftafisio-documents` |
| `R2_ENDPOINT` | Tidak | server | Opsional; default `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
Tidak ada `NEXT_PUBLIC_R2_*`. Variabel migrasi `R2_SOURCE_*` tidak dipakai dan
tidak perlu diisi karena tidak ada migrasi data.

## 5. File terdampak

| File | Perubahan |
|---|---|
| `lib/storage/r2.ts` | Satu service R2; endpoint override; encode key; HEAD/list/iterate; metadata; operasi per-config |
| `lib/storage/r2-migration.ts` | Perencanaan copy non-destruktif, checksum SHA-256, verifikasi, redaksi error |
| `server/actions/documents.ts` | Simpan checksum upload; cleanup objek bila insert metadata gagal |
| `scripts/r2/verify.ts` | Uji live sintetis: PUT/HEAD/GET/SHA-256/public probe/presign/delete |
| `scripts/r2/migrate.ts` | Tooling opsional; tidak dijalankan pada keputusan ini |
| `scripts/r2/verify-references.ts` | Verifikasi `patient_documents.storage_key` (read-only) |
| `tests/storage/r2-migration.test.ts` | 14 test unit untuk encoding, XML, keputusan copy, redaksi, checksum |
| `docs/R2-STORAGE-MIGRATION.md` | Runbook konfigurasi, keputusan tanpa migrasi, cutover, rollback |
| `docs/SECURITY.md` | Klarifikasi unduhan terproteksi / presigned short-lived |
| `docs/ARCHITECTURE.md` | Klarifikasi akses storage server-side |
| `docs/OPERATIONS.md` | Larangan lifecycle delete dokumen medis sebelum retensi disetujui |
| `.env.example` | Dokumentasi variabel R2; menandai bahwa migrasi tidak dipakai |
| `.gitignore` | Manifest migrasi & laporan referensi tidak masuk git |
| `package.json` | Script `r2:verify`, `r2:migrate`, `r2:verify-references` |

Perubahan user yang tidak terkait (password strength, design system, halaman
authentication) **tidak diubah** oleh pekerjaan ini.

## 6. Checklist konfigurasi Cloudflare

| Item | Status | Bukti |
|---|---|---|
| Bucket `haftafisio-documents` ada dan dapat diakses | PASS | ListObjectsV2 sukses |
| Region `auto` | PASS | Konfigurasi client + koneksi sukses |
| Endpoint sesuai Account ID baru | PASS | Mode `account-derived`, koneksi sukses |
| Token dapat Object Read & Write | PASS | PUT 200, GET 200, DELETE sukses |
| Bucket privat / objek tidak publik | PASS | GET tanpa signature HTTP 400 |
| Public development URL tidak dipakai aplikasi | PASS | 0 referensi `r2.dev`/public URL di source |
| Token dibatasi hanya ke bucket ini | NOT TESTED | Perlu attestation di dashboard Cloudflare |
| Public access dimatikan di dashboard | NOT TESTED | Perlu verifikasi dashboard |
| Object versioning | NOT TESTED | Perlu verifikasi dashboard |
| Lifecycle delete dokumen medis | N/A | Tidak ada rule; retensi belum disetujui |
| CORS | N/A | Tidak ada request browser langsung ke R2 |
| Presigned URL | N/A | Aplikasi memakai endpoint server terproteksi |

## 7. Checklist konfigurasi Vercel

| Item | Status | Keterangan |
|---|---|---|
| `R2_ACCOUNT_ID` production | BLOCKED | Vercel tidak diakses |
| `R2_ACCESS_KEY_ID` production | BLOCKED | Vercel tidak diakses |
| `R2_SECRET_ACCESS_KEY` production | BLOCKED | Vercel tidak diakses |
| `R2_BUCKET_NAME=haftafisio-documents` | BLOCKED | Vercel tidak diakses |
| Nilai terpisah development/preview/production | BLOCKED | Perlu konfigurasi pemilik |
| Tidak ada `NEXT_PUBLIC_*` untuk R2 | PASS | 0 variabel publik di source |
| Redeploy setelah perubahan env | BLOCKED | Belum ada cutover |
| Verifikasi `/dashboard/settings` | BLOCKED | Butuh sesi production |

## 8. Keputusan data: bucket baru kosong

**Keputusan pemilik:** tidak ada objek yang diambil dari bucket lama. Bucket
`haftafisio-documents` sengaja dibiarkan kosong dan akan mulai diisi hanya oleh
upload baru setelah aplikasi diarahkan ke akun baru.

Konsekuensi:

- Dokumen lama yang masih direferensikan `patient_documents.storage_key` tidak
  akan tersedia di bucket baru. Jika database production memiliki referensi
  lama, unduhan akan gagal.
- Bukti pada environment kerja: 0 referensi dokumen, 0 objek target. Ini bukan
  bukti untuk database production.
- Sebelum cutover, jalankan:
  ```bash
  pnpm r2:verify-references -- --confirm
  ```
  Target hasil: 0 referensi rusak. Jika ada referensi lama, putuskan apakah
  dokumen diarsipkan (soft archive) atau dibiarkan tidak dapat diunduh; jangan
  hard delete data klinis.
- Bucket lama tidak dihapus dan tidak diubah. Jangan menghapusnya tanpa
  persetujuan baru.
- Script `scripts/r2/migrate.ts` dan variabel `R2_SOURCE_*` tetap tersedia
  sebagai tooling opsional, tetapi **tidak dijalankan** pada keputusan ini.

## 9. Cutover dan rollback

### Cutover

1. Pastikan database production tidak memiliki referensi dokumen yang
   mengharapkan objek dari bucket lama.
2. Ganti environment production Vercel ke akun/bucket baru.
3. Redeploy.
4. `pnpm r2:verify -- --write --presign`
5. `pnpm r2:verify-references -- --confirm`
6. Uji manual sintetis: upload, pratinjau PNG/PDF, unduh, arsip.
7. Uji role: ADMIN, THERAPIST assigned/unassigned, USER owned/non-owned/internal.
8. Pantau error rate.

### Rollback

1. Kembalikan `R2_*` production ke akun/bucket lama.
2. Redeploy.
3. `pnpm r2:verify -- --write` pada bucket lama.
4. `pnpm r2:verify-references -- --confirm`.

Bucket lama tidak dihapus dan objek lama tidak diubah. Karena tidak ada
migrasi, rollback ke bucket lama tidak akan menampilkan dokumen yang diunggah
setelah cutover. Jangan menghapus bucket baru. Rollback live belum diuji sampai
environment production diakses dan disetujui — status **BLOCKED**.

## 10. Audit keamanan

| Area | Hasil | Status |
|---|---|---|
| Autentikasi upload | `requireSession` + `DOCUMENT_UPLOAD` | PASS |
| Scope terapis | Assignment aktif wajib | PASS |
| Scope pasien | Kepemilikan + `patient_visible` | PASS |
| IDOR unduhan | Dokumen diambil per ID, bukan key dari client | PASS |
| Cross-patient access | Test otorisasi lulus | PASS |
| Bucket publik | Probe tanpa signature HTTP 400; 0 public URL | PASS |
| Presigned URL valid | HTTP 200 (diagnostik 60 detik) | PASS |
| Presigned URL kedaluwarsa | HTTP 403 | PASS |
| Presigned URL di DB | Tidak ada | N/A |
| Credential di client bundle | 0 kemunculan untuk account ID/access key/secret | PASS |
| Credential hardcoded di source | 0 kemunculan | PASS |
| Duplicate storage service | 1 `AwsClient`, 1 modul storage | PASS |
| CORS | Tidak ada akses browser langsung | N/A |
| Logging | Error hanya status HTTP; script meredaksi endpoint/key | PASS |
| Lifecycle delete otomatis | Tidak ada | PASS |
| Object key | UUID acak, bukan nama file asli | PASS |

Residual risk:

- MIME masih memakai `file.type` dari browser (dibatasi allowlist PDF/JPEG/
  PNG/WEBP). Magic-byte validation belum ada; peningkatan terpisah.
- Upload sukses lalu proses crash sebelum insert metadata dapat meninggalkan
  objek yatim. Cleanup best-effort sudah ditambahkan untuk error normal.
- Scope token Cloudflare dan setting public/versioning hanya bisa dipastikan
  lewat dashboard (bukan repository).

## 11. Pengujian fungsional dan regresi

| Perintah | Hasil | Status |
|---|---|---|
| `pnpm lint` | exit 0, tanpa error | PASS |
| `pnpm typecheck` | exit 0 | PASS |
| `pnpm test` | 22 file, 193 test lulus | PASS |
| `pnpm build` | exit 0 (isolated copy; dev server user tidak dihentikan) | PASS |
| `pnpm r2:verify -- --write --presign` | 16 PASS, 1 N/A | PASS |
| `pnpm r2:verify-references -- --confirm` | 0 referensi, 0 gagal | PASS |
| Migrasi bucket lama | Tidak dijalankan — keputusan pemilik | N/A |
| Client bundle secret scan | 0 kemunculan | PASS |
| Source secret scan | 0 kemunculan | PASS |

Bukti live R2:

- Upload PNG 68 byte → HTTP 200
- Upload PDF 193 byte → HTTP 200
- Metadata `Content-Type` dan `x-amz-meta-check` cocok
- SHA-256 download cocok (`5e3d382db4dd…`, `794abaa4f6f0…`)
- GET tanpa signature → HTTP 400
- Presigned valid 60 detik → HTTP 200
- Presigned kedaluwarsa → HTTP 403
- Delete → objek tidak ditemukan

Pengujian otorisasi mencakup 36 skenario pada `tests/authorization/clinical-scope.test.ts`,
termasuk pasien tidak dapat mengunduh dokumen pasien lain dan dokumen internal.

## 12. Screenshot pengujian sintetis

![Verifikasi R2 dengan data sintetis](evidence/live-r2-verification.png)

Screenshot dihasilkan dari `artifacts/r2-migration/live-verification.json`.
Tidak menampilkan credential, Account ID, atau data pasien.

## 13. Acceptance Criteria Traceability Matrix

| ID | Kriteria | Target | Status | Bukti / catatan |
|---|---|---|---|---|
| AC-R01 | Production bucket name | `haftafisio-documents` | PASS | Bucket terkonfigurasi & terhubung |
| AC-R02 | Koneksi dengan credentials baru | Berhasil | PASS | ListObjectsV2 + PUT/GET/DELETE sukses |
| AC-R03 | Upload file sintetis | 100% PASS | PASS | PNG & PDF HTTP 200 |
| AC-R04 | Download file sintetis | 100% PASS | PASS | SHA-256 cocok |
| AC-R05 | Preview file didukung | 100% PASS | PASS | Content-Type PNG/PDF benar; UI browser belum di-e2e |
| AC-R06 | Delete test object | 100% PASS | PASS | HEAD 404 setelah delete |
| AC-R07 | Presigned URL (bila dipakai) | 100% PASS | N/A | Aplikasi tidak memakai; diagnostik 200 |
| AC-R08 | Expired presigned ditolak | 100% | PASS | Diagnostik HTTP 403 |
| AC-R09 | Unauthorized access ditolak | 100% | PASS | Test otorisasi + API route |
| AC-R10 | Cross-patient access | 0 | PASS | 36 test scope klinis lulus |
| AC-R11 | Public exposure dokumen | 0 | PASS | Probe HTTP 400; 0 public URL |
| AC-R12 | Credential di client bundle | 0 | PASS | Scan `.next/static` + server: 0 |
| AC-R13 | Hardcoded production credentials | 0 | PASS | Scan source: 0 |
| AC-R14 | Duplicate storage service | 0 | PASS | Hanya 1 `AwsClient` |
| AC-R15 | Referensi dokumen rusak | 0 | BLOCKED | DB kerja 0/0; DB production belum diverifikasi. Bucket baru kosong. |
| AC-R16 | Objek hilang setelah migrasi | 0 | N/A | Tidak ada migrasi; bucket baru sengaja kosong |
| AC-R17 | Integritas file setelah migrasi | 0 mismatch | N/A | Tidak ada objek yang dimigrasikan |
| AC-R18 | Endpoint akun lama setelah cutover | 0 | BLOCKED | Cutover production belum dilakukan |
| AC-R19 | Regresi fitur dokumen | 0 | PASS | 193 test + build; UI e2e tidak dijalankan |
| AC-R20 | Regresi seluruh role | 0 | PASS | Test policy/otorisasi lulus |
| AC-R21 | Penghapusan production tanpa approval | 0 | PASS | Tidak ada delete production; script tanpa DELETE |
| AC-R22 | Rollback strategy | Terdokumentasi & terverifikasi | BLOCKED | Dokumen lengkap; drill production belum dilakukan |
| AC-R23 | Linting | Exit 0 | PASS | `pnpm lint` |
| AC-R24 | Type checking | Exit 0 | PASS | `pnpm typecheck` |
| AC-R25 | Related automated testing | 100% PASS | PASS | 193/193 |
| AC-R26 | Production build | Exit 0 | PASS | Isolated build `BUILD_EXIT=0` |

## 14. Unresolved issues

| # | Severity | Urgency | Isu | Status | Tindakan |
|---|---|---|---|---|---|
| 1 | Critical | High | Bucket baru kosong; dokumen lama di DB production (jika ada) tidak akan tersedia | BLOCKED | Verifikasi referensi production; putuskan soft archive/pengecualian |
| 2 | Critical | High | Cutover Vercel production belum dilakukan | BLOCKED | Perlu approval pemilik |
| 3 | High | High | Referensi dokumen database production belum diverifikasi | BLOCKED | Jalankan `r2:verify-references` di production |
| 4 | Medium | Medium | Rollback production belum diuji live | BLOCKED | Uji setelah environment production diakses |
| 5 | Medium | Low | MIME belum diverifikasi via magic bytes | OPEN | Peningkatan keamanan terpisah |
| 6 | Low | Low | Celah objek yatim bila proses crash setelah upload | OPEN | Cleanup best-effort sudah ada; pertimbangkan status pending |
| 7 | Low | Low | Scope token, public access, versioning dashboard belum diaudit | NOT TESTED | Attestation operator Cloudflare |

## 15. Approval yang diperlukan

Pekerjaan berikut **tidak** dijalankan dan memerlukan persetujuan eksplisit:

1. Cutover environment Vercel production ke akun/bucket baru.
2. Perubahan/penghapusan environment R2 lama di Vercel.
3. Penghapusan bucket lama (tidak disarankan sampai masa rollback selesai).
4. Aktivasi lifecycle/versioning yang memengaruhi retensi dokumen medis.
5. Keputusan soft archive/pengecualian jika database production masih memiliki
   referensi dokumen lama. Tidak ada migrasi data yang akan dijalankan.

## 16. Batasan laporan

- Identitas akun Cloudflare (baru vs lama) tidak dapat dibuktikan dari
  repository; laporan memverifikasi bahwa konfigurasi yang diberikan terhubung
  ke bucket `haftafisio-documents`.
- Dashboard Cloudflare dan Vercel tidak diakses.
- Database production tidak diakses; hasil referensi 0/0 berasal dari database
  yang terhubung pada environment kerja.
- Pengujian UI browser untuk pratinjau/unduh dengan sesi login tidak dijalankan;
  verifikasi dilakukan pada kontrak storage/API dan test otorisasi otomatis.

**Kesimpulan:** fondasi R2 baru, keamanan akses, integritas objek sintetis, dan
kualitas kode sudah terverifikasi. Bucket baru sengaja kosong dan tidak ada
migrasi data. Pekerjaan **belum selesai** sampai referensi dokumen production
diverifikasi, cutover production disetujui, dan rollback drill diuji. Bucket
lama tetap utuh sebagai arsip/rollback.
