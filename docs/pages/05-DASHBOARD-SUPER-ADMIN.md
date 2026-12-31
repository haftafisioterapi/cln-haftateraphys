---
title: Hafta Fisioterapi SUPER_ADMIN Dashboard Specification
version: 0.3.0
status: implementation-ready
last_updated: 2026-08-12
source_of_truth_for:
  - super-admin-dashboard
  - account-administration
  - role-permission-management
  - audit-viewer
  - system-settings
---

# SUPER_ADMIN Dashboard Specification

> **UI implementation contract:** read `docs/DESIGN-REFERENCES.md`, `docs/DESIGN-SYSTEM.md`, and `docs/MOBILE-FIRST-STRATEGY.md`. Build and pass the mobile version first; desktop enhancement is not allowed before Mobile Gate passes.

## 1. Principle

SUPER_ADMIN is system governance role, not automatically a clinical omniscient role.

```text
SUPER_ADMIN != unrestricted clinical access
```

Clinical read/write still requires explicit clinical permission and resource policy.

## 2. Information architecture

```text
/dashboard
/dashboard/users
/dashboard/users/[userId]
/dashboard/staff
/dashboard/staff/[staffId]          optional
/dashboard/roles
/dashboard/audit-logs
/dashboard/settings
/dashboard/backup-recovery
/dashboard/account/security
```

Patient clinical navigation should not appear unless explicit permission is granted.

## 3. Dashboard home

Operational/security summary candidates:

- accounts requiring action;
- staff verification/invite state;
- recent role/permission changes;
- security alerts that product actually implements;
- recent audit activity summary;
- system configuration status.

Avoid exposing aggregate clinical information merely because role is SUPER_ADMIN.

## 4. User management

### Route

```text
/dashboard/users
```

### Safe list fields

- display name;
- email;
- role;
- account status;
- verification status;
- created date;
- last login timestamp if privacy/security policy permits.

### Actions

- view account;
- suspend;
- reactivate;
- resend invite/verification if supported;
- revoke sessions;
- assign approved role;
- archive/deactivate according to auth model.

### Prohibited

- reading password hash;
- resetting password to known plaintext;
- showing auth secrets;
- silent role elevation without audit.

## 5. Staff management

### Purpose

Manage staff identity/subtype, account state, and operational permissions.

Candidate fields:

- user/account link;
- staff subtype `THERAPIST | STAFF`;
- active status;
- verified credential metadata only if product needs it;
- public profile visibility;
- therapist display profile fields;
- permission profile / role link.

Clinical privileges must be explicit.

## 6. Role & permission management

### Route

```text
/dashboard/roles
```

### Baseline model

Roles locked at top-level:

```text
SUPER_ADMIN
ADMIN
USER
```

Fine-grained permission mapping can be managed separately.

### Requirements

- permission changes audited;
- prevent accidental removal of last recoverable SUPER_ADMIN if relevant;
- dangerous permission combinations highlighted;
- no role assignment by ordinary ADMIN;
- changes take effect on next authorization request/session policy according to implementation;
- server rejects unknown permission keys.

### Confirmation

High-risk actions require explicit confirmation with impact summary.

## 7. Audit log viewer

### Route

```text
/dashboard/audit-logs
```

### Read-only

Normal UI must not offer edit/delete.

### Filters

- actor;
- action type;
- resource type;
- date range;
- success/failure if logged;
- account/security category.

### Display fields

- timestamp;
- actor safe identity;
- action;
- target/resource reference;
- result;
- safe metadata.

### Sensitive data minimization

Do not log/display full complaint, clinical narrative, password, token, cookie, document body, or secret.

### Export

Audit export is separate privileged capability if ever enabled.

## 8. System settings

### Route

```text
/dashboard/settings
```

Only settings that actually exist should be shown.

Candidate categories:

- clinic public contact configuration;
- feature flags;
- patient registration policy;
- default visibility policies;
- allowed upload limits/types;
- security policy display;
- public profile settings.

Secrets must not be stored/exposed through ordinary settings page unless a dedicated secure secret-management workflow exists.

## 9. Account security

SUPER_ADMIN should have strongest protection:

- MFA mandatory before production;
- session revoke;
- recent security activity if supported;
- re-authentication for high-risk actions where feasible;
- no shared accounts.

## 10. Clinical access gate

If SUPER_ADMIN tries to open patient clinical resource without explicit permission:

```text
403 / safe Not Found according to disclosure policy
```

UI hiding is not sufficient.

If clinical permission is granted, all patient scoping and audit rules still apply.

## 11. High-risk action examples

Require strong confirmation and audit:

- promote user to SUPER_ADMIN;
- change role;
- manage permissions;
- suspend staff;
- revoke all sessions;
- change registration policy;
- enable bulk export;
- alter security-sensitive configuration.

## 12. Dashboard components candidate

```text
components/dashboard/admin/
├── UserManagementTable.tsx
├── AccountStatusBadge.tsx
├── UserActionMenu.tsx
├── StaffManagementTable.tsx
├── PermissionMatrixEditor.tsx
├── RoleChangeDialog.tsx
├── AuditLogTable.tsx
├── AuditLogFilters.tsx
└── SystemSettingsForm.tsx
```

Permission matrix editor must not become source-of-truth on client; server validates every change.

## 13. Acceptance criteria

- [ ] SUPER_ADMIN can manage account status safely;
- [ ] role/permission changes server-validated and audited;
- [ ] normal audit logs cannot be edited/deleted;
- [ ] MFA required/production gate documented;
- [ ] SUPER_ADMIN without clinical permission cannot access clinical records;
- [ ] no secret/password/hash exposed;
- [ ] dangerous actions use confirmation;
- [ ] permission changes reflected by server authorization;
- [ ] tests cover attempted self/other privilege escalation edge cases.


## 14. Implementation notes (2026-11-06)

Status aktual yang sudah berjalan:

- daftar pengguna dengan search server-side, pagination, dan page size;
- status akun `ACTIVE` / `SUSPENDED`;
- suspend/reactivate dengan konfirmasi, audit, dan pencabutan sesi aktif;
- role assignment oleh `SUPER_ADMIN`;
- audit viewer read-only.

Belum termasuk v1:

- `PermissionMatrixEditor` / UI permission management (permission masih code-defined di `lib/permissions/roles.ts`);
- status `INVITED` / `DISABLED`;
- resend verification/invite;
- UI daftar & revoke sesi terpisah (revoke saat ini terjadi lewat suspend);
- clinical access untuk `SUPER_ADMIN` diberikan eksplisit per grant, bukan otomatis.

Catatan acceptance:

- `SUPER_ADMIN without clinical permission cannot access clinical records` sudah ditegakkan pada permission check dan navigasi; route klinis direct-URL diarahkan kembali ke dashboard.
- `permission changes reflected by server authorization` berlaku untuk perubahan kode role matrix; belum ada editor runtime.

## 11. Backup & Recovery

Route: `/dashboard/backup-recovery` (SUPER_ADMIN, permission `backup:view`).

Di Vercel Production, `GET /api/backup/direct-database-diagnostic` tersedia untuk
`SUPER_ADMIN` dengan `backup:audit:view`. Respons hanya memuat kategori status dan
nama variabel yang dipilih. Endpoint tidak menjalankan pemeriksaan koneksi.

Tab: Ringkasan, Riwayat Backup, Jadwal Backup, Pemulihan, Log Aktivitas.

Prinsip:

- status health/verified hanya tampil bila ada evidence aktual;
- backup berjalan sebagai job persistent, bukan bergantung browser;
- filter tanggal riwayat mengikuti hari kalender Asia/Jakarta (WIB);
- switch menampilkan pilihan saat konfirmasi dan penyimpanan. Status dan waktu
  berikutnya mengikuti hasil penyimpanan server. Pembatalan dialog atau kegagalan
  menyimpan mengembalikan pilihan sebelumnya;
- pengaturan retensi ada di tab Jadwal Backup. Simpan kebijakan dengan
  konfirmasi `RETENSI`. Pratinjau menilai kebijakan tersimpan tanpa menghapus
  objek. Eksekusi memerlukan konfirmasi `HAPUS` dan evaluasi ulang oleh worker;
- status eksekusi dan integritas ditampilkan terpisah. Antrean menunjukkan
  permintaan tersimpan. Pembatalan aktif baru final setelah checkpoint worker;
- pengunduhan dan pemulihan menggunakan artefak backup selesai dan terverifikasi;
- uji database, dokumen, dan sistem lengkap memakai konfigurasi target terisolasi sesuai tipe;
- pemohon dapat menarik permintaan pemulihan produksi selama menunggu persetujuan;
- persetujuan produksi mensyaratkan Super Admin lain dan identitas target cutover;
- pemulihan produksi berjalan melalui prosedur cutover operasional;
- dokumen dan database dianggap highly sensitive;
- tidak ada data pasien, kredensial, signed URL, atau kunci pada UI/log.

Implementasi dan batasan aktual: lihat
`docs/reports/backup-disaster-recovery/implementation-report.md`.

## 15. Beranda — System Control Center (implemented)

Beranda `SUPER_ADMIN` adalah **System Control Center**, bukan dashboard klinis.
Komposisi ADMIN/THERAPIST/STAFF tidak berubah.

### 15.1 Composition contract

`app/dashboard/page.tsx` memilih komposisi per role:

```text
USER        -> PatientDashboard (existing)
SUPER_ADMIN -> SuperadminDashboardHome -> SuperadminControlCenter
ADMIN/THERAPIST/STAFF -> dashboard operasional existing (unchanged)
```

Shared shell, sidebar, top navigation, design tokens, dan product tour tetap
dipakai bersama. Tidak ada shell/sidebar/top navigation kedua.

### 15.2 Layout

Desktop (≥1280px): 4 summary card sejajar; dua kolom 8:4 —

| Kolom utama (8) | Kolom pendamping (4) |
|---|---|
| Infrastruktur & Integrasi | Perlu Ditindaklanjuti |
| Tren Aktivitas Sistem | Distribusi Pengguna |
| Aktivitas Sistem Terbaru | Backup & Recovery |

Ringkasan Operasional Klinik berada paling bawah (lebar penuh, overview
sekunder). Di bawah 1280px (tablet dan mobile) 4 summary card menjadi satu
baris scroller horizontal dengan snap dan tanpa grid — grid 4 kolom hanya aktif
pada ≥1280px. Pada pointer halus (jendela desktop yang dikecilkan) scroller
dilengkapi dua tombol panah di tepi kiri/kanan; tablet dan mobile tidak
menampilkan panah karena sudah bisa digeser dengan jari. Panel di bawahnya pada
tablet/mobile memakai urutan prioritas: antrean temuan → infrastruktur → tren →
distribusi → aktivitas → backup → ringkasan klinik.

### 15.3 Section & data source

| Section | Sumber kanonik | Permission |
|---|---|---|
| Status Sistem | health check DB/R2 + heartbeat backup | `user:list` + `audit:read` (guard halaman) |
| Total Pengguna | agregasi `users` ⟕ `profiles` | `user:list` |
| Keamanan Sistem | log audit 7 hari (role change, suspend, revoke) | `audit:read` |
| Backup Terakhir | `getBackupOverview()` existing | `backup:view` |
| Infrastruktur & Integrasi | pemeriksaan terbatas + konfigurasi | guard halaman |
| Perlu Ditindaklanjuti | `lib/observability/alert-policy.ts` | guard halaman |
| Distribusi Pengguna | agregasi role/status akun | `user:list` |
| Tren Aktivitas Sistem | agregasi `audit_logs` per hari (Asia/Jakarta) | `audit:read` |
| Aktivitas Sistem Terbaru | `audit_logs` (login digabung 6 jam) | `audit:read` |
| Backup & Recovery | `getBackupOverview()` + `backup_schedules` | `backup:view` |
| Ringkasan Operasional Klinik | `getDashboardStats()` + hitung sesi hari ini | `appointment:list` |

Seluruh data diagregasi server-side di
`server/queries/superadmin-dashboard.ts` (guard `assertSuperadminControlCenterRole`).

### 15.4 Status taxonomy

Satu taksonomi: `OPERATIONAL`, `DEGRADED`, `OUTAGE`, `MAINTENANCE`,
`NOT_CONFIGURED`, `UNKNOWN` (`lib/observability/status.ts`).

Status keseluruhan memakai bobot kritikalitas:

- `critical`: database, bucket dokumen, bucket backup;
- `important`: worker, scheduler, runtime aplikasi;
- `optional`: email transaksional, monitoring error.

Integrasi opsional yang gagal tidak boleh menjatuhkan status sistem menjadi
gangguan kritis, tetapi tetap tampil pada baris integrasi dan antrean temuan.

### 15.5 Health verification

- Database: dua sampel `select 1` (bounded), latensi hangat dipakai; >1,5 dtk =
  `DEGRADED`.
- Bucket dokumen: list maksimal 1 objek, dua sampel, cache 60 dtk (gagal 15 dtk).
  Tidak ada operasi tulis.
- Bucket backup + worker + scheduler: memakai `getBackupOverview()` (single
  source) dan heartbeat `app_settings`.
- Email: `GET https://api.resend.com/domains` read-only; tidak mengirim email.
  Telemetri pengiriman belum tersedia.
- Monitoring error: hanya kesiapan konfigurasi → `UNKNOWN` bila DSN ada.
- Runtime aplikasi: `OPERATIONAL` karena halaman ini dilayani proses tersebut.

### 15.6 Alert policy

Rule, ambang, dan severity terpusat di `lib/observability/alert-policy.ts`
(P0–P3). Alert berasal dari bukti aktual; tidak ada alert sintetis. Belum ada
penyimpanan acknowledgment/dismiss, sehingga status alert selalu `OPEN`
(membuka halaman tidak menyelesaikan alert).

### 15.7 Aktivitas

- Login berhasil berulang oleh aktor sama dalam 6 jam digabung pada ringkasan.
- Event sensitif (role change, suspend, revoke, backup/restore gagal, settings)
  tidak pernah digabung.
- Maksimal 5 aktivitas/kelompok; raw record tetap di `/dashboard/audit-logs`.
- Login gagal belum dicatat aplikasi → tidak ditampilkan sebagai nilai nol.

### 15.8 States

Setiap section membedakan: loading (skeleton `superadmin-dashboard`), success,
empty, unavailable/error (section-level), unknown, not configured, dan stale.
`0` hanya ditampilkan bila query berhasil; sumber yang tidak tersedia tampil
sebagai "Belum Dikonfigurasi"/"Belum Diketahui".

### 15.9 Performance & refresh

Tidak ada polling dari browser. Data dimuat server-side per navigasi, health
check di-cache 60 dtk per proses (kegagalan 15 dtk). Data statistik memakai
query agregasi tunggal; tidak ada N+1.

### 15.10 Known limitations (v1)

- belum ada penyimpanan alert acknowledgment/dismiss;
- belum ada sumber insiden keamanan terverifikasi dan telemetri login gagal;
- health cache bersifat per-instance (deployment multi-instance dapat melihat
  status berbeda hingga TTL berakhir);
- RTO hanya target, belum ada pengukuran drill aktual.

