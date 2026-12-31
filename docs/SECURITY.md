---
title: Hafta Fisioterapi Security Baseline
version: 0.2.0
last_updated: 2026-11-06
classification: sensitive-application-guidance
---

# Security Baseline

## 1. Threat model summary

Aplikasi akan menyimpan identitas pasien dan data kesehatan/clinical record. Dampak akses tidak sah dapat tinggi.

Primary threats:

- account takeover;
- broken access control / IDOR;
- privilege escalation;
- credential stuffing/brute force;
- session theft;
- unsafe file upload/download;
- accidental data leakage through logs/analytics;
- secret leakage;
- SQL/data integrity errors;
- malicious/stale AI-generated code;
- insider over-permission;
- destructive clinical record edits.

## 2. Authentication

Use established auth library/integration; do not build password auth primitives manually.

Requirements:

- secure password hashing from auth library;
- email verification;
- reset token expiration + single use;
- session revocation;
- rate limiting for auth-sensitive endpoints/actions;
- MFA for ADMIN and SUPER_ADMIN before production;
- generic login/reset responses where user enumeration is a concern.

OWASP currently prefers Argon2id for new custom password storage. If using Better Auth default secure password handling, do not bypass it just to manually add bcrypt.

### 2.1 Bot protection — Cloudflare Turnstile

Login dan registrasi pasien publik dilindungi Cloudflare Turnstile dengan mode
widget **Non-interactive** (tanpa checkbox/puzzle).

- Satu komponen global: `components/security/turnstile/*`; satu modul
  verifikasi server: `lib/security/turnstile/verify-turnstile.ts`.
- Route `app/api/auth/[...all]/route.ts` memverifikasi token **sebelum** handler
  Better Auth untuk setiap `POST /api/auth/sign-in/*` (action `login`) dan
  `POST /api/auth/sign-up/*` (action `register`). Action ditentukan dari path
  server, bukan input client.
- Server memeriksa format token, keberhasilan Siteverify, kecocokan hostname
  dan action, serta penolakan token kedaluwarsa atau terpakai
  (`timeout-or-duplicate`).
- Isi `TURNSTILE_ALLOWED_HOSTNAMES` pada setiap deployment dengan hostname
  persis yang diizinkan. Gunakan `localhost,127.0.0.1` di development dan
  `www.haftafisioterapi.web.id,haftafisioterapi.web.id` di production.
  Daftar memakai hostname tanpa skema dan port. Runtime production menolak
  hostname loopback. Atur hostname yang sesuai pada widget **Non-interactive**
  di Cloudflare Dashboard, dengan widget terpisah untuk lokal dan produksi.
- Secret key hanya server-side (`TURNSTILE_SECRET_KEY`); sitekey boleh publik
  (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`). Runtime menolak kunci uji resmi Cloudflare
  di semua environment. Site key yang hilang atau ditolak mencegah widget
  dirender. Konfigurasi server yang tidak valid menghasilkan HTTP 503
  pada endpoint auth yang dilindungi.
- `.env.local` menimpa `.env` pada Next.js. Site key publik dibaca saat build
  untuk deployment. Gunakan pasangan key asli dengan hostname environment
  yang sesuai saat menjalankan pengujian browser Turnstile. Unit test
  memakai mock Siteverify untuk menguji respons yang deterministik.
- Token tidak pernah disimpan di localStorage/sessionStorage/cookie dan tidak
  pernah dilog. Token bersifat single-use; widget di-reset setelah setiap
  percobaan submit.
- Cakupan saat ini hanya login dan registrasi publik. Forgot/reset password,
  OTP mandiri, dan form publik lain di luar scope belum dilindungi dan harus
  memakai action baru jika diaktifkan kemudian.

## 3. Password policy

- Allow password manager use.
- Do not silently truncate.
- Avoid arbitrary composition rules that harm usability.
- Add minimum length based on current auth guidance.
- Consider compromised-password defense if integration is available and privacy-safe.

## 4. Session security

Cookie/session requirements:

- HttpOnly;
- Secure in production;
- appropriate SameSite;
- session rotation/revocation supported;
- no auth token in localStorage;
- no role source-of-truth in client state;
- akun `SUSPENDED` wajib ditolak oleh `requireSession` dan seluruh sesinya dicabut saat suspend;
- suspend/reactivate wajib tercatat sebagai audit event dan tidak menghapus data klinis;
- pengguna dapat melihat daftar sesi aktif dan mencabut sesi lain; sesi yang sedang berjalan tidak dapat dicabut dari halaman sesi;
- pencabutan sesi wajib tercatat sebagai audit event.

## 5. Authorization

Authorization must happen server-side for every sensitive read/mutation.

Never rely only on:

- middleware/proxy;
- hidden button;
- route navigation guard;
- client component check;
- unpredictable UUID.

Implement permission + object scope checks according to `PERMISSIONS.md`.

## 6. Input validation

All external input is untrusted:

- form payload;
- URL params;
- query params;
- headers;
- file metadata;
- server action arguments.

Use Zod at trust boundary.

Database constraints remain necessary even when Zod exists.

## 7. SQL/database security

- Use Drizzle parameterized queries.
- Do not construct raw SQL from user input.
- Database credentials server-only.
- Separate development/preview/production databases.
- Production access limited to minimum personnel.
- Review migration before production.

## 8. Clinical record integrity

- Drafts can be edited by authorized author/scope.
- Finalized records cannot be silently overwritten.
- Corrections create amendment/version history.
- No ordinary hard delete.
- Finalize/amend actions create audit event.

## 9. File upload security

When document upload is enabled:

- private bucket;
- explicit allowed MIME/content types;
- file-size limit;
- randomized storage keys;
- never trust original extension;
- malware scanning strategy for production if feasible;
- do not execute uploaded content;
- download hanya setelah authorization, melalui endpoint server terproteksi
  (streaming) atau signed URL berumur pendek bila benar-benar diperlukan;
- jangan menyimpan URL bertanda tangan yang akan kedaluwarsa di database;
- no public directory listing;
- audit sensitive downloads where policy requires.

## 10. Logging

MUST NOT log:

- passwords;
- reset tokens;
- session cookies;
- auth secrets;
- storage signed URLs if reusable;
- raw patient clinical notes;
- full patient document contents;
- full database connection string.

Audit metadata should describe action, not replicate sensitive record content.

## 11. Analytics/privacy

Never send these to public analytics:

- patient ID where avoidable;
- medical record number;
- name/email/phone;
- complaint/diagnosis/free text;
- document name/content;
- therapist notes;
- URL containing patient-sensitive params.

Prefer analytics only for public marketing pages unless a privacy review approves otherwise.

## 12. CSRF/request safety

Use framework/auth mechanisms appropriately. For cookie-authenticated mutations, ensure requests cannot be forged cross-site through the chosen Server Action/route design and auth library protections.

Do not create state-changing GET routes.

## 13. XSS/content safety

- Avoid `dangerouslySetInnerHTML` for patient-supplied content.
- If rich text is introduced, sanitize using an established sanitizer.
- Escape output by default through React.

## 14. Security headers

Production should review and configure:

- Content-Security-Policy;
- frame-ancestors / anti-clickjacking policy;
- Referrer-Policy;
- Permissions-Policy where relevant;
- HSTS on controlled HTTPS domain.

CSP must be tested with Next.js deployment and third-party integrations.

Cloudflare Turnstile memerlukan origin resmi
`https://challenges.cloudflare.com` pada `script-src` dan `frame-src`
(`lib/security/csp.ts`). Script dimuat lewat loader tunggal dan meneruskan
nonce aplikasi; tidak ada wildcard Cloudflare dan tidak ada `unsafe-inline`
pada `script-src`.

## 15. Rate limiting

Apply risk-based limits to:

- login;
- register;
- reset password;
- resend verification;
- privileged export;
- sensitive search endpoint if abuse risk exists;
- signed URL generation.

Rate limit implementation must work in deployed runtime, not only in-memory per instance.

## 16. Secrets management

- `.env*` production secrets never committed.
- `.env.example` contains keys only, no real values.
- Rotate secret if accidentally exposed.
- Use platform secret/environment management.
- Client-exposed env names must be intentionally public.

## 17. AI/9Router policy

9Router and coding agents are development tools only.

Allowed:

- source code;
- dummy schema examples;
- anonymized fixtures;
- public requirements;
- sanitized errors without patient content.

Forbidden:

- production database dumps;
- real patient records;
- real patient images;
- actual documents;
- secrets/tokens/cookies;
- live clinical free text.

If an AI tool needs a bug reproduction, create synthetic data.

## 18. Dependency security

- Minimize dependencies.
- Use lockfile.
- Review package provenance and maintenance.
- Keep framework/auth/security dependencies updated intentionally.
- Do not blindly run AI-suggested install commands.

## 19. Error responses

Client response:

- generic where needed;
- no stack trace;
- no SQL details;
- no secret values;
- do not reveal existence of unauthorized patient resource unnecessarily.

Server logging can include request correlation ID without sensitive payload.

## 20. Backup and recovery

Before clinical production:

- backup strategy documented;
- restore test completed;
- incident owner defined;
- recovery objectives discussed;
- production plan reviewed beyond free-tier assumptions.

### 20.1 Implemented controls

- Dedicated private bucket `haftafisio-db-backups`; document credentials must not
  access it and backup credentials must not access document objects.
- AES-256-GCM envelope encryption (Node crypto) with random 96-bit nonce,
  authenticated header/AAD, key id, rotation keyring, separate manifest HMAC.
- `pg_dump`/`pg_restore` invoked without a shell; credentials use a temporary
  0600 `PGPASSFILE`, never argv or logs. Direct/unpooled URL required.
- Persistent job queue with idempotency, lease, heartbeat, stale recovery,
  bounded retry/backoff, cancellation checkpoints, failure cleanup.
- Server-only authorization on every action (permission + session); download and
  delete require session age ≤ 30 minutes. Dual approval requires the requester
  and a second active SUPER_ADMIN, tied to the backup, request, and cutover target.
  A request can be withdrawn only by its requester while pending. Withdrawal,
  rejection, and approval use mutually exclusive state transitions and atomic audit writes.
- Isolated drills validate Neon and R2 destination allowlists before writing. The
  database restore transaction takes a destination advisory lock. R2 document
  writes are scoped to a per-drill prefix and verified by a plaintext read-back checksum.
- Application-ready recovery requires the independently stored recovery quarantine
  file (`RECOVERY_QUARANTINE_FILE`, owner-only file in an owner-only directory) and
  the persisted `app_settings` quarantine marker. Compatible proxy, server-action,
  scheduler, worker-claim, lease-heartbeat and notification paths fail closed while
  either gate is active or required state cannot be read. The file must be mounted
  identically into every compatible process; this does not fence old binaries,
  direct SQL, provider jobs, or external writers.
- After raw snapshot verification, the official offline reconciliation CLI runs
  dry-run by default. Execution requires explicit authorization, exact backup,
  restore, operation, target, and active MFA-enrolled SUPER_ADMIN identities. One
  advisory-locked transaction preserves audit history and clinical/document rows,
  terminalizes historical nonterminal jobs using lifecycle states, invalidates
  emergency grants and sessions, disables restored schedules, suppresses side
  effects, and advances quarantine generation. It does not mark unfinished jobs
  successful or release maintenance. Recovery evidence and prior approval fields
  remain intact.
- Quarantine release uses a dual-store, fail-closed protocol. The DB marker is
  prepared first, the owner-only file records `PENDING`, and both stores remain
  blocked until the DB release transaction (including side-effect suppression
  and audit updates) succeeds and both markers reach `COMPLETED`. A restart may
  resume only the same operation/restore/backup/target binding with fresh
  SUPER_ADMIN password and TOTP proof. A partial or mismatched pair returns
  unavailable; it never opens traffic automatically. Filesystem and PostgreSQL
  updates are not one atomic transaction. Every resume requires a new
  password/TOTP step-up plus renewed application-check and writer-containment
  attestations. The application rechecks target, job/lease/schedule/grant state,
  snapshot/reconciliation/readiness bindings, session, and MFA before each DB
  transition; readiness timestamps in the future are rejected. No 15-minute
  expiry is used because that would strand a safe partial release after a long
  outage; fresh step-up and current state checks remain mandatory.
- Operator validation mode admits only the authenticated Super Admin dashboard
  and recovery console, patient read pages, authentication bootstrap, health,
  and the normal document GET route. Dashboard POST/server actions remain blocked. That
  route retains its existing document authorization. The validation endpoint
  checks canonical DB/R2 identity, reconciliation markers, a post-reconciliation
  MFA-enrolled operator session, job/lease/schedule state, and document bytes,
  checksum, size, MIME, and references. Writer containment is an explicit
  operator attestation reference, not provider proof that direct SQL or external
  writers have been disabled.
- Single-admin emergency authorization defaults off. With explicit owner policy
  and exactly one active SUPER_ADMIN, issue a ten-minute, single-use grant after
  password and a new TOTP. Consumption rechecks the active roster, live session,
  credential versions, manifest, target, verified safety backup and drill
  evidence. Independent notification and an audit record accompany the decision.
  Cutover remains manual. See the existing recovery runbook.
- Backup download is a 60-second presigned GET, audit logged without URL.
- Sanitized errors: passwords, connection URLs, signed URLs, tokens, and long
  hashes are redacted before persistence/UI.
- Audit events for requested/started/completed/failed/cancelled/retried/
  verified/downloaded/deleted/schedule/retention/restore actions.

### 20.2 Residual risks / dependencies

- `pg_dump` logical backups do not include database roles, cluster settings,
  replication slots, or managed Neon configuration.
- Audit log immutability is enforced by policy and DB privileges, not yet by an
  append-only trigger or external append-only store.
- Operational write freeze requires draining in-flight traffic, pausing older
  deployments and establishing the provider-side fence for direct writers.
  The offline procedure depends on independently maintained provider access,
  owner authorization, incident communication and audit records.
- Scheduler enqueue, manual job creation, worker claim, freeze transition, and
  recovery release serialize on one application advisory transaction lock and
  recheck persisted gates in the write statement. This protects compatible
  application writers only; direct SQL and provider-managed schedulers require
  separate containment evidence.
- Worker leases fence verification, artifact pointer publication, and terminal
  state writes. Retry artifacts use separate object keys so a delayed storage
  request from a stale worker cannot overwrite a later attempt. Remote requests
  already in flight cannot be atomically cancelled; orphan attempt objects need
  lifecycle cleanup.
- Recovery quarantine is application-layer fencing, not a Neon database-level
  read-only control. A stale or incompatible process that does not load the
  external quarantine is not blocked by the application guard. The release
  reference must correspond to a separately verified operational inventory and
  external-writer controls; the application cannot independently observe every
  provider-side or direct SQL writer. No actual provider application-ready
  release or cutover has been verified by disposable release tests.
- No secondary off-site copy across a different provider yet.
- Background worker, PostgreSQL client tools, and backup bucket are environment
  dependencies; without them jobs remain QUEUED or fail with a sanitized config
  error rather than reporting success.
- Document backups are full copies (not incremental) and each object is
  individually encrypted; a documents-only backup is not a single archive.

## 21. Security testing gates

Required before production:

- authorization matrix tests;
- direct-object access tests;
- authentication abuse tests;
- session invalidation tests;
- file access tests;
- input validation tests;
- dependency review;
- secret scan;
- production logging review;
- backup/restore check.

## 22. Legal/compliance note

Clinical and personal data processing must be reviewed against applicable Indonesian privacy and health-record obligations before launch. Technical documents here are engineering guidance, not a legal opinion.
