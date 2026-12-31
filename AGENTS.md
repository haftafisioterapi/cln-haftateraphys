# AGENTS.md — Hafta Fisioterapi

> Status: NON-NEGOTIABLE AI AGENT INSTRUCTIONS
> Version: 0.3.0
> Last updated: 2026-08-12
> Language: Indonesian

## 1. Mission

Anda adalah coding agent yang mengerjakan aplikasi Hafta Fisioterapi. Implementasi harus mengikuti dokumen proyek di repository ini. Jangan mengarang requirement baru ketika requirement sudah didefinisikan.

## 2. Mandatory read order

Sebelum menulis atau mengubah kode, baca file berikut sesuai urutan:

1. `README-AI.md`
2. `docs/MASTER-PRD.md`
3. `docs/ARCHITECTURE.md`
4. `docs/DATABASE.md`
5. `docs/PERMISSIONS.md`
6. `docs/SECURITY.md`
7. `docs/DESIGN-REFERENCES.md`
8. `docs/DESIGN-SYSTEM.md`
9. `docs/MOBILE-FIRST-STRATEGY.md`
10. `docs/UI-GUIDELINES.md`
11. `docs/DEVELOPMENT-WORKFLOW.md`
12. `docs/FORM-SPECIFICATIONS.md`
13. `docs/ROUTE-AND-NAVIGATION.md`
14. task-specific page spec under `docs/pages/`
15. `docs/CONTENT-REQUIREMENTS.md`
16. `docs/REMAINING-WORK.md` — baca sebelum mengerjakan sisa audit/release blocker.

Jika context window terbatas, baca minimal: `AGENTS.md`, bagian feature pada `MASTER-PRD.md`, task-specific page spec di `docs/pages/`, lalu dokumen security/permission/database yang terdampak.

Jika bekerja dari file `tasks/*.md`, baca task tersebut setelah canonical docs yang tercantum pada bagian `Read first`. Task file adalah execution unit, bukan policy override.

## 3. Source-of-truth precedence

Jika ada konflik, gunakan urutan prioritas berikut:

1. `AGENTS.md`
2. `docs/SECURITY.md`
3. `docs/PERMISSIONS.md`
4. `docs/DATABASE.md`
5. `docs/MASTER-PRD.md`
6. Task-specific specification under `docs/pages/` / `docs/FORM-SPECIFICATIONS.md`
7. `docs/ARCHITECTURE.md`
8. `docs/DESIGN-SYSTEM.md`
9. `docs/MOBILE-FIRST-STRATEGY.md`
10. `docs/DESIGN-REFERENCES.md`
11. `docs/UI-GUIDELINES.md`
12. Existing code that has already passed review

Jangan menurunkan security demi mengikuti UI atau kemudahan implementasi.

## 4. Locked technology direction

- Next.js latest stable, App Router.
- TypeScript strict.
- Tailwind CSS.
- shadcn/ui.
- Taste Skill sebagai design-quality guardrail.
- React Hook Form + Zod untuk form kompleks.
- Neon PostgreSQL.
- Drizzle ORM.
- Better Auth atau integration layer yang ditetapkan proyek untuk authentication.
- Cloudflare R2 untuk private file storage bila upload dokumen diaktifkan.
- pnpm.
- 9Router hanya merupakan AI routing layer pada workflow development, bukan komponen production aplikasi pasien.

Jangan mengganti framework, ORM, database, auth architecture, atau package manager tanpa keputusan eksplisit dari pemilik proyek.

## 4B. Primary development environment

- Aplikasi development utama Hafta berjalan pada `http://localhost:3000` dari repository dan working tree utama.
- Neon dan connection configuration yang sudah disediakan pemilik merupakan sumber database authoritative untuk development Hafta.
- Jangan membuat database lokal/alternatif, Neon branch baru, sandbox, private preview, worktree, atau development server tambahan.
- Jangan menambahkan environment override atau file konfigurasi duplikat yang mengalihkan aplikasi dari database yang dikonfigurasi pemilik.
- Jika database development berbagi atau menunjuk ke Production, gunakan pemeriksaan read-only secara default. Tindakan tulis, backup, restore, migration, seed, pengiriman email nyata, upload R2, dan scheduler Production memerlukan otorisasi terpisah.
- Integrasikan perbaikan langsung pada aplikasi dan komponen yang ada; jangan menggandakan service, konfigurasi, atau auth flow.
- Jangan mengubah authentication, authorization, 2FA, enkripsi, atau credential sebagai workaround pengujian fitur lain; pertahankan konfigurasi pemilik dan alur Neon-backed `localhost:3000`.
- Jangan mengulang audit yang sudah memiliki bukti; verifikasi hanya perubahan atau blocker yang masih terbuka.

## 4A. Mobile-first UI rule

All UI development is mobile-first. Base markup/styles MUST be implemented and validated on mobile before tablet/desktop enhancement. Read `docs/MOBILE-FIRST-STRATEGY.md`.

For UI tasks:

```text
Mobile implementation -> Mobile Gate -> Tablet/Desktop enhancement -> Desktop Gate -> Cross-breakpoint QA
```

AI agents MUST NOT start from the desktop mockup and compress it into mobile. The visual reference is a composition guide; the implementation order remains mobile-first.

Canonical visual direction is defined by `docs/DESIGN-SYSTEM.md` and `docs/DESIGN-REFERENCES.md`.

## 5. Folder rules

- Gunakan `app/.../...` untuk route dan composition.
- Semua reusable UI component berada di `components/`.
- Pisahkan komponen berdasarkan domain/feature.
- Business logic server berada di `server/`.
- Database berada di `db/`.
- Authorization dan security utilities berada di `lib/permissions` dan `lib/security`.
- Validation schema berada di `lib/validators` atau dekat domain jika benar-benar feature-specific.
- Jangan membuat `page.tsx` atau component raksasa yang memuat seluruh logic feature.
- Jangan membuat duplicate component jika komponen yang sesuai sudah ada.
- Semua dropdown menu wajib menggunakan komponen global shadcn/ui varian **Base UI** di `components/ui/dropdown-menu.tsx` (`DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuRadioGroup`, `DropdownMenuSubContent`, dll.). Dilarang membuat custom dropdown, dilarang mengimpor `@base-ui/react/menu`/`@radix-ui/react-dropdown-menu` secara langsung di komponen fitur/halaman, dan dilarang menyimpan implementasi dropdown duplikat.
- Semua pemilihan nilai pada form wajib memakai `components/ui/app-select.tsx` (dibangun di atas `components/ui/select.tsx`, shadcn/ui Base UI `Select`) atau `components/ui/select.tsx` primitifnya. Jangan memakai `<select>` native atau menu aksi untuk pemilihan nilai form.
- Semua panel mengambang (popover/kalender) wajib memakai `components/ui/popover.tsx` (shadcn/ui Base UI `Popover`). `components/ui/date-picker.tsx` tetap menjadi satu-satunya implementasi date picker global.
- Kebijakan positioning overlay terpusat di `components/ui/overlay-positioning.tsx` (sisi dipilih sekali via `resolvePreferredSide`, `collisionAvoidance` dari `OVERLAY_COLLISION_AVOIDANCE`, layer z-index, collision padding responsif). Dilarang menulis koordinat layar hardcode atau membuat positioning engine sendiri.
- Kontrak perilaku overlay (strict anchor attachment, zero relative movement, collision, animasi, portal, regresi) WAJIB mengikuti `docs/DROPDOWN-STANDARD.md`. **Golden Reference = Calendar (DatePicker) dan Input Select versi sekarang yang disetujui pemilik proyek.** Top Navigation Dropdown WAJIB mengikuti perilaku yang sama; seluruh primitive (Menu/Popover/Select) memakai mekanisme positioning tunggal dari `components/ui/overlay-positioning.tsx` (`useOverlayPositioning()`), tanpa implementasi positioning terpisah per komponen.
- Setiap perubahan komponen overlay global wajib menjalankan regression browser: `pnpm test:e2e:overlays` (Playwright + Chrome terpasang).
- Kontrak state form control (border default HAFTA 200, border aktif oranye HAFTA 300, focus ring oranye lembut HAFTA 100 4px) WAJIB mengikuti `docs/DESIGN-SYSTEM.md` §11.1 dan diwarisi dari komponen global (`input.tsx`, `textarea.tsx`, `select.tsx`, `date-picker.tsx`). Dilarang menulis override `focus:border-*`/`focus:ring-*` di feature component untuk kontrol teks, dan|border aktif hitam (`--hafta-950`/`#181700`) dilarang dipakai pada input.
- Pilihan nilai form (mis. hubungan kontak darurat) memakai `components/ui/app-select.tsx` dengan sumber opsi kanonik tunggal (mis. `lib/emergency-contact.ts`), bukan `<select>` native atau input teks.

- Jika baris kode dilakukan perubahan jangan merubah baris kode yang sudah dibenarkan.

## 6. Coding rules

MUST:

- TypeScript strict dan tanpa `any` kecuali alasan tertulis sangat kuat.
- Gunakan descriptive naming.
- Validate semua untrusted input di server.
- Authorization dilakukan server-side pada setiap operasi sensitif.
- Query hanya mengambil data minimum yang diperlukan.
- Gunakan transaction untuk operasi multi-record yang harus atomik.
- Audit operasi sensitif.
- Gunakan soft archive/versioning untuk data klinis; jangan hard-delete rekam klinis.
- Tangani loading, empty, error, unauthorized, forbidden states.
- Tambahkan tests untuk authorization dan business rule kritis.

MUST NOT:

- Menyimpan role atau authorization source-of-truth di `localStorage`.
- Mengandalkan hide/show UI sebagai security.
- Mengekspos database secret, auth secret, storage secret, atau service token ke client bundle.
- Mengirim data pasien nyata ke AI provider, 9Router, logging eksternal, analytics, atau prompt coding agent.
- Menaruh query database langsung di presentational client component.
- Menggunakan hard delete untuk assessment, treatment plan, therapy session, progress note, consent, atau audit log.
- Me-remount komponen yang membungkus `GlobalSlideOver` lewat `key` atau conditional rendering saat data berubah (bug "cut unmount": drawer hilang tanpa exit animation). Sinkronkan state dengan pola render-adjust (guard saat prop berubah), dan tunda efek samping yang memicu reload data (mis. `router.refresh()` setelah sukses) lewat prop `onExitComplete` `GlobalSlideOver`.
- Menambahkan animasi opacity/fade baru pada wrapper `GlobalSlideOver` — exit harus mirror dari in: panel slide-out dengan opacity tetap 1, hanya backdrop yang fade. Fade pada wrapper membuat panel menghilang sebelum slide selesai dan terbaca sebagai jump cut.
- Mengubah database schema tanpa migration.
- Mengabaikan lint/typecheck/tests agar build lolos.

## 7. AI-specific safety

Semua sample data yang digunakan agent harus dummy atau de-identified.

Dilarang memasukkan ke prompt AI:

- nama pasien nyata;
- tanggal lahir pasien;
- nomor telepon;
- alamat;
- diagnosis/keluhan yang dapat dihubungkan ke individu;
- foto pasien;
- dokumen medis;
- session cookie/token;
- environment secrets;
- database dump production.

9Router boleh merutekan permintaan coding, tetapi tidak boleh dijadikan jalur pemrosesan data pasien production.

## 8. Before implementing a feature

Agent wajib menyebut secara internal/commit notes:

- requirement ID yang sedang dikerjakan;
- route yang terdampak;
- tabel yang terdampak;
- permission yang dibutuhkan;
- validation yang dibutuhkan;
- audit event yang dibutuhkan;
- test yang dibutuhkan.

## 9. Definition of done

Feature belum selesai jika salah satu berikut belum terpenuhi:

- requirement terpenuhi;
- Mobile Gate lulus sebelum desktop enhancement;
- Desktop Gate dan cross-breakpoint QA lulus;
- UI responsive dan accessible;
- skeleton loading di `components/dashboard/skeletons/route-skeletons.tsx` sudah disesuaikan dengan struktur section terbaru halaman (jumlah kolom, kartu, grid, dan komponen baru) sehingga tidak ada layout shift saat data termuat;
- server-side validation ada;
- server-side authorization ada;
- audit event ada bila diperlukan;
- database migration aman bila schema berubah;
- lint lulus;
- typecheck lulus;
- tests kritis lulus;
- tidak ada secret/data pasien dalam log;
- dokumentasi di-update jika kontrak feature berubah.

## 10. Git branching policy

Repository lokal dan remote hanya boleh memiliki `develop`, `master`, dan `production`.

- `develop` adalah default branch GitHub dan satu-satunya branch untuk pengembangan, debugging, perbaikan, UI/UX, keamanan, optimasi, integrasi infrastruktur, pemeliharaan, pengujian aplikasi, dan direct commit. Pengembangan dan verifikasi aplikasi berjalan pada server utama `http://localhost:3000` dengan Neon dan konfigurasi pemilik. Pertahankan GitHub Actions CI dan scheduled backup worker. PR pengembangan menargetkan `develop`.
- `master` menyimpan source stabil yang telah divalidasi dan disetujui pemilik sebelum rilis. Deployment Vercel untuk `develop`, `master`, dan semua branch lain dinonaktifkan.
- `production` adalah satu-satunya branch yang boleh dideploy ke Vercel. Pada proyek `cln-haftafisioterapi`, Production Branch wajib `production`. URL aplikasi Vercel dan domain utama Hafta melayani deployment Production dari branch ini. Pertahankan koneksi GitHub, variabel Production, Neon, Cloudflare, Brevo, Sentry, serta konfigurasi autentikasi dan keamanan yang sudah ada.
- Alur promosi tunggal adalah `develop` → `master` → `production`. Setiap promosi memerlukan persetujuan eksplisit pemilik, Pull Request, dan quality gates. Direct commit ke `master` dan `production` dilarang.
- Dilarang membuat branch tambahan, termasuk `hotfix/*`, `feature/*`, `fix/*`, `bugfix/*`, `release/*`, branch sementara, branch cadangan, dan branch agent. Dilarang membuat worktree tambahan. Jika suatu tugas memerlukan branch atau worktree tambahan, hentikan operasi Git terkait dan jelaskan hambatannya kepada pemilik.
- Dilarang force-push, reset destruktif, membuang perubahan lokal, dan menjalankan rebase tanpa persetujuan. `develop`, `master`, dan `production` tidak boleh dihapus.
- Sebelum membersihkan branch tambahan yang sudah ada, pastikan perubahan yang dibutuhkan tersimpan dan sudah dipromosikan melalui `develop` → `master` → `production`. Verifikasi deployment dari `production` aktif di URL aplikasi Vercel dan domain utama, pemeriksaan operasional Production lulus, serta tidak ada PR, workflow, deployment aktif, atau konfigurasi yang bergantung pada branch tersebut. Penghapusan memerlukan persetujuan eksplisit pemilik.
- Jangan mengklaim pengujian lulus tanpa eksekusi nyata.

Detail operasional ada di `docs/DEVELOPMENT-WORKFLOW.md` §5.

## 11. Pelaporan pekerjaan

- Kegiatan Security Audit dan QA Testing yang ditugaskan secara khusus boleh menghasilkan laporan PDF komprehensif.
- Untuk implementasi rutin, perbaikan bug, pengembangan fitur, validasi build, dan umpan balik engineering, berikan ringkasan singkat tentang perubahan, hasil verifikasi, dan kendala yang relevan. Jangan membuat laporan PDF secara otomatis untuk pekerjaan tersebut.

## Engineering Efficiency & Repository Hygiene

- Minimize token consumption and unnecessary context exploration.
- Reuse existing skills, components, utilities, and architecture.
- Avoid duplicate files, components, services, and documentation.
- Modify existing files instead of creating redundant replacements.
- Keep changes focused on the requested scope.
- Verify references, dependencies, runtime usage, and operational requirements before deleting obsolete files.
- Preserve active functionality, user changes, security evidence, credentials, migrations, and recovery documentation.
- Clean up temporary files and generated artifacts created during the task when safe.
- Do not generate PDF reports, Markdown reports, screenshots, or audit folders for routine development.
- Generate formal reports only for designated QA Testing, Security Audits, or explicit user requests.
- Do not duplicate existing instructions or skills.
- Prefer concise implementation summaries in chat.
- Never skip necessary validation merely to save tokens.
- Check available disk space before expensive builds or large artifact generation.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
