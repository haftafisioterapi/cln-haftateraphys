# HAFTA Dropdown & Floating Overlay Standard

> Status: WAJIB (non-negotiable)
> Canonical untuk seluruh dropdown, select, popover, date picker, dan menu mengambang.
> Terakhir diperbarui: 2026-12-01

Dokumen ini menetapkan kontrak perilaku overlay HAFTA. Implementasi boleh
berkembang, tetapi **kontrak di bawah tidak boleh mengalami regresi**.

---

## 1. Golden Reference (dipilih pemilik proyek, 2026-12-01)

> **GOLDEN REFERENCE = APPROVED CURRENT CALENDAR AND INPUT SELECT.**
> **TOP NAVIGATION: MUST CONFORM TO GOLDEN REFERENCE.**

| Komponen | Status | Sumber |
| --- | --- | --- |
| Calendar / DatePicker (`components/ui/date-picker.tsx` + `components/ui/popover.tsx`) | **100% APPROVED** | state lokal workspace (commit `91efac8` + perbaikan positioning 2026-12-01) |
| Input Select (`components/ui/app-select.tsx` + `components/ui/select.tsx`) | **APPROVED** | state lokal workspace (commit `91efac8`) |
| Top Navigation Dropdown (`components/ui/topbar-account-menu.tsx`) | **HARUS MENGIKUTI GOLDEN REFERENCE** | sebelumnya Radix (`6c6f2a8`) — kini Base UI dengan mekanisme yang sama |

Snapshot historis commit `6c6f2a8` (dropdown akun versi Radix) **bukan** lagi acuan
posisi; ia hanya catatan perilaku lama (opacity-only, `modal={false}`,
`align="end"`, `sideOffset={8}`, layer `z-[60]`).

### Perilaku yang disetujui (harus dipertahankan)

- Panel melekat pada trigger; sisi dapat menyesuaikan ketika ruang visible
  berubah agar tidak melintasi batas topbar atau overlay induk.
- Jarak trigger→panel konstan; alignment horizontal konstan.
- Panel tidak pernah menyusut jadi sliver atau melompat saat scroll.
- Bila ruang tidak cukup, panel disembunyikan (bukan digeser independen).
- Nilai terpilih, form submission, fokus, dan keyboard tetap utuh.

## 2. Fondasi resmi

- **shadcn/ui varian Base UI** (`@base-ui/react`), style `base-nova`.
- Registry resmi: `ui.shadcn.com/r/styles/base-nova/{dropdown-menu,popover,select}.json`.
- Dilarang mencampur API Radix (`asChild`, `onSelect`, `data-[state=*]`,
  `--radix-*`) dengan Base UI di komponen yang sama.

## 3. Komponen global kanonik (single source of truth)

| Kebutuhan | Komponen |
| --- | --- |
| Menu aksi / navigasi / filter / aksi tabel / submenu | `components/ui/dropdown-menu.tsx` |
| Pemilihan nilai pada form | `components/ui/app-select.tsx` (di atas `components/ui/select.tsx`) |
| Panel interaktif (kalender, konten bebas) | `components/ui/popover.tsx` |
| Pemilih tanggal | `components/ui/date-picker.tsx` |
| Kebijakan positioning bersama | `components/ui/overlay-positioning.tsx` |

Aturan pemilihan:

- DropdownMenu **bukan** untuk memilih nilai form.
- Select **bukan** untuk menu aksi.
- Popover untuk konten interaktif, bukan daftar aksi.
- Jangan memaksa seluruh overlay menjadi DropdownMenu.

Semua primitive (Menu, Popover, Select) memakai **mekanisme positioning yang
sama** dari `components/ui/overlay-positioning.tsx` — bukan implementasi
positioning terpisah per komponen.

## 4. Kontrak: Strict Anchor Attachment

1. Panel melekat pada **actual trigger element** (bukan wrapper dekoratif).
2. Panel di-portal; posisi dihitung engine library (Base UI Positioner).
3. Tidak ada perhitungan koordinat manual, `fixed` coordinates, timeout,
   `setInterval`, atau rAF loop untuk koreksi posisi.
4. Positioning layer (Positioner) dan visual layer (Popup) terpisah:
   transform milik Positioner, animasi milik Popup.

## 5. Kontrak: Zero Relative Movement

Selama scroll (normal, cepat, balik arah, trackpad, wheel, nested container):

- Jarak trigger→panel konstan (toleransi hanya subpixel rounding).
- Alignment horizontal/vertikal tetap terikat ke anchor.
- Tidak ada jitter, jumping, atau delayed positioning; perpindahan sisi hanya
  terjadi saat collision engine menemukan ruang yang lebih aman.
- Jika trigger diam (sticky), panel diam.
- Jika trigger bergerak, panel bergerak sebagai satu kesatuan.

Kebijakan saat ruang tidak cukup:

- panel flip ke sisi yang memiliki ruang dan dibatasi dengan internal scroll, atau
- panel disembunyikan (`data-anchor-hidden` / deteksi clamp), atau
- panel ditutup.

Implementasi saat ini:

| Overlay | Kebijakan |
| --- | --- |
| DropdownMenu | flip/shift di boundary live, `size()` clamp + internal scroll, `data-anchor-hidden` |
| Select | idem DropdownMenu, `alignItemWithTrigger={false}` |
| Popover/DatePicker | flip/shift di boundary live dan panel dibatasi ruang yang tersedia |

## 6. Mekanisme positioning kanonik (satu implementasi)

Semua overlay global memakai **satu** mekanisme di
`components/ui/overlay-positioning.tsx` (file kanonik):

| API | Fungsi |
| --- | --- |
| `OverlayAnchorProvider` | konteks anchor + layer overlay (dipakai bersama oleh menu, popover, select) |
| `useOverlayTriggerRef()` | ref callback trigger → melaporkan elemen anchor |
| `useOverlayPositioning()` | **satu-satunya** sumber konfigurasi Positioner: sisi, strategi posisi, collision padding, z-index |
| `useOverlayClamped()` | deteksi panel yang terpotong engine (untuk menyembunyikan, bukan mengecilkan) |
| `resolvePreferredSide()` | memilih sisi awal dari geometri anchor dan boundary aktif |

Konfigurasi yang dipakai Positioner Base UI:

```ts
{
  side,                    // sisi awal dari ruang pada boundary aktif
  positionMethod,          // 'absolute' atau 'fixed' (lihat di bawah)
  collisionBoundary,       // geometri shell, viewport, atau surface dialog
  collisionPadding,        // jarak aman di dalam boundary
  collisionAvoidance: { side: 'flip', align: 'shift', fallbackAxisSide: 'none' },
}
```

### `positionMethod`: mengikuti konteks anchor

| Konteks anchor | Strategi | Alasan |
| --- | --- | --- |
| Anchor di aliran dokumen (form, tabel, kalender) | `absolute` (default Base UI) | koordinat dokumen anchor tidak berubah saat scroll → panel tidak perlu dihitung ulang → nol drift |
| Anchor di dalam ancestor `sticky`/`fixed` (header topbar, sidebar) | `fixed` | koordinat viewport anchor tetap → panel tidak perlu dihitung ulang → nol drift |

Deteksi dilakukan sekali saat panel dibuka dari geometri anchor asli
(`isAnchorInStickyContext`), bukan dari koordinat layar hardcode.

### Kebijakan collision

`OVERLAY_COLLISION_AVOIDANCE` = `{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }`

- `side: 'flip'` → sisi dapat berubah saat ruang pada boundary aktual berubah,
  tanpa melepaskan panel dari anchor.
- `align: 'shift'` → koreksi hanya pada sumbu alignment; sekaligus mengaktifkan
  middleware `size()` Base UI (`--available-height`).
- `fallbackAxisSide: 'none'` → tidak ada fallback ke sisi lain.

## 7. Kebijakan animasi

- Opacity-only (`data-open:fade-in-0`, `data-closed:fade-out-0`, `duration-100`).
- Dilarang slide/scale/transition-all pada Positioner.
- Transform pada Positioner adalah milik engine, bukan CSS animasi.

## 8. Kebijakan portal & layer

- Semua panel di-portal ke `document.body` (atau `container` fullscreen).
- Layer default: dropdown `54`, topbar dropdown `60`, popover/select `70`,
  konten dari dalam drawer/dialog (`[data-overlay-surface]`) `90`.
- Drawer/dialog/modal/sheet wajib menandai panelnya dengan `data-overlay-surface`
  agar overlay di dalamnya tidak tertimbun.

## 9. Responsif

- Boundary dashboard mengikuti geometri live topbar, konten utama, mobile
  navigation, dan surface dialog. Overlay milik topbar memakai viewport.
- Lebar panel select/popover mengikuti anchor (`--anchor-width`).

## 10. Aksesibilitas

- Trigger adalah satu elemen interaktif native (tidak nested button).
- Keyboard: ArrowUp/Down, Home/End, Enter/Space, Escape, typeahead.
- Fokus kembali ke trigger setelah panel ditutup.
- `aria-expanded`, `aria-haspopup`, `role="menu"/"menuitemradio"/"option"`
  berasal dari primitive resmi.
- State disabled tidak dapat diaktifkan lewat klik/keyboard.

## 11. Regression testing (wajib untuk setiap perubahan global overlay)

Minimal harus diuji di browser:

1. Scroll normal, cepat, balik arah (wheel + trackpad).
2. Nested scroll container, drawer scroll, modal scroll.
3. Trigger mendekati tepi viewport dan keluar viewport.
4. Open/close berulang, Escape, click outside, focus restoration.
5. Keyboard navigation dan pemilihan nilai.
6. Form submission (select) dan selected state.
7. Fullscreen portal dan submenu.
8. Mobile (Mobile Gate) → tablet → desktop.

Pengukuran wajib memakai `getBoundingClientRect()` untuk gap dan alignment per
frame scroll. Toleransi hanya subpixel rounding.

Perintah (bila Playwright tersedia):

```bash
pnpm test:e2e:overlays
```

## 12. Dilarang

- Membuat dropdown/popover/select global baru atau duplikat
  (`*-v2`, `*-new`, `*-fixed`, `custom-*`, `legacy-*`).
- Import primitive langsung (`@base-ui/react/menu|popover|select`,
  `@radix-ui/react-dropdown-menu|popover`) di komponen fitur.
- Hardcoded positioning (koordinat layar, top/left/right/bottom tetap).
- Manual scroll correction, `setInterval`, timeout, rAF loop positioning.
- Menggeser panel secara independen agar tetap terlihat.
- Menambahkan workaround positioning lokal di halaman.
- Menyalin mekanisme positioning ke komponen lain (harus pakai
  `useOverlayPositioning()` dari `components/ui/overlay-positioning.tsx`).
- Mengubah perilaku positioning yang sudah lulus Golden Reference tanpa
  regression test dan alasan teknis tertulis.

## 13. Bukti verifikasi (2026-12-01, Chromium)

### Golden Reference — Calendar (approved, tidak berubah)

1440×800, 20px/step, popover terbuka:

| Scroll | Side | Visible | Tinggi | Gap | dx |
| --- | --- | --- | --- | --- | --- |
| 0 | top | ya | 364 | 7.95 | 0 |
| 100 | top | ya | 364 | 7.95 | 0 |
| 220 | top | ya | 364 | 7.95 | 0 |

### Golden Reference — Input Select (approved, tidak berubah)

| Viewport | Strategi | Side | Gap | Lebar panel = trigger | dx |
| --- | --- | --- | --- | --- | --- |
| 1440×900 | absolute | top | 6.47 | 465 = 465 | 0 |
| 768×1024 | absolute | top | 7.83 | 280 = 280 | 0 |
| 390×844 | absolute | top | 8 | 328 = 328 | 0 |

### Top Navigation — regresi yang diperbaiki

Penyebab: trigger topbar berada di header `sticky`. Dengan `positionMethod: 'absolute'`
koordinat dokumen anchor berubah tiap scroll → panel wajib dihitung ulang →
latensi engine terlihat sebagai panel meleset.

Pengukuran *frame yang sama* dengan scroll 300px (sebelum perbaikan):

| | sebelum | sesudah |
| --- | --- | --- |
| Strategi posisi | absolute | fixed |
| Gap pada frame yang sama dengan scroll | **−292px** (panel meleset 292px) | **8px** (tidak bergerak) |
| Gap setelah engine repositioning | 8 | 8 |

