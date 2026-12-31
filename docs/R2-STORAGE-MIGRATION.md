# Cloudflare R2 — Audit, Konfigurasi, dan Keputusan Data

Status: **konfigurasi + bucket target PASS; tidak ada migrasi data (keputusan pemilik)**
Versi: 1.0.0
Tanggal: 2026-12-12

Dokumen ini adalah kontrak operasional untuk mengganti akun Cloudflare R2
Hafta. Bucket production baru: **`haftafisio-documents`**. Tidak ada bucket,
service storage, atau konvensi object key kedua.

## 1. Arsitektur existing

Alur dokumen saat ini:

```text
Browser (dashboard)
  └─ Server Action uploadDocument()            server/actions/documents.ts
       ├─ validasi sesi + permission
       ├─ validasi pasien / assignment terapis
       ├─ uploadObject()                       lib/storage/r2.ts
       └─ insert patient_documents (metadata)

Browser (unduh / pratinjau)
  └─ GET /api/documents/[documentId]           app/api/documents/[id]/route.ts
       ├─ requireSession + permission + scope
       ├─ getDocumentForDownload()             server/queries/documents.ts
       └─ getObject() → stream response        lib/storage/r2.ts

PDF rekam medis
  └─ getRecordAttachmentImages()               server/queries/record-attachments.ts
       └─ getObject() → data URL untuk @react-pdf/renderer
```

Fakta penting:

- Hanya ada **satu** implementasi storage: `lib/storage/r2.ts` (`aws4fetch`,
  SigV4, `service: s3`, `region: auto`).
- Bucket **privat**. Tidak ada public development URL (`r2.dev`), custom domain,
  atau URL publik di source.
- Tidak ada presigned URL di aplikasi. Unduhan dan pratinjau melewati endpoint
  terproteksi yang memeriksa sesi, permission, kepemilikan pasien, assignment
  terapis, dan status `patient_visible`.
- Metadata disimpan di `patient_documents`; isi file tidak masuk PostgreSQL.
- Object key: `patients/<patientId>/<uuid>.<ext>` (dibuat server-side).
- Checksum SHA-256 sekarang disimpan saat upload untuk verifikasi integritas.
- Bila insert metadata gagal setelah upload, objek dibersihkan (best-effort)
  agar tidak menjadi objek yatim.

## 2. Environment variables

Nama existing dipertahankan. Nilai tidak boleh dicetak atau di-commit.

| Variabel | Wajib | Scope | Fungsi |
|---|---|---|---|
| `R2_ACCOUNT_ID` | Ya | server | Account ID Cloudflare akun baru |
| `R2_ACCESS_KEY_ID` | Ya | server | Access key token R2 akun baru |
| `R2_SECRET_ACCESS_KEY` | Ya | server | Secret token R2 akun baru |
| `R2_BUCKET_NAME` | Ya | server | `haftafisio-documents` |
| `R2_ENDPOINT` | Tidak | server | Override endpoint; default `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` |

**Keputusan pemilik:** tidak ada migrasi objek dari bucket lama. Bucket baru
sengaja dikosongkan. Variabel `R2_SOURCE_*` dan script migrasi tidak dipakai,
tidak perlu diisi di Vercel, dan tidak boleh dijalankan tanpa persetujuan baru.

Aturan:

- Tidak ada variabel `NEXT_PUBLIC_R2_*`. Semua server-only.
- Development, preview, testing, dan production memakai bucket/token terpisah.
  Jangan memakai kredensial production di preview.
- `.env`, `.env.local`, dan semua varian lokal diabaikan git.

## 3. Checklist konfigurasi Cloudflare (akun baru)

- [ ] Catat Account ID akun baru.
- [ ] Buat bucket `haftafisio-documents`, region **auto**.
- [ ] Matikan **Public Development URL** dan **Public Access**.
- [ ] Jangan pasang custom domain untuk bucket ini.
- [ ] Buat API token R2 dengan permission **Object Read & Write**.
- [ ] Batasi token hanya ke bucket `haftafisio-documents` (bukan seluruh account).
- [ ] Simpan token di password manager; jangan di repository/chat/log.
- [ ] Opsional yang disarankan: aktifkan Object Versioning.
- [ ] **Jangan** membuat lifecycle rule yang menghapus objek medis. Retensi
      belum disetujui. Lifecycle hanya boleh untuk noncurrent version setelah
      kebijakan retensi disetujui.
- [ ] CORS: tidak perlu dikonfigurasi untuk arsitektur sekarang karena semua
      request berasal dari server. Jangan menambahkan `*` tanpa kebutuhan.
- [ ] Catat metrik/usage bucket untuk monitoring biaya.

## 4. Checklist konfigurasi Vercel

- [ ] Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
      `R2_BUCKET_NAME=haftafisio-documents` untuk **Production**.
- [ ] Set nilai terpisah untuk **Preview** dan **Development** (bucket uji).
- [ ] Pastikan tipe environment tidak `NEXT_PUBLIC_*` dan tidak terekspos ke
      client bundle.
- [ ] Hapus nilai akun lama dari scope production **setelah** cutover disetujui.
- [ ] Redeploy production agar environment baru terbaca.
- [ ] Verifikasi `/dashboard/settings` menampilkan status R2 terkonfigurasi
      (hanya boolean, bukan credential).
- [ ] Jalankan `pnpm r2:verify -- --write` dari environment yang memakai
      credentials production.

## 5. Audit keamanan

| Area | Temuan | Status |
|---|---|---|
| Autentikasi upload | `requireSession` + `DOCUMENT_UPLOAD` | Aman |
| Scope terapis | Wajib assignment aktif pada pasien | Aman |
| Scope pasien | `patient_visible = 1` + kepemilikan via `patients.user_id` | Aman |
| IDOR unduhan | Dokumen dicek per `documentId`, bukan key dari client | Aman |
| Bucket publik | Tidak ada public URL; probe tanpa signature HTTP 400 | Terverifikasi |
| Presigned URL permanen | Tidak ada presigned URL; tidak disimpan di DB | N/A |
| Credential di client | Tidak ada `NEXT_PUBLIC_R2_*`; modul hanya diimpor server | Aman |
| Credential hardcoded | Tidak ada; hanya `process.env` | Aman |
| Logging data pasien | Error storage hanya memuat status HTTP; script meredaksi endpoint/key | Aman |
| CORS | Tidak ada akses browser langsung ke R2 | N/A |
| Lifecycle delete | Tidak ada rule otomatis | Aman |
| Object key | Randomized UUID, tidak memakai nama file asli | Aman |

Catatan residual:

- Tipe MIME masih mengandalkan `file.type` dari browser (dibatasi allowlist).
  Content sniffing (magic bytes) belum diterapkan; dicatat sebagai peningkatan
  keamanan terpisah agar perubahan tidak memperluas scope migrasi.
- Upload yang berhasil lalu proses crash sebelum insert metadata dapat
  meninggalkan objek yatim. Cleanup best-effort sudah ditambahkan untuk jalur
  error normal.

## 6. Keputusan data: tidak ada migrasi

Pemilik proyek memutuskan bucket baru **dikosongkan**. Tidak ada objek yang
disalin dari bucket lama, dan bucket lama tidak dihapus/diubah.

Konsekuensi yang harus disadari:

- Dokumen yang masih direferensikan `patient_documents.storage_key` di database
  production **tidak akan tersedia** di bucket baru. Jika database production
  masih memiliki referensi dokumen lama, unduhan akan gagal.
- Karena itu, sebelum cutover production, jalankan verifikasi referensi:
  ```bash
  pnpm r2:verify-references -- --confirm
  ```
  Hasil harus 0 referensi, atau referensi lama harus diarsipkan/dibersihkan
  melalui prosedur data yang disetujui. Jangan menghapus baris database secara
  hard delete.
- Bucket lama tetap disimpan sebagai arsip/rollback dan tidak boleh dihapus
  tanpa persetujuan.

Script `scripts/r2/migrate.ts` dan variabel `R2_SOURCE_*` tetap ada sebagai
tooling opsional, tetapi **tidak dijalankan** pada keputusan ini.

## 7. Cutover

1. Pastikan database production tidak memiliki referensi dokumen yang
   mengharapkan objek dari bucket lama (lihat §6).
2. Ganti environment production Vercel ke akun/bucket baru.
3. Redeploy.
4. Jalankan `pnpm r2:verify -- --write --presign` dari environment production.
5. Jalankan `pnpm r2:verify-references -- --confirm`.
6. Uji manual dengan data sintetis: upload, pratinjau gambar/PDF, unduh, arsip.
7. Uji role: ADMIN, THERAPIST (assigned dan unassigned), USER (owned,
   non-owned, internal).
8. Pantau error rate dan log.

## 8. Rollback

Bucket lama **tidak dihapus** dan objek lama **tidak diubah**, sehingga rollback
konfigurasi dapat dilakukan:

1. Kembalikan `R2_*` production ke akun/bucket lama.
2. Redeploy.
3. Jalankan `pnpm r2:verify -- --write` terhadap bucket lama.
4. Jalankan `pnpm r2:verify-references -- --confirm`.

Batas rollback: dokumen yang diunggah **setelah** cutover hanya ada di bucket
baru. Karena tidak ada migrasi, rollback ke bucket lama tidak akan menampilkan
dokumen baru tersebut. Jangan menghapus bucket baru. Rollback live belum diuji
sampai environment production diakses dan disetujui.

## 9. Perintah verifikasi

```bash
# Read-only: konfigurasi + izin baca bucket
pnpm r2:verify

# Uji sintetis penuh: upload, metadata, download, checksum, public probe, delete
pnpm r2:verify -- --write

# Termasuk presigned valid/kedaluwarsa (diagnostik; aplikasi tidak memakainya)
pnpm r2:verify -- --write --presign

# Referensi database → bucket (read-only)
pnpm r2:verify-references -- --confirm
```

Semua objek uji memakai prefix `_system-checks/` dan dihapus di akhir. Script
tidak pernah menyentuh key pasien.

## 10. Status verifikasi live

Lihat `artifacts/r2-migration/R2-MIGRATION-REPORT.md`.

Sudah PASS:

- koneksi ke bucket `haftafisio-documents`;
- upload, metadata, download, checksum, delete objek sintetis;
- penolakan akses publik dan presigned URL kedaluwarsa;
- lint, typecheck, test, dan production build.

Tidak dilakukan (keputusan pemilik):

- migrasi objek dari bucket lama — bucket baru sengaja kosong;
- penghapusan bucket/objek lama.

Masih BLOCKED:

- verifikasi referensi dokumen di database production (harus 0 atau
  diarsipkan dengan prosedur yang disetujui);
- cutover environment production Vercel;
- rollback drill di production.

Pekerjaan **belum boleh dinyatakan selesai** sampai cutover production
disetujui dan verifikasi referensi production menunjukkan 0 referensi rusak.
