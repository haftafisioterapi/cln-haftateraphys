# Evidence Index — Beranda Superadmin

Semua gambar dibuat melalui Playwright + Chrome terhadap aplikasi yang berjalan
(dev server untuk screenshot UI, production build untuk pengukuran performa).
Tidak ada screenshot yang dimanipulasi. E-mail dan nama aktor diblur sebelum
capture (`data-evidence-mask="actor"` + filter teks e-mail).

## Before (komposisi lama)

| ID | Route | Role | Browser | Viewport | State | AC | Catatan |
|---|---|---|---|---|---|---|---|
| B-01 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 | Success | AC-R01…R05 | Komposisi klinis: kalender terapi, KPI sesi/pasien, Buat Appointment, Tinjau Intake, login berulang |
| B-02 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 (viewport) | Success | AC-R02 | Kalender mengambil area utama |
| B-03 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 390×844 | Success | AC-U05 | Versi mobile komposisi lama |

## After (System Control Center)

| ID | Route | Role | Browser | Viewport | State | AC | Catatan |
|---|---|---|---|---|---|---|---|
| A-01 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 | Success | AC-U01…U04 | Full page; 4 kartu, kolom 8:4, ringkasan klinik di bawah |
| A-02 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 | Success | AC-U03 | Above the fold: header + 4 kartu + integrasi + antrean |
| A-03 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 | Loading | AC-U16 | Skeleton `superadmin-dashboard` saat navigasi lambat |
| A-04 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 | Sidebar collapsed | AC-U06 | Sidebar global tidak berubah |
| A-05…A-12 | `/dashboard` | SUPER_ADMIN | Chrome 143 | 1440×900 | Success | AC-U02 | Capture per section: header, kartu, infrastruktur, antrean, tren, distribusi, aktivitas, backup, klinik |

## Responsive

`responsive/mobile-320.png`, `mobile-375.png`, `mobile-430.png`,
`tablet-768.png`, `tablet-1024.png`, `laptop-1280.png`, `desktop-1440.png`,
`fullhd-1920.png` — masing-masing diverifikasi `scrollWidth <= clientWidth`
(0 px horizontal overflow) oleh assertion Playwright.

## Cross-role regression

`after/role-admin-1440.png`, `after/role-therapist-1440.png`,
`after/role-patient-1440.png` — membuktikan komposisi role lain tidak berubah.

## Accessibility

`accessibility/axe-results.json` — axe-core 4.10.2, tag WCAG 2.2 AA,
0 violations, 30 passes.

## Performance

- `performance/production-measurements.json` — 10 navigasi pada production build:
  server response p50 422 ms / p95 796 ms, LCP p75 1292 ms, CLS 0, 59–60 request.
- `performance/interaction-measurements.json` — event duration 104 ms pada
  pergantian periode chart.

## Security

- `security/secret-scan.json` — 124 file client bundle (4,8 MB) dipindai terhadap
  nilai rahasia dari `.env`; tidak ada kebocoran. Nilai rahasia tidak pernah
  dicetak ke log.

## Test artifacts

- Playwright: `tests/e2e/superadmin-control-center.spec.ts` (8 skenario).
- Unit: `tests/observability/*.test.ts` (37 test).
- Regression suite: 274 test lulus.

## Anotasi & temuan tersisa

- Tombol `Buat Backup` pada header membuka dialog Backup & Recovery existing;
  submit tidak dilakukan pada capture agar tidak membuat job nyata.
- Dua action (Buat Backup, Lihat Log Audit) diverifikasi fungsional oleh
  Playwright, bukan hanya tampilan.
- Temuan terbuka (email credential, backup belum dikonfigurasi) tampil sebagai
  alert dan status integrasi, sesuai kondisi environment saat capture.
