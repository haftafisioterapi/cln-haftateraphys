---
title: Hafta Fisioterapi — Remaining Work & Release Blockers
version: 1.0.0
last_updated: 2026-12-21
status: active-backlog
source: artifacts/qa/qa-report-hafta-2026-11-16.pdf
---

# Remaining Work

## Backup & Restore final completion — 2026-12-19

This opening section is the latest state for this batch and supersedes
conflicting status statements in the historical evidence sections below. The
older entries are retained to preserve prior results and failure history.

### UI/UX backlog implementation — 2026-12-19

- Owner authorized UI-BR-001 through UI-BR-013 while the scheduled cloud
  backup remains pending. The worker, scheduler, credentials, keyring, database
  binding, provider configuration, backup artifacts, and recovery data were
  not changed. No backup or restore was run.
- **UI implementation complete; browser acceptance remains BLOCKED.** Recovery
  target identity comes from validated server configuration; only its
  non-secret identifier is exposed. Recovery history search/status/type/page
  now use a backend query and filter changes reset to page 1. Schedule deletion
  uses global confirmation, server permission, optimistic version checking,
  active-job protection, and atomic audit while retaining backup and audit
  history. Number fields reject invalid typing/paste within per-field integer
  bounds. Existing global Select, Dropdown Menu, Dialog/ConfirmDialog,
  NumberInput, and PaginationBar remain canonical. Type icons, detail hierarchy,
  static historical lifecycle states and stored event seconds, and searchable
  eligible-backup choices were implemented.
- Verification: `pnpm exec tsc --noEmit` PASS; focused ESLint on changed files
  PASS; `tests/backup/actions-authorization.test.ts` PASS (29 tests); the new
  backend recovery-pagination test PASS. A broader
  `history-queue-query.test.ts` run had one failure in its existing cloud
  worker operation-scope test, outside this UI diff. Playwright overlay and
  form suites could not reach UI assertions because local login remained
  disabled while the Turnstile challenge was unavailable; the first tests
  timed out in their login hooks. No browser UI PASS is claimed.
- UI status below is separate from Backup & Restore security acceptance, which
  remains **PARTIAL/BLOCKED**. Scheduled Full System backup at 20 Dec 2026
  02:00 WIB remains unchanged.

### Final recovery and cleanup follow-up — 2026-12-19

- **MFA discrepancy resolved without reset.** Read-only aggregates show 13
  operational users, one verified `twoFactor` record, and one user with
  `two_factor_enabled=true`. The factor was created at `2026-12-18
  23:40:06Z`. The restored `hafta-restore-db` snapshot still has 13 users and
  zero factors. This explains the earlier zero-factor observation as snapshot
  age; it does not indicate that the owner’s current enrollment failed. No MFA
  secret, backup code, identity, or session value was read. No reset or
  reenrollment was performed. The older restored copy still cannot prove MFA
  login until an isolated auth runtime is exercised with a current snapshot.
- **Temporary R2 content/checksum comparison.** Existing private read-only
  credentials confirmed all five objects (12,077 bytes) in each of
  `haftafisio-emergency-source`, `haftafisio-emergency-drill`,
  `haftafisio-offline-recovery`, and `haftafisio-cutover-test` match an object
  in a permanent bucket by actual SHA-256 and byte count (20/20 objects). All
  metadata matches for `emergency-source` and `cutover-test`. For
  `emergency-drill` and `offline-recovery`, the only metadata difference is
  `Content-Type`: temporary copies use `application/octet-stream`, while
  permanent matches use `image/png` or `application/pdf`. Those two buckets
  are not marked deletion-eligible until the specific MIME values are matched
  against signed document inventory. Source code contains no runtime consumer
  references to the four names; provider-side consumer and token dependency
  checks remain unavailable. No bucket or token was removed.
- **Emergency backup bucket classified.** `haftafisio-emergency-backups` has
  45 objects / 1,195,920 bytes across eight unique references:
  `BKP-20261214-8RZ7RV` (2 objects), `BKP-20261214-BKRY9K` (6),
  `BKP-20261214-R5HDPN` (2), `BKP-20261214-VDSFQZ` (7),
  `BKP-20261214-XRG5TV` (7), `BKP-20261215-88T4TT` (7),
  `BKP-20261215-SD4JNS` (7), and `BKP-20261218-M6K8DY` (7). All eight
  encrypted manifests decrypted in memory with the retained `sandbox-k1`
  key; HMAC signatures validated, all archives were present with encrypted
  SHA-256 matching the manifest, and all listed encrypted document objects
  passed byte-count and SHA-256 verification. Provenance is `development` for
  8RZ7RV, BKRY9K, R5HDPN, XRG5TV and M6K8DY; `unknown` for VDSFQZ, 88T4TT and
  SD4JNS. Their manifests do not establish the canonical Hafta operational
  source identity, so keep them outside the operational backup history.
  M6K8DY is unique evidence for a prior
  application-ready recovery and must be retained. The other seven are unique
  signed historical artifacts without independent permanent copies; retain
  them until the owner explicitly disposes of that evidence. Keep this bucket
  and the keyring; no object was copied, deleted, or mixed into operational
  history.
- **Emergency-candidate R2 remains unknown.** Five existing credential
  profiles returned 403 to read-only LIST on `haftafisio-emergency-candidate`.
  This establishes only that those credentials cannot list the bucket, not
  that it is empty. No token was created. A currently valid bucket-scoped
  credential or Cloudflare control-plane access is required to inspect it.
- **Control-plane authentication attempt and local credential mapping.** No
  `neonctl`, `neon`, `cf`, or `wrangler` executable, provider API token in
  process environment, or Neon API credential in the private configuration
  directory was available. An authenticated Chrome session has Cloudflare and
  Neon consoles open, but JavaScript execution through AppleEvents is disabled
  and System Events denied accessibility; no cookie or browser profile
  credential was read. macOS Accessibility permission for the inspection
  process is now trusted, but Chrome exposes only browser chrome (not page
  content) through its accessibility tree. Screen capture was explicitly
  requested via `CGRequestScreenCaptureAccess`; macOS returned false and its
  Screen Recording privacy pane was opened for owner approval. No screenshot
  has been captured. The official Neon CLI login was started then canceled
  before authorization because its OAuth request includes organization/project
  create, update, and delete scopes, broader than this read-only inspection.
  It did not complete login or save a Neon credential. Existing private R2
  profiles map the temporary buckets as follows: source —
  `emergency-source-r2-v2.env`, `emergency-source-reader.env`,
  `emergency-sandbox.env`, and `disaster-recovery-runner.env`; drill —
  `emergency-drill-r2.env`, `emergency-offline-recovery.env`, and the preserved
  `emergency-sandbox-pre-normalization-*.rollback.env`; offline —
  `offline-recovery-r2.env`, `phase-3-5-offline-20261215.env`, and
  `emergency-offline-recovery.env`; cutover — `cutover-test-target.env` and
  `cutover-test-offline-recovery.env`. These are retained local recovery/test
  profiles, not evidence of running app consumers. No profile credential was
  revoked or removed. The account-level 15-token inventory and provider-side
  consumer/configuration checks remain blocked on a minimally scoped official
  read-only control-plane credential. Cloudflare inventory needs `Account API
  Tokens Read` plus read-only R2 access. Neon has no documented read-only
  project API key: a project-scoped key has Editor permissions on one project.
  Four such project-scoped keys would be needed for the four test projects;
  none has been created or requested.
- **Neon cleanup identity remains control-plane gated.** Historical IDs
  supplied for verification are `wild-hall-89428137` (`hafta-restore-test`),
  `patient-cherry-01338223` (`hafta-cutover-test`),
  `super-lab-73071718` (`hafta-emergency-drill`), and
  `hidden-thunder-43118767` (`hafta-offline-recovery`). Existing direct DB
  configs/prior catalogs corroborate database names for three projects, but
  no current Neon control-plane identity or consumer check was possible
  because no Neon API credential/CLI profile exists. These remain
  owner-supplied historical IDs, not a verified current deletion set. The
  existing private profiles/policies still reference these test resources
  (`cutover-test-*`, `emergency-drill-*`, `offline-recovery-*`, and
  `phase-3-5-offline-*` under `~/.config/hafta`) and were preserved. No project
  was changed.
- **Recovery acceptance remains partial.** The accepted restore, strict-empty
  guard, snapshot, constraints, document checksum/reference checks, and
  historical quarantine evidence remain PASS and were not repeated. Existing
  synthetic guard tests cover authorization, storage retry, emergency
  eligibility and freeze/cutover rules; they do not establish provider-level
  storage-fault behavior, direct-writer containment, session invalidation, or
  actual cutover/rollback. No write freeze, quarantine release, session
  invalidation, cutover, or rollback was run against an active database. The
  valid restore target was left untouched. UI implementation is tracked
  separately below; this does not change recovery security acceptance.

### Vercel cloud worker follow-up — 2026-12-19

- **Worker code compatibility updated, cloud execution NOT ACCEPTED.** The
  owner-provided Vercel screenshot identifies project `cln-haftateraphys`, team
  `joey998's projects`, Hobby plan, `master` production branch, `develop`
  development branch, Fluid Compute enabled, 1 vCPU / 2 GB, existing region
  `iad1`, requested worker region `sin1`, and 300-second maximum. The worker
  route now declares `maxDuration=300`; `vercel.json` applies 300 seconds and
  `sin1` to only `app/api/backup/worker/route.ts`. Its request-scoped execution
  budget stops PostgreSQL/R2 operations at 240 seconds and reserves up to 45
  seconds for failure cleanup, job state, audit and notification, with 15
  seconds left before the 300-second platform limit. Scheduler auth remains
  `CRON_SECRET`; worker dispatch auth remains the separate
  `BACKUP_WORKER_AUTH_SECRET`. The focused budget test passed (1/1) and
  `pnpm typecheck` passed.
- The existing static Vercel Schedule is every 15 minutes in
  `Asia/Jakarta`, HTTP `GET /api/cron/backup-scheduler`; the handler validates
  `CRON_SECRET`, and `runBackupScheduler()` dispatches through the existing
  `BACKUP_WORKER_URL` using the distinct worker bearer secret. Vercel Schedules
  supports Preview and path targets, and path invocation includes the legacy
  `CRON_SECRET` bearer header when configured. Preview schedules require an
  explicit run/enable in the dashboard. The authorized Vercel CLI confirmed
  zero registered schedules both for the default namespace and Preview branch
  `develop`; the source schedule has not been registered by a deployment.
  No cloud invocation or heartbeat is evidenced.
- **Plan eligibility blocks any Hafta deployment now.** The authorized CLI
  confirmed team `joey998s-projects` is on Hobby and project
  `cln-haftateraphys` (`prj_EjkZWF7Mo6CAZHgm9xwSgvwhC2Qs`) is linked to
  `9Alpha9/cln-haftateraphys`, with `master` as production branch. Vercel Terms restrict
  Hobby to personal/non-commercial use. Hafta is a clinic application, but
  whether this use is commercial has not been independently confirmed; until
  the owner confirms non-commercial eligibility or selects an eligible plan,
  do not deploy/use this project on Hobby. This is a provider eligibility
  gate, not a worker-code workaround. Hobby's 300-second maximum is now
  reflected in code/config; the Pro/Enterprise 800-second allowance is no
  longer assumed for this project.
- **Linux PostgreSQL binary provenance and ABI verified; Vercel execution not
  yet proven.** Public npm tarball SHA-512 matches `pnpm-lock.yaml`, and the
  installed `pg_dump`, `pg_restore`, and `psql` SHA-256 hashes match the registry
  archive byte-for-byte. `file` identifies all three as executable ELF64
  x86-64 binaries. A local ELF dynamic-section parse found only system
  `libc.so.6` and `libm.so.6`; package metadata states libpq is statically
  linked. The package pins PostgreSQL 18.7.1 (the binary reports PostgreSQL
  18.7), uses no JS dependencies, and is about 4.1 MB unpacked. It is an
  optional Linux-only dependency, selected only on Vercel Linux x64. Next
  output-file tracing includes the package for the worker route. Docker,
  Podman, Lima and QEMU are not installed, so these ELF binaries cannot execute
  on this Mac. No actual Vercel function bundle/runtime test was run; that
  remains open. No operational backup or restore was rerun.
- **Function duration and scratch space remain bounded independently.** The
  actual project is Hobby, so `maxDuration=300` is correct; the in-process
  budget spends at most 240 seconds on work, reserves up to 45 seconds for
  cleanup/status and leaves 15 seconds for response. Current Vercel docs show
  5 GB large functions are beta and require Fluid Compute (and opt-in for an
  existing project); Node functions can reach 1,800 seconds only on Pro or
  Enterprise with eligible runtimes/Fluid Compute, while Hobby remains capped
  at 300 seconds. Those limits do not remove the 500 MB writable `/tmp`
  ceiling. Restore now checks available scratch space before downloading the
  encrypted archive and again before rendering SQL, reserving 32 MiB and
  refusing work above a conservative 450 MiB budget. The SQL expansion check
  uses a 4x archive-size estimate; it is a fail-safe preflight, not a proof for
  arbitrary future database sizes. No target transaction starts if either
  preflight fails. Larger archives still require a measured deployment run or
  a streaming restore implementation before acceptance. [Vercel function
  limits](https://vercel.com/docs/functions/limitations), [large function
  beta](https://vercel.com/changelog/vercel-functions-can-now-be-up-to-5-gb-in-package-size),
  [30-minute duration](https://vercel.com/changelog/vercel-functions-can-now-run-up-to-30-minutes),
  [runtime `/tmp` limit](https://vercel.com/docs/functions/runtimes).
- **Protected Preview self-dispatch is now constrained in code.** On Vercel,
  `BACKUP_WORKER_URL` must match the current `VERCEL_URL` origin and the exact
  `/api/backup/worker` route, so a Preview cannot dispatch credentials or jobs
  to Production or another deployment. The existing dispatcher adds
  Vercel's `x-vercel-protection-bypass` header only for that same origin when
  the platform system variable is available; the worker still requires the
  separate `BACKUP_WORKER_AUTH_SECRET`. The automation bypass secret is
  project-scoped and must be enabled only after owner review. No secret values
  were created, copied, or exposed in this batch.
- **Local source triage and cleanup:** the worktree now has 180 changed/untracked
  entries (the owner-reported ~176 before this batch plus current changes).
  Inventory grouping: 31 backup backend, 11 backup UI, 34 tests, 13 docs,
  2 report/evidence files, and 89 other application/source/config entries.
  The non-backup changes are retained; do not deploy this mixed worktree or
  discard owner changes. The two report PDFs and existing evidence directories
  are preserved because uniqueness/dependency has not been disproven. No
  changed path matches `.env`, plaintext dump, encrypted dump, PEM, or key
  artifact patterns; `.env.example` is the only changed env-named file and
  contains templates. Safely removed only generated `tsconfig.tsbuildinfo`
  caches in two stale `/private/tmp` copies and one empty temporary `hafta-shots`
  directory. Source snapshots, `.next` outputs, private configuration, PDFs,
  evidence, stash and all 180 repository changes remain. Disk began at 3.1 GiB
  free and is now 5.8 GiB. The active app uses a 3.7 GiB `.next` tree and 1.7
  GiB `node_modules`; the global pnpm cache/store are 533 MiB/1.7 GiB and were
  retained because they may serve other projects. A local build requires about
  15–20 GiB headroom, so no build was attempted. The existing GitHub Actions
  workflow runs on push-to-`develop` or PR only, has no `workflow_dispatch`,
  and GitHub CLI is unauthenticated. Its workflow cannot build these unpushed
  local changes without violating the no-push rule. Vercel remote build creates
  a deployment; none was authorized. Verification: TypeScript PASS; focused
  timeout/budget tests 2/2 PASS (from the previous source-validation run);
  same-origin dispatch simulation PASS; frozen pnpm lockfile PASS; binary
  provenance/checksums PASS; `git diff --check` PASS.
- **Provider cleanup disposition:** latest SHA-256, signed MIME-inventory,
  and metadata results are in the follow-up above. The four duplicate-content
  R2 buckets can be proposed to the owner for deletion only after the external
  consumer/token-dependency check. `haftafisio-emergency-backups` retains
  eight unique signed artifacts (one linked to historical application-ready
  recovery); `haftafisio-emergency-candidate` cannot be listed by available
  credentials. The owner supplied four Neon project IDs, but none could be
  checked against current Neon control-plane identity from this environment.
  No provider resource or token was deleted.
- **Environment contract mapped; cloud bindings incomplete, no values
  displayed or copied.** Production variable names include `DATABASE_URL` and
  `R2_*`, but not `DIRECT_URL`, `BACKUP_R2_*`, encryption keyring,
  `CRON_SECRET`, `BACKUP_WORKER_URL`, or `BACKUP_WORKER_AUTH_SECRET`. The CLI
  confirmed no Preview variables for `develop`. Production secret values
  cannot be pulled by the CLI, so the value of `ALLOW_SUPER_ADMIN_BOOTSTRAP`
  remains unknown and must be checked in the dashboard without copying it.
  Project protection status reports SSO protection for all deployments except
  custom domains, Git fork protection on, and password protection off. This
  does not prove an isolated Preview is safe for backup execution. Existing
  names are `DATABASE_URL` / `DIRECT_URL`; documents `R2_*`; backup
  `BACKUP_R2_*`; isolated recovery `BACKUP_TEST_DATABASE_URL`,
  `BACKUP_TEST_DATABASE_TARGET`, `BACKUP_TEST_R2_*`, `BACKUP_TEST_R2_TARGET`,
  and `BACKUP_TEST_RESTORE_ENABLED`; encryption keyring
  `BACKUP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY_ID`,
  `BACKUP_ENCRYPTION_KEYS` (retain `k1`); scheduler `CRON_SECRET`; and worker
  `BACKUP_WORKER_URL` / `BACKUP_WORKER_AUTH_SECRET`. Migration and Super Admin
  bootstrap are explicit `db:migrate` / `db:seed:superadmin` commands, not
  automatic `build` script steps. Production bindings shown by the owner are
  incomplete. No operational credentials were added to Preview, and there is
  no evidence that Preview has isolated bindings or that email/Turnstile
  settings are safe there.
- No Vercel deployment, production promotion, domain/Coming Soon change,
  credential change, provider cleanup, backup, or restore was performed.
  The current develop checkout is 15 commits ahead of origin and contains 180
  modified/untracked entries, many outside this Backup & Restore scope. A Vercel
  Preview deploy from this worktree would include unrelated changes, so deploy
  only after reviewing an approved develop commit or otherwise preparing a
  scope-limited deploy source. No push to `master` was made.
  CLI access was verified in this batch; no project setting was changed. Cloud
  acceptance remains blocked by plan eligibility, absent Preview bindings,
  zero registered schedules, unexecuted Vercel build/native binary proof,
  `/tmp` capacity acceptance, and the unsafe dirty deploy source above.
  References: [Vercel commercial-use terms](https://vercel.com/legal/terms),
  [Vercel Schedules](https://vercel.com/blog/introducing-vercel-schedules),
  [Function limits and bundle size](https://vercel.com/docs/functions/limitations),
  [Runtime `/tmp` storage](https://vercel.com/docs/functions/runtimes).

### Recovery readiness correction

- **Correctness defect found and corrected:** recovery readiness previously
  accepted a recent historical isolated restore even when current test targets
  were disabled/unavailable. Readiness now consumes the live target probe and
  only considers restore records whose target identity exactly matches a
  currently configured target. A missing current target or matching restore
  keeps readiness at `WARNING`; historical restore evidence remains in history
  and is not discarded. Existing recovery target guards remain fail-closed.
- The recovery page shares its live target probe with the readiness query, so
  the status is based on the same request's current availability result.
- Focused regression coverage in the existing readiness and recovery evidence
  test files: **28/28 PASS**. `pnpm typecheck`: **PASS**.

### Deferred recovery UI backlog

All 13 UI implementations are complete. **Browser acceptance remains
BLOCKED** because the local Playwright login fixture cannot pass Turnstile.
Owner screenshots remain as the original defect evidence; no new screenshots
are claimed.

| ID | Deferred issue | Status | Evidence |
| --- | --- | --- | --- |
| UI-BR-001 | Production Recovery Target Identity: resolve the target automatically from valid backend configuration; remove manual target identifier entry. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Server derives the validated identifier; connection strings and credentials are not rendered. |
| UI-BR-002 | Recovery History Select: fix status/type filter placement, collision, rounded corners, active border, and clipping. Track with UI-BR-008 and UI-BR-010 as one global dropdown fix. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Existing AppSelect/global Select retained; active selection uses HAFTA orange and shared positioning. |
| UI-BR-003 | Recovery History Redesign: clean hierarchy, readable typography, regular spacing and status pills, and relevant icons. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Responsive rows retain status/integrity badges, backup type icon, and actions. |
| UI-BR-004 | Recovery Detail Modal: simple, responsive, clean global Dialog layout. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Existing global Dialog presents responsive summary, lifecycle, and audit sections. |
| UI-BR-005 | Recovery History Pagination: integrate pagination with search and filters using the existing component. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Backend applies search/status/type/page; filter changes clear the page parameter. |
| UI-BR-006 | Delete Backup Schedule: confirmation, authorization, audit, active-job guard; retain backup and activity history. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | ConfirmDialog, server permission/version/active-job guard, and atomic audit; no schedule was deleted. |
| UI-BR-007 | Number Input: hide native spinners; integer-only retention bounds; reject exponent, signs, decimal, and invalid input across typing, paste, and backend validation. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Shared NumberInput enforces text-only digits and field bounds; server integer schemas remain enforced. |
| UI-BR-008 | Dropdown Scrollbar Clipping: keep Select scroll thumb within rounded corners, including in Dialog. Track with UI-BR-002 and UI-BR-010 as one global dropdown fix. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Global Select/Menu use available-height sizing, rounded popup clipping, and inset scrollbar styling. |
| UI-BR-009 | Backup Type Icons: add relevant icons to Database, Documents, and Full System choices and selected values. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Shared BackupTypeIcon appears in type options and selected values. |
| UI-BR-010 | Global Dropdown Menu: fix three-dot menu shrinking, collision, placement, available height and viewport handling; scroll only if needed. Track with UI-BR-002 and UI-BR-008 as one global dropdown fix. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Global menu retains shared locked-side positioning and available-height/internal-scroll constraints. |
| UI-BR-011 | Backup Detail Modal: responsive layout with fewer borders and grouped backup, scope, integrity, technical metadata, activity, and recovery details. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Existing detail dialog uses responsive sections and reduced border density. |
| UI-BR-012 | Backup Lifecycle Timeline: accurate historical states and original timestamps; no spinner on completed stages. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Historical event badges are static; stored timestamps display seconds when present. |
| UI-BR-013 | Searchable Backup Combobox: backend-backed backup choices with reference, type, trigger and WIB timestamp; search, selection, reset and suitable pagination. | IMPLEMENTED — BROWSER ACCEPTANCE BLOCKED | Search/reset/select/pagination operate on server-authorized verified choices with reference/type/trigger/WIB labels. |

### Infrastructure ownership backlog

| Asset | Current owner/manager | Status | Next approved point |
| --- | --- | --- | --- |
| Neon | Hafta | DONE | Keep operational and recovery branches in the Hafta project. |
| Cloudflare | Hafta | DONE | Keep the four permanent buckets and their minimum-scope credentials. |
| GitHub repository `9Alpha9/cln-haftateraphys` | 9Alpha9 | TRANSFER PENDING | Transfer only after Backup & Restore, cleanup, and reviewed develop commit/push; not authorized in this batch. |
| Vercel project `cln-haftateraphys` | Managed by Joey / `joey998s-projects` | DEFERRED | Confirm plan eligibility and authorize a scope-reviewed deployment before changing bindings or deploying. |
| Brevo and domain | Ownership not verified | VERIFY LATER | Check after GitHub ownership transfer; no change in this batch. |

### Current execution blockers

- **Schedule persistence: PASS.** Read-only query of the Hafta database confirms
  `Full system harian` is the only enabled `FULL_SYSTEM` schedule. It is
  `DAILY`, `02:00`, `Asia/Jakarta`, with next run
  `2026-12-19T19:00:00Z` (20 Dec, 02:00 WIB). The other Full System row is
  disabled. No duplicate active Full System schedule exists.
- **Local scheduled Full System backup: PASS; cloud automation: BLOCKED.** Owner enabled the existing
  `Full system harian` schedule through the authenticated UI. At its real due
  time, the authenticated existing scheduler route returned `due=1`,
  `enqueued=1`, `skipped=0`, `missed=0`; the existing CLI worker completed
  `BKP-20261218-KQVDJ2` as `FULL_SYSTEM / SCHEDULED / COMPLETED / VERIFIED`
  in 10.4 seconds; its encrypted artifact is 200,686 bytes, with 31 tables and
  one 27,552-byte document. The existing restore CLI independently verified the stored
  backup evidence and recovery point `2026-12-18T20:00:23.469Z`, after
  migration 0040. The encrypted manifest records
  `sourceEnvironment=unknown` and `migrationVersion=null`; independent read-only
  provenance checks confirm the worker source URL resolves to Hafta project
  `withered-dream-57860833`, operational branch ID `br-round-sea-a1rji180`,
  database `hafta-fisioterapi-db`, and its latest migration hash is 0040 before
  the recovery point. This missing manifest labeling is retained as a metadata
  limitation; the backup artifact itself was not edited.
- **Neon recovery target: RESTORE ACCEPTANCE PASS.** Owner-provided private connection resolved
  to project `withered-dream-57860833`, branch ID `br-blue-dew-a1gty62l`, and
  endpoint `ep-patient-dawn-a1crgvvc`; the branch name `hafta-recovery`, type
  `data and schema`, and `Auto-delete: Never` are owner-attested. Only that
  branch was changed. Role `hafta_restore_owner` has LOGIN with all elevated
  flags false and no memberships. Database `hafta-restore-db` is owned by
  branch-local `neondb_owner` so the restore login can have `TEMP=false`; the
  restore role has only database CONNECT/CREATE and `public` schema USAGE/CREATE.
  It cannot connect to the branch's cloned `hafta-fisioterapi-db`. PUBLIC
  CONNECT/TEMP was revoked only on that cloned sibling database. The target
  strict-empty inventory was zero before the test restore; the target now
  contains the verified isolated restore and must not be reused until an
  administrator safely resets it after evidence review. `btree_gist` 1.8 is
  available and trusted.
  The app's current target allowlist check passes and the target endpoint differs
  from the operational application endpoint.
- **R2 restore target credential: ACTIVE, narrow scope verified.** Existing `.env` credentials
  pass the read-only positive LIST check for `haftafisio-restore-test` and are
  rejected by both operational buckets. This confirms the configured access
  key is currently valid and bucket-scoped. The provider token display name
  `hafta-recovery` and Forever TTL remain owner-attested; S3 access cannot
  report token label/expiry, and no Cloudflare account-token credential is
  available here to query those fields. No token was created or revoked.
  Before the successful restore the bucket held two historical objects totaling
  55,104 bytes; those objects remain preserved, alongside the one restore
  object recorded below.
- **Four permanent R2 credentials: ACTIVE, bucket-isolated LIST scope PASS.**
  Each existing credential successfully listed its own bucket and received
  HTTP 403 when tested against the other three permanent buckets. This is a
  read-only scope check; it does not assert write permission or provider token
  display names/expiry. `haftafisio-disaster-recovery` currently contains 5
  objects totaling 12,077 bytes; no object key or content was read or changed.
  Cloudflare dashboard token labels and Forever TTL still require the owner UI
  check below. The 15 Account API Token names/IDs/scopes as a complete account
  inventory remain unavailable.
- **Application target probe: PASS.** `pnpm backup:verify-config` reported
  TEST_DATABASE_TARGET, TEST_DOCUMENT_TARGET and TEST_FULL_SYSTEM_TARGETS
  PASS; overall required checks 10/10 PASS. The target-only role and URL are
  stored in `$HOME/.config/hafta/restore-test.env` (mode 0600); local Next is
  running with this file loaded. The local CLI worker was stopped gracefully
  after read-only queue inspection found no queued or active backup jobs. Operational
  `DATABASE_URL` and permanent bucket credentials were not changed.
- **Production worker without Mac: BLOCKED by missing production proof and native binaries.**
  Local `.env` has no `BACKUP_WORKER_URL` or `BACKUP_WORKER_AUTH_SECRET`, and
  Vercel project access/link is absent, so production bindings, plan, deployment
  and schedule execution history cannot be verified. The local worker CLI was
  stopped gracefully after confirming there were no queued or active backup
  jobs; the localhost application remains running. Current `vercel.json` uses
  a valid 15-minute Vercel Schedule path target for
  `/api/cron/backup-scheduler`; the route checks `CRON_SECRET` and queues jobs.
  The latest database scheduler heartbeat is `2026-12-18T20:00:22.307Z`; no
  later cloud execution/heartbeat is evidenced. The worker heartbeat seen at
  20:35 UTC belonged to the local CLI and was stopped gracefully after queue
  inspection. Consequently there is no current non-Mac worker heartbeat.
  The existing HTTP worker route runs `processNextBackupJob` in Node and calls
  `pg_dump`, `pg_restore` and `psql` as system commands. Those Linux binaries
  are not in the repository/deployment source; the only verified executables
  are local PostgreSQL 18.7 binaries. Thus the current local scheduled PASS
  does not prove cloud worker execution. Recent actual workload is small
  (200,686-byte encrypted backup; 10.4 seconds), and below Vercel Node's
  documented 500 MB `/tmp` scratch limit, but future database/document growth
  is not bounded by this sample. The later owner screenshot confirms Hobby,
  Fluid Compute, and a 300-second maximum; worker route duration and region
  were updated in source. Vercel Schedules invokes a private Function, HTTP
  path, or Queue topic; it does not provide a Dockerfile command runner. The
  existing Next/Vercel function has no Linux PostgreSQL client binary bundle,
  and no deployment was performed or authorized. A Vercel Preview acceptance
  remains blocked by commercial Hobby ineligibility, lack of provider login,
  and unverified runtime binary availability.
  `BACKUP_WORKER_AUTH_SECRET` remains distinct from `CRON_SECRET`.
  References: [Vercel Schedules](https://vercel.com/blog/introducing-vercel-schedules),
  [schedule limits](https://vercel.com/docs/schedules/limits),
  [function duration limits](https://vercel.com/docs/functions/configuring-functions/duration),
  [runtime temporary storage](https://vercel.com/docs/functions/runtimes).
- **Restore overwrite guard and isolated Full System Restore: PASS.** The test
  worker previously enabled `pg_restore --clean` for ordinary isolated tests;
  only the emergency-candidate path required an empty database. Every isolated
  database restore now requires strict emptiness and runs without `--clean`.
  This prevents a retry from overwriting a prior test target. A target is
  single-use until safely reset by its administrator after evidence review.
  Focused backup/security/scheduler/readiness/recovery regression: **88/88
  PASS**; `pnpm typecheck` and scoped `git diff --check`: **PASS**. Provider
  restore `RST-T-20261218-72191C` completed for source
  `BKP-20261218-KQVDJ2` on the isolated `hafta-recovery` target. Evidence
  records 30 tables, 57 validated foreign keys, matching database snapshot,
  one restored document (27,552 bytes) with checksum/byte/metadata checks
  verified, and one document reference checked with zero missing. The first
  three attempts failed with `permission denied for schema public`; each
  transaction rolled back and strict emptiness was rechecked. The missing
  `CREATE` grant was applied only to `public` in `hafta-restore-db`; the fourth
  attempt passed. The two pre-existing R2 objects (55,104 bytes) were preserved;
  one object for this restore was added. Failed-attempt records remain audit
  evidence. `postgres.ts` surfaces only a sanitized PostgreSQL error summary.
- **`frozen` exception: NOT REPRODUCED in current runtime.** Authenticated GETs
  to `/dashboard/backup-recovery?tab=recovery` returned HTTP 200 after the
  server compiled the current source. Historical dev logs only retained the
  error boundary/logger frame, not the originating exception stack, so there
  is no sanitized root-cause stack to support a code change. The fail-closed
  freeze guard was not changed.
- **Recovery/security remainder: PARTIAL.** Current restore target identity,
  branch-local ACL isolation, strict-empty guard before the accepted restore,
  database snapshot, document checksum/reference evidence, and application
  readiness target matching remain PASS as previously recorded. Full provider
  disaster recovery is not established by a branch in the same Neon project.
  Authenticated application sign-in/MFA and cross-role document access against
  the restored target remain unaccepted; this pass established read-only
  authentication aggregates and synthetic authorization guards only. The
  operational database now has one verified MFA factor, while its older
  restored snapshot has none (see current follow-up above). Live R2 timeout/retry fault
  acceptance, live emergency eligibility, provider-level write
  freeze/session invalidation, and actual cutover/rollback still lack provider
  evidence. No destructive operation, guard weakening, or new restore was
  performed. The target now has valid restore contents and must not be reset or
  reused before preserving and reviewing its evidence.
- **Recovery checks this pass (historical snapshot):** targeted local guard suites passed **40 tests**
  across recovery freeze state, quarantine release protocol, document download
  authorization, R2 timeout propagation, emergency recovery/RPO; one optional
  test was skipped. These use synthetic fixtures and do not establish provider
  behavior. A read-only query of `hafta-restore-db` confirmed database
  `hafta-restore-db`, role `hafta_restore_owner`, PostgreSQL 18.7, and the
  Better Auth `users`, `accounts`, `sessions`, and `twoFactor` tables. It found
  13 users, 13 accounts, 104 sessions, and 0 `twoFactor` rows. A read-only
  aggregate on the operational database returned the same counts. Role counts
  also match: 7 USER, 3 THERAPIST, 1 SUPER_ADMIN. This supports restored
  authentication/role data parity at that snapshot; current operational MFA
  enrollment is recorded in the follow-up above. No records were inserted or
  changed during those checks.
- **Temporary R2 evidence classification updated from live metadata.** Read-only
  LIST of all four permanent buckets found: documents 1 object / 27,552 bytes;
  backups 28 / 1,751,598 bytes; restore-test 3 / 82,656 bytes; disaster-recovery
  5 / 12,077 bytes. The five objects in each of
  `haftafisio-emergency-source`, `haftafisio-emergency-drill`,
  `haftafisio-offline-recovery`, and `haftafisio-cutover-test` (12,077 bytes per
  bucket) all have a matching ETag and size in at least one permanent bucket.
  Their content is therefore duplicated; no object body was downloaded. The
  current application/source trees contain no literal dependency on those four
  temporary bucket names. These four buckets are eligible to be proposed for
  owner-approved deletion after Cloudflare confirms there is no active external
  consumer. Their bucket-scoped API token IDs/current consumers are still not
  mapped, so tokens must be handled separately and not revoked blindly.
- **Unique historical backup objects must stay.**
  `haftafisio-emergency-backups` contains 45 objects / 1,195,920 bytes,
  including encrypted backup and manifest objects for
  `BKP-20261214-8RZ7RV`, `BKP-20261214-BKRY9K`,
  `BKP-20261214-R5HDPN`, `BKP-20261214-VDSFQZ`,
  `BKP-20261214-XRG5TV`, `BKP-20261215-88T4TT`,
  `BKP-20261215-SD4JNS`, and `BKP-20261218-M6K8DY`. None of these references
  has an object in permanent bucket `haftafisio-db-backups` (28 objects listed).
  Keep these ciphertexts, manifests, and their decryption/signature evidence;
  do not delete this bucket or its credential until each artifact has been
  independently verified and retained elsewhere. The emergency-candidate
  bucket remains unlisted because no matching existing credential is available.
- **Neon test DB state:** read-only connections through existing private configs
  confirmed `hafta-cutover-test` (endpoint `ep-empty-pond-bih5a5co`, 30 public
  tables, 11,116,544 bytes), `hafta-emergency-drill`
  (`ep-tiny-shape-bi7al8hb`, 30 tables, 11,083,776 bytes), and
  `hafta-offline-recovery` (`ep-morning-sea-bio3qn3o`, 30 tables, 11,083,776
  bytes); each has a migration table. No rows were queried. Project IDs for the
  latter two remain unknown. `hafta-restore-test` project ID
  `wild-hall-89428137` and `hafta-cutover-test` project ID
  `patient-cherry-01338223` are present in historical provider evidence;
  current control-plane identity and active consumers were not available.
  These Neon projects are not yet deletion-eligible: the populated schemas,
  unknown consumer state, and (for two projects) unknown IDs prevent a precise
  safe deletion set. No project was changed.
- **Cleanup: four R2 buckets are content-eligible for owner approval; no
  deletion was executed.** Read-only R2 inventory
  using existing private profiles confirms 5 objects / 12,077 bytes in
  `haftafisio-emergency-source`, 45 / 1,195,920 bytes in
  `haftafisio-emergency-backups`, and 5 / 12,077 bytes in each of
  `haftafisio-emergency-drill`, `haftafisio-offline-recovery`, and
  `haftafisio-cutover-test`. The candidate bucket has no matching existing
  private profile and remains uncounted. Token identities/scopes and consumers
  are not available. The four content-duplicate buckets are eligible for owner
  approval after a final external-consumer check; the unique emergency-backups
  bucket and unlisted emergency-candidate bucket are not eligible. No resource
  or credential was removed.
- **Infrastructure ownership:** Neon and Cloudflare are owner-attested as Hafta
  assets. GitHub repository transfer from `9Alpha9` remains pending in the
  agreed later sequence. Vercel remains managed by Joey; it stays on Hobby and
  must not be used for Hafta commercial operations. Brevo/domain ownership
  verification remains deferred. No transfer was attempted here.

### Final cleanup disposition

- **Retain:** Neon project `withered-dream-57860833`, branches
  `hafta-fisioterapi` and `hafta-recovery`; role `hafta_restore_owner` and the
  populated restore target until its evidence is dispositioned; permanent R2
  buckets `haftafisio-documents`, `haftafisio-db-backups`,
  `haftafisio-restore-test`, `haftafisio-disaster-recovery`; operational,
  restore, offline-reader and encryption dependencies; audit/evidence history;
  all four existing bucket-scoped credentials whose positive/negative LIST
  checks passed. Existing Git stash remains retained. Preserve all five
  existing disaster-recovery bucket objects (12,077 bytes) and the two original
  restore-test objects (55,104 bytes), plus the new successful-restore object.
- **Eligible for owner approval:** R2 buckets
  `haftafisio-emergency-source`, `haftafisio-emergency-drill`,
  `haftafisio-offline-recovery`, and `haftafisio-cutover-test`. Each has exactly
  five objects (12,077 bytes) whose content ETags and sizes all match existing
  permanent-bucket objects; application source has no literal dependency on
  these names. Before deletion, confirm no external consumer in Cloudflare and
  approve this exact four-bucket list. Do not revoke API tokens until their
  individual IDs, scopes, and last-use/consumers are matched.
- **Not safe to delete yet:** R2 buckets `haftafisio-emergency-backups`
  (45 objects / 1,195,920 bytes; contains the eight unique historical backup
  references listed above) and `haftafisio-emergency-candidate` (object count
  unknown); four candidate Neon projects: `hafta-restore-test`,
  `hafta-cutover-test`, `hafta-emergency-drill`, `hafta-offline-recovery`;
  the 15 Account API Tokens whose current names, IDs, scopes and consumers are
  not in this checkout; and historical emergency/offline reader credentials.
  Two Neon IDs in prior evidence are `wild-hall-89428137` and
  `patient-cherry-01338223`; exact IDs for the other two projects and current
  existence/dependencies remain unverified. Preserve bucket evidence and keys
  before any deletion. Deletion requires current identity/dependency evidence
  and owner approval for the exact resource list.

- **Local files:** removed only `/private/tmp/hafta-phase6-tsconfig.tsbuildinfo`,
  `/private/tmp/hafta-provider-browser-2026-12-18/tsconfig.tsbuildinfo`, and the
  empty `/private/tmp/hafta-shots` directory. These were generated typecheck
  caches/empty temp state; no source, report, evidence, private config,
  encryption key, backup, stash, or the 180 repository changes were deleted.
  The active `.next` tree (3.7 GiB) and `node_modules` (1.7 GiB) were retained
  because localhost:3000 is running. Global pnpm cache/store (533 MiB/1.7 GiB)
  were retained because other workspaces may depend on them. Disk now has 5.8
  GiB free, less than the requested 20 GiB target for an isolated local build. No build
  or remote workflow ran.

### Remaining owner actions

1. **Approve deletion of the four content-duplicate R2 buckets** only after
   confirming no external consumer: open
   `https://dash.cloudflare.com/232219117ba85401d6ea14ec7bc7d5fe/r2/overview`
   → account **Hafta** → **R2 Object Storage**. The exact buckets are
   `haftafisio-emergency-source`, `haftafisio-emergency-drill`,
   `haftafisio-offline-recovery`, and `haftafisio-cutover-test`. Their five
   objects each match ETag and size already present in permanent buckets. Do
   not touch `haftafisio-emergency-backups` or
   `haftafisio-emergency-candidate`, and do not revoke API tokens in this step.
   Reply with approval for exactly these four bucket deletions; no deletion has
   been made. Bucket deletion is irreversible, though duplicate content is
   retained in the permanent buckets.
2. **Provide only the two Neon project IDs still missing from local evidence:**
   open `https://console.neon.tech/app` → organization **Bagian Corps** →
   project `hafta-emergency-drill` → project settings → copy Project ID; repeat
   for `hafta-offline-recovery`. No project change is needed. The other recorded
   IDs are `wild-hall-89428137` (`hafta-restore-test`) and
   `patient-cherry-01338223` (`hafta-cutover-test`). Do not delete any Neon
   project until active consumers and the exact IDs are confirmed.
3. No disk cleanup, Vercel plan change, environment mutation, deployment, or
   additional-cost action is requested. Existing 5.8 GiB free space remains
   below the 20 GiB local Linux build target; this is a specific build blocker.
   Cloud worker remains unaccepted pending eligible hosting and an authorized
   runtime deployment.

## Final operational backup and recovery integration — 2026-12-19

### Verified state

- **Operational Neon connection: PASS (database identity); project ownership:
  owner-attested, not independently control-plane verified.** A sanitized
  read-only SQL query using the existing direct connection returned database
  `hafta-fisioterapi-db`, role `neondb_owner`, PostgreSQL 18. `DATABASE_URL` and
  `DIRECT_URL` resolve to the same database name. The owner supplied the
  transferred project ID `withered-dream-57860833`, branch `hafta-fisioterapi`,
  organization `Hafta`; no Neon API/control-plane credential is configured to
  verify project ID, branch ID, org membership, or live project metadata.
- **Migration 0040: APPLIED AND VERIFIED.** After the backup below passed,
  `pnpm db:migrate` applied only
  `0040_revoke_approved_recovery.sql`. Read-only verification found 41
  migration rows, the latest hash matched the local 0040 SQL, and
  `backup_restore_status.REVOKED` exists. This additive enum change did not
  rewrite operational rows.
- **Operational storage configuration: PASS, read-only.** `pnpm backup:verify-config`
  passed 10/10 required checks using only configured production DB, permanent
  document bucket `haftafisio-documents`, backup bucket
  `haftafisio-db-backups`, AES-GCM keyring, and local PostgreSQL 18.7 tools.
  Signed LIST worked for both permanent buckets. The configured keyring has
  current key ID `k1`; its value was never displayed. This verifies local
  configuration and live bucket access, not Vercel production variables or
  provider token scope.
- **Operational Full System backup: PASS.** Reference
  `BKP-20261218-387C7U` is `COMPLETED / VERIFIED`. The job and signed encrypted
  manifest record `sourceEnvironment=production`, migration `0039`, PostgreSQL
  18.7, database included, AES-256-GCM key ID `k1`, one document from
  `haftafisio-documents`, and document-reference consistency `VERIFIED`.
  Independent read-only downloads confirmed the manifest's stored checksum,
  decryption, HMAC signature, database encrypted and plaintext SHA-256/size,
  31 tables and 249 archive objects, document inventory checksum, encrypted
  and plaintext checksums for the document, and source-object existence.
  Database identity from both configured application and direct URLs was
  confirmed as `hafta-fisioterapi-db` / `neondb_owner` / PostgreSQL 18. No
  restore was run; no new backup was created.
- **Local app and scheduler handler: RUNNING / VERIFIED.** The existing local
  Next.js runtime serves `/login` with HTTP 200 and `/api/health` reports
  `status=ok`, `db=ok`. An authenticated request to the existing scheduler
  handler returned `ok=true`; read-only database verification recorded its
  actual heartbeat at `2026-12-18T18:17:16Z` (2026-12-19 WIB). It found zero
  due schedules and enqueued zero jobs. All three existing application
  schedules remain disabled with no next run; no scheduled backup is proven.
- **Scheduler protection: focused checks PASS; live scheduled execution OPEN.**
  Existing tests passed 31/31 for schedule calculation, queue guards, retry
  timing, and worker timeout. The disposable-PostgreSQL concurrency suite
  passed 10/10, including duplicate enqueue serialization. No test touched the
  operational database. Vercel Schedules configuration in `vercel.json`
  uses the supported named `path` target, `GET`, 15-minute cadence, and
  `Asia/Jakarta`; the handler's `CRON_SECRET` authorization is compatible with
  path schedules. The Vercel project plan and live execution history are not
  accessible here. Vercel documents the 15-minute minimum on Hobby; schedule
  availability and execution history are documented at
  [Schedules configuration](https://vercel.com/docs/schedules/configuration)
  and [Cron migration](https://vercel.com/docs/schedules/migrate-from-cron-jobs).
- **Production worker independent of the owner Mac: NOT VERIFIED.** The
  existing HTTP worker route and dispatch mechanism exist, but the local
  `.env` does not configure `BACKUP_WORKER_URL` or
  `BACKUP_WORKER_AUTH_SECRET`. The currently running worker is the existing
  CLI process on this runtime. Both CLI and HTTP worker require `pg_dump`,
  `pg_restore`, and `psql` on `PATH`; no evidence confirms those tools are
  packaged in the Vercel function. Its route requests `maxDuration=800`, which
  exceeds Vercel Hobby's 300-second maximum; Pro/Enterprise with Fluid Compute
  supports 800 seconds, while eligible functions have a longer-duration beta.
  The project's plan, Fluid Compute setting, environment bindings, and
  function runtime availability are unverified. See
  [Vercel function duration limits](https://vercel.com/docs/functions/configuring-functions/duration).
- **Production host routing: BLOCKED by the deployed site, not a DNS request.**
  `www.haftafisioterapi.web.id/` returns HTTP 200 with title
  `Segera hadir — Hafta Fisioterapi`, while `/login`,
  `/dashboard/backup-recovery`, and `/api/health` return HTTP 404 through
  Cloudflare. The repository's `app/page.tsx` is the full Hafta landing page,
  so the live host is serving a placeholder/other deployment without the
  current app routes. No local `.vercel/project.json` or Vercel CLI is
  available; the exact Vercel project, production branch, root/build settings,
  assigned domains, deployment commit, plan, and production env bindings
  cannot be verified from this checkout. Do not change DNS based on this
  evidence.
- **Sandbox target disabled in local `.env`.** Before running the config check,
  `BACKUP_TEST_RESTORE_ENABLED` was set to `false`, and the testing
  `BACKUP_TEST_DATABASE_URL` / `BACKUP_TEST_DATABASE_TARGET` bindings were
  removed. `.env` remained mode `0600`; no secret value was printed. The
  `BACKUP_TEST_R2_*` credentials were not read or used; their configured bucket
  name is the permanent `haftafisio-restore-test`, but the token scope remains
  unverified. Do not enable restore testing until an approved isolated target
  exists without a Sandbox database.
- **Backup catalog: PASS.** The bucket contains 12 manifests and all 12
  signatures validate. The target manifest is tied to the completed job; its
  operational provenance and artifacts are independently verified above.
- **Scheduler heartbeat: STALE; scheduled backups BLOCKED.** The most recent
  authenticated invocation of the existing `/api/cron/backup-scheduler`
  returned HTTP 200 with zero due/enqueued jobs and wrote
  `backup_scheduler_heartbeat_at=2026-12-18T17:48:33Z`; all three application
  schedules were disabled, so it correctly created no job. A new local
  invocation was attempted on 2026-12-19 but the repository's Next server was
  not listening on port 3000. The existing worker process is still running,
  but it does not itself schedule jobs. `vercel.json` declares the existing
  route every 15 minutes through Vercel Schedules; this source change is not
  deployed. The production host still returns 404 for current application
  routes. Therefore there is no fresh scheduler heartbeat or proven scheduled
  backup yet.
- **Next.js Issues: NOT REPRODUCED; root cause OPEN.** The historical local dev
  log records `Cannot read properties of undefined (reading 'frozen')` in the
  Backup & Recovery dashboard. The current server page always constructs and
  passes the required `emergencyControl` object; the sole `frozen` property
  dereference is in the recovery panel. Reproduction requires the authenticated
  Super Admin recovery tab, which was not available in this session. The two
  dashboard Issue identities/logs were not available, so changing this
  security-sensitive freeze guard without reproduction could weaken a
  fail-closed control. No fix was applied.
- **Primary provider integration: PARTIAL.** Local Turnstile keys are present,
  but the local allowlist is only `localhost,127.0.0.1`; production hostname
  and Cloudflare widget bindings are not verified. Local email provider
  defaults to Resend, not Brevo; production provider binding and live delivery
  are not verified. No email was sent. No credential values were printed.
- **Git reconciliation: local merge completed without loss.** Fetched remote
  `develop`, merged the 29 remote commits into local `develop`, and reapplied
  all prior tracked/untracked work with no conflicts. The original changes are
  also retained in stash `codex-preserve-before-develop-reconciliation-20261219`
  as a recovery copy. Current branch is 15 commits ahead of the fetched
  `origin/develop`; nothing was pushed. The large existing dirty working tree
  remains intact (121 tracked files modified plus existing untracked files at
  this check); nothing was staged, committed, pushed, or deployed. The local
  stash recovery copy remains present. The targeted scheduler/concurrency
  tests above are the only tests run in this continuation; no full build was
  run. Migration 0040 was applied as recorded above; no deployment occurred.

### Cleanup decision

**Current safe deletion set: empty.** Historical evidence
from 2026-12-18 identifies the following six R2 cleanup candidates, matching
the owner's count after excluding the permanent `haftafisio-restore-test`
bucket and the already owner-deleted `hafta-emergency-source-v2`:

- `haftafisio-emergency-source` — 5 historical objects.
- `haftafisio-emergency-backups` — 38 historical objects; preserve/decrypt
  required backup evidence before any disposition.
- `haftafisio-emergency-candidate` — object count unknown; preserve until a
  current inventory is captured.
- `haftafisio-emergency-drill` — 5 historical objects.
- `haftafisio-offline-recovery` — 5 historical objects.
- `haftafisio-cutover-test` — 5 historical objects.

These are candidates for owner approval after fresh counts, object/evidence
preservation, key recoverability, and token-use checks; current existence and
token IDs/scopes are not verified. Do not delete any of them now. Permanent
`haftafisio-documents`, `haftafisio-db-backups`, `haftafisio-restore-test`, and
`haftafisio-disaster-recovery` are explicitly retained.

Historical credential profiles requiring current-use verification before
revoke/removal: `emergency-source-r2-v2.env`, `emergency-backup-r2-v2.env`,
`emergency-offline-reader-v2.env`, and owner-created source rollback/reader
tokens `hafta-emergency-source-rollback` and `hafta-emergency-source-reader`.
Their current provider token IDs, scopes, expiry, remaining consumers, and
whether evidence depends on them are unknown. Do not revoke them automatically;
map them to the six bucket candidates above and preserve required evidence
first.

Historical Neon evidence confirms two exact project identities, not four:
project `hafta-restore-test`
(ID `wild-hall-89428137`, branches `emergency-source` and `emergency-candidate`)
and project `hafta-cutover-test` (ID `patient-cherry-01338223`, branch
`disaster-recovery`). Historical database evidence also lists
`hafta-emergency-source`, `hafta-emergency-target`, `hafta-emergency-drill`,
and `hafta-offline-recovery`; the current mapping of those four databases to
the owner's four project cleanup targets is unknown. These IDs, current
ownership in Bagian Corps, branch expiry/status, and dependencies are stale or
unknown. The only final operational Neon project is owner-identified as
`withered-dream-57860833` under Hafta; do not delete any Neon resource until a
fresh owner-console inventory maps each project/database/branch and confirms
evidence and recovery dependencies have been preserved.

### Remaining owner actions

1. In the local Hafta app → Dashboard → Backup & Recovery → Schedules, enable
   **Database setiap 6 jam** and **Full system harian** using the confirmation
   dialog. Expected: both existing rows show enabled with a next-run time.
   `Dokumen harian` can remain disabled because Full System already includes
   the documents; no duplicate document schedule is needed.
2. In Vercel Dashboard, identify the project currently assigned to
   `www.haftafisioterapi.web.id` and verify Git → Production Branch, Root
   Directory / Build & Development Settings, project plan and Fluid Compute.
   Confirm it is the Hafta Fisioterapi Next.js repository and map its production
   deployment to the intended branch/commit. Check variable presence (do not
   share values) for operational Neon URLs, the four permanent R2 bindings and
   encryption keyring, `BACKUP_WORKER_URL`, `BACKUP_WORKER_AUTH_SECRET`,
   `CRON_SECRET`, production Turnstile (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`,
   `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES`), and Brevo
   (`EMAIL_PROVIDER=brevo`, `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`). The
   intended result is a deployment serving the repo routes, with worker
   `pg_dump`/`pg_restore`/`psql` availability confirmed and duration compatible
   with the actual plan. No Vercel access/link is configured in this session.
3. Provide the two Next.js Issue titles/links or sanitized dashboard/runtime
   details and reproduce the authenticated Super Admin Recovery tab using the
   running local app. Expected: the originating stack identifies whether the
   old `frozen` exception persists; keep recovery disabled while diagnosing.
4. In Cloudflare R2 → buckets/API Tokens and Neon Console → organization
   `Bagian Corps` → Projects, capture current project IDs, bucket counts,
   token IDs/scopes/expiry/consumers, and map the evidence/key dependencies.
   The known six R2 buckets and two Neon project IDs are listed above; four
   Neon database names are historical, but the owner-referenced four project
   identities are not all available. Expected: owner-approved exact deletion
   set and credentials whose revocation is proven safe. No deletion is yet
   eligible.

## Operational infrastructure migration — owner priority 2026-12-18

Historical Phase 8/9 plan retained for audit traceability. It is superseded by
**Final operational backup and recovery integration — 2026-12-19** above. Owner
has completed the Neon project transfer; current project ID is
`withered-dream-57860833`. Do not execute the stale transfer or dump/restore
instructions below, and do not treat the former destination project ID or
owner-action list below as current. Preserve the historical evidence.

Identity verification is **PARTIAL**: a read-only query using the configured
direct URL returned `current_database=hafta-fisioterapi-db`, role
`neondb_owner`, PostgreSQL major version 18. It did not change data or print a
credential. The local `.env` values were not displayed. Neon/Cloudflare/Vercel
control-plane access is unavailable here, so source organization/project ID,
project exclusivity, and destination identity remain unverified. The
destination project ID `autumn-bonus-66714313` is owner-supplied; its live
organization, status, branches, databases, contents, and eligibility have not
been independently verified. Do not infer source exclusivity or target
emptiness from names. Historical R2 inventory on 2026-12-18 lists seven
testing-bucket candidates: `haftafisio-restore-test` (2 objects),
`haftafisio-emergency-source` (5), `haftafisio-emergency-backups` (38),
`haftafisio-emergency-candidate` (count unknown),
`haftafisio-emergency-drill` (5), `haftafisio-offline-recovery` (5), and
`haftafisio-cutover-test` (5). This conflicts with the owner's count of six
remaining buckets; reconcile exact resource IDs and the already deleted
`hafta-emergency-source-v2` in Cloudflare before preparing cleanup. Preserve
that discrepancy as an inventory gate.

### Integrated execution plan (single sequence)

1. **Migrate Neon ownership/data with a fresh encrypted backup.** In Neon Console, verify
   the exact source under organization `Bagian Corps` → project `Bagian Corps
   Projects Data` → database `hafta-fisioterapi-db`, and destination under
   organization `Hafta` → project `hafta-db-documents` / ID
   `autumn-bonus-66714313`. Record sanitized project/branch/database IDs,
   regions, PostgreSQL major versions, roles, extensions, compute/endpoints,
   data size, migration versions, and other application bindings. Ask Neon
   support/Console to confirm transfer eligibility and effects on billing,
   access, endpoints, backups, and integrations. Transfer the project only if
   every database and service in it belongs exclusively to Hafta and Neon
   confirms the transfer is supported. If any application shares the source
   project, move only the Hafta database to the existing destination, after
   verifying its target database is empty or that a separately approved,
   non-overwriting target is available inside that existing project. Never
   copy another application's database. Do not start until source, destination,
   and method are unambiguous. After identity verification and inside the
   approved maintenance window, pause writes and create a fresh operational
   Full System archive in `haftafisio-db-backups` using the existing AES-256-GCM
   key ID/keyring. Preserve all keys needed for new and historical backup
   decryption. Verify manifest signature, encrypted/plaintext SHA-256,
   decryption read-back, `pg_restore --list`, schema/sequence/table counts,
   and document object checksums/reference coverage. A synthetic recovery
   backup does not satisfy this gate. Prefer project transfer only when Neon
   confirms source exclusivity and eligibility; otherwise use encrypted
   custom-format `pg_dump`/`pg_restore` for only `hafta-fisioterapi-db` into a
   verified non-overwriting target in the existing destination. Do not use
   `pg_dumpall` or `--create`; explicitly reconcile Neon role/grant differences.
   Freeze application, worker, scheduler, and external writers for the final
   snapshot. Compare DB fingerprints and critical row counts; validate
   constraints, indexes, extensions, sequences, and the complete Drizzle
   migration ledger. Confirm Better Auth accounts/sessions, MFA factors and
   recovery state, clinical relations, document references, append-only audit
   history, and backup/recovery records. Keep the source intact and read-only
   through the rollback window.

2. **Integrate the main application configuration.** Migration
   `0040_revoke_approved_recovery.sql` is present in the journal and adds the
   `REVOKED` value to `backup_restore_status`; existing evidence only proves
   disposable replay. Read the destination migration ledger and enum first.
   If pending, deploy the reviewed application and apply `pnpm db:migrate`
   against the verified destination under the same backup/approval gates; do
   not use `db:push`. If already present, record it and do not reapply. Ensure
   the main Vercel project uses Hafta's destination for `DATABASE_URL` and its
   direct connection for backup/worker operations; keep `BETTER_AUTH_SECRET`
   compatible so existing sessions/credentials can be handled deliberately.
   Configure server-only `R2_*` for `haftafisio-documents`, `BACKUP_R2_*` for
   `haftafisio-db-backups`, the main Hafta Turnstile pair/allowed production
   hostnames, and main Hafta Brevo provider settings. Never use testing
   credentials in production. Keep encryption key IDs/keyring and old keys
   required by retained encrypted backups. Review variable names and Vercel
   scopes without exporting values into chat, repository, or evidence.

3. **Consolidate R2 without losing documents or recovery.** Inventory all
   source/destination buckets, versions, object counts/bytes, checksums,
   metadata, token IDs/scopes/expiry, public access, and retention. The final
   retained set is exactly `haftafisio-documents`,
   `haftafisio-db-backups`, `haftafisio-restore-test`, and
   `haftafisio-disaster-recovery`. Copy every still-referenced clinical object
   to the permanent documents bucket with its exact key and metadata; verify
   checksums and database reference coverage before application cutover. Move
   required backup and recovery evidence/objects to their permanent buckets,
   preserve encryption dependencies and sanitized evidence, then confirm
   restore-test artifacts have an explicit retained/decommission disposition.
   Only after written owner approval, successful read-back, and expiry of the
   rollback window, remove the six confirmed obsolete testing buckets and only
   their dedicated API tokens. Do not delete buckets, versions, evidence,
   keys, or tokens automatically. Do not recreate
   `hafta-emergency-source-v2`.

4. **Close remaining recovery and provider gates on the final architecture.**
   In isolated recovery testing, prove writer/scheduler containment, current
   quarantine and readiness, target-bound restore/reconciliation, authenticated
   browser recovery with MFA and document authorization, actual Turnstile
   Siteverify, storage timeout/retry behavior, and provider security checks.
   Complete Brevo with one owner-authorized synthetic recipient. Preserve
   cutover and rollback as explicit release blockers until source/destination
   consistency, fresh recovery point, and agreed RPO are verified. Do not use
   a stale point or manufacture a stale exception to proceed.

5. **Reconcile Git and deploy to production.** The observed branch is `develop`
   with 14 local commits ahead, 29 behind, and 175 changed/untracked entries
   when inspected. Preserve all current work. Fetch remote state, review the
   user changes and divergence, reconcile only on `develop` without force-push
   or reset, and resolve conflicts with owner review. Run the required lint,
   typecheck, tests, build, and migration checks after reconciliation. Promote
   through `develop` → `master` → `production` PR quality gates only. After
   separate deployment approval, deploy Vercel Hafta with the verified main
   integrations. Keep the old Neon source and rollback configuration through
   the smoke window.

6. **Run final smoke testing.** On the production deployment, validate
   authenticated login/MFA, clinical reads/writes, document upload/download,
   audit events, Turnstile, Brevo, health, backup status, and recovery health.
   Keep rollback available until smoke results and rollback criteria are
   accepted.

### Historical owner actions (superseded 2026-12-19)

1. **Queue the operational Full System backup:** On the production Hafta site,
   log in as an active MFA-enrolled Super Admin. Open **Dashboard → Backup &
   Recovery → Create backup**, select **Full System**, review the estimate, and
   submit once. Expected: an audited job appears as `QUEUED` with a backup
   reference; send only that reference/status (no patient content or secrets).
   I can then run the existing one-shot worker and verify the encrypted
   database/document artifacts against the configured permanent buckets.
2. **Enable scheduled processing:** In Vercel Dashboard → Hafta project →
   **Settings → Environment Variables**, verify Production `BACKUP_WORKER_URL`,
   `BACKUP_WORKER_AUTH_SECRET`, and `CRON_SECRET` are set in the provider
   secret store. In **Functions → Schedules/Cron Jobs**, configure the
   authenticated `/api/cron/backup-scheduler` path at a cadence allowed by the
   Vercel plan. In the production Super Admin **Backup & Recovery → Schedules**
   UI, enable the approved existing schedule. Expected: a visible next run,
   advancing scheduler/worker heartbeat, and a completed scheduled job.
3. **Verify Neon control-plane identity and authorize release migration:** In
   Neon Console, show the transferred Hafta project ID
   `withered-dream-57860833`, branch `hafta-fisioterapi`, database
   `hafta-fisioterapi-db`, and role `neondb_owner`; confirm the app's retained
   direct URL belongs to that project. After the operational backup is
   verified, approve the release window to apply pending `0040` through the
   official migration/deployment path. Expected: project/branch mapping
   matches the live connection, migration 0040 is recorded once, and no other
   project/database changes.
4. **Verify main provider bindings and email test:** In Cloudflare Dashboard,
   verify the production Hafta Turnstile widget and allowed production
   hostname; rotate and immediately invalidate the previously exposed
   recovery-widget secret, without rotating the main widget unless it is the
   same resource. In Vercel Hafta Production settings, set/confirm the primary
   Turnstile and Brevo variables and `EMAIL_PROVIDER=brevo`; do not send values
   in chat. Provide one owner-controlled synthetic Brevo recipient and
   authorize one test message. Expected: valid production Siteverify and
   receipt of one synthetic message.
5. **Review cleanup candidates and approve no deletion yet:** In Cloudflare
   R2, capture a fresh object/version inventory and token ID/scope/expiry for
   the six exact candidates listed above; confirm the permanent four buckets
   are excluded. In Neon Console, capture current organization/project/branch/
   database IDs for the historical testing candidates and verify whether any
   backup/evidence/recovery dependency remains. Expected: a current
   owner-reviewed preserve/migrate/delete mapping. Deletion will remain blocked
   until evidence, archives, keys, and recovery dependencies are independently
   preserved and the owner approves the exact zero-dependency resource list.

Until action 1 and artifact read-back are complete, fresh operational backup
acceptance remains **BLOCKED**. Until actions 2–4 and the provider checks pass,
scheduled backup, full application integration, migration 0040 deployment,
cleanup, and production release remain **NO-GO**. No provider resource or
patient data was changed; local Sandbox restore bindings were disabled, and
Git history was reconciled locally without push.

## Phase 4 consolidated backlog index

Urutan ini mengelompokkan backlog lintas fase tanpa menggantikan rincian dan
status historis di dokumen ini serta `docs/reports/backup-disaster-recovery/outstanding-work.md`.

### P0 — production blockers

- **Provider acceptance:** buktikan exact target identity dan target database/bucket kosong; autentikasi credential provider dan SigV4; verifikasi bucket tetap private; gunakan recovery point baru; containment direct SQL writer dan scheduler provider; lalu uji application-ready restore, cutover, dan rollback pada provider tujuan.
- **Backup dan recovery reliability:** deploy worker serta scheduler kontinu, sediakan direct/unpooled database URL dan PostgreSQL client tools, ukur RPO/RTO, dan jalankan drill lengkap di target terisolasi. Local recovery lifecycle sudah PASS; hasil ini belum menutup gate provider.
- **Security:** tuntaskan rate limit per akun dan ekspor/unduh sensitif, audit kegagalan login, bukti append-only audit, off-site copy/immutability, serta redaksi monitoring produksi.
- **Authentication dan MFA:** buktikan authenticated browser E2E dan Turnstile provider; tambahkan fresh MFA step-up pada operasi sensitif sesuai audit; wajibkan MFA staff sebelum produksi.
- **Worker dan scheduler:** validasi heartbeat, retry/recovery, cron terpisah, serta containment semua worker dan scheduler saat freeze/quarantine pada environment tujuan.
- **Production readiness:** selesaikan review privasi/retensi klinis dan persetujuan operational owner; jangan menyatakan production ready sebelum acceptance provider dan drill terisolasi lulus.

### P1 — sebelum rilis stabil

- **Functional defects:** lengkapi keputusan scope dan route Super Admin yang masih tertunda (`/dashboard/users/[userId]`, `/dashboard/roles`, `/dashboard/staff`) serta tutup temuan audit fungsional yang tersisa.
- **Brevo dan email notification:** verifikasi provider email, alert operator, deduplikasi, dan perilaku gagal kirim di environment tujuan; credential tidak diaktifkan pada integrasi ini.
- **Operational lifecycle synchronization:** validasi freeze, quarantine, grant/session revocation, schedule disablement, dan recovery state pada semua deployment yang kompatibel; lanjutkan containment provider-side sebelum release.
- **Database ownership migration:** rencanakan pemindahan Neon dari Bagian Corps ke organization Hafta melalui prosedur pemilik dan migration resmi. Project `hafta-db-documents` di organization Hafta tetap reserved; pekerjaan ownership migration ditunda.
- **Backup recovery gaps:** tutup dokumen-only bulk restore, generated impact assessment, koordinasi konsistensi lintas database/storage, Neon PITR, dan retensi klinis bersama pemilik klinik.

### P2 — peningkatan dan QA lanjutan

- **Dashboard dan modal UI/UX:** tinjau tap target, pagination, breadcrumb, dialog, dan strategi mobile setelah fase remediasi fungsional.
- **Global components:** putuskan kepemilikan/roadmap primitive UI yang belum digunakan dan perluas console/hydration regression checks.
- **Design system consistency:** lakukan pass konsistensi komponen global dan responsive/accessibility setelah backlog visual dibuka kembali.
- **QA dan observability:** tambah axe/keyboard gate, console/hydration assertions, coverage threshold, benchmark performa, serta monitoring biaya yang memakai metrik provider nyata.

Dokumen ini adalah **memori kerja** untuk sisa temuan audit QA/pentest yang belum
dikerjakan atau belum dapat ditutup penuh. Baca dokumen ini sebelum memulai
pekerjaan lanjutan.

## Phase 5 consolidated validation — 2026-12-16

Status berikut membedakan bukti lokal dari acceptance provider dan temuan yang
belum dapat direproduksi. Rincian historis tetap dipertahankan.

- **P0 — VERIFIED:** local backup/restore lifecycle dan delapan stage recovery
  memakai PostgreSQL/storage disposable (Phase 4 evidence). Worker kini
  menghentikan checkpoint bila heartbeat tidak lagi memperbarui lease miliknya;
  regression terarah berada di `tests/backup/history-queue-query.test.ts`.
- **P0 — VERIFIED:** adapter E2E mensyaratkan dua marker eksplisit, database
  loopback bernama disposable pada port terbatas, module path canonical, dan
  runtime non-production. Bukti guard ada di
  `tests/security/local-recovery-e2e.test.ts` dan local recovery E2E.
- **P0 — IN_PROGRESS:** clean webpack production build berhasil dan adapter
  ditolak pada production oleh guard, tetapi Next masih memberi warning
  nonfatal `module.createRequire failed parsing argument` untuk loader
  dependency E2E. Mengganti ke import literal membuat build gagal karena `pg`
  memang hanya ada pada dependency harness; perubahan itu dibatalkan dan tidak
  ada dependency runtime yang ditambahkan.
- **P0 — BLOCKED:** provider acceptance, cloud worker/cron continuity,
  external/direct SQL writer containment, actual R2 credential/SigV4, private
  bucket verification, provider restore/cutover/rollback, browser-authenticated
  E2E, serta Turnstile real. Gate Phase 7.3 tetap berlaku.
- **P0 — OPEN:** scheduler melakukan freeze gate sebelum membaca jadwal dan
  enqueue pada operasi terpisah. Belum ada bukti konkurensi yang membuktikan
  serialisasi enqueue terhadap aktivasi freeze; uji provider writer juga tidak
  boleh disimpulkan dari application-level guard.
- **P1 — VERIFIED:** status verification job ditulis melalui hasil pemeriksaan
  artefak/manifest worker; keberhasilan test restore sendiri tidak dianggap
  sebagai pemeriksaan integritas artefak baru. Cakupan komponennya ditampilkan
  terpisah pada metadata verification dan recovery readiness.
- **P1 — IN_PROGRESS:** provenance manifest (commit, schema, aplikasi, source
  environment), recovery point freshness, konsistensi snapshot database, dan
  document reference checks tersedia. Koordinasi write lintas database/storage,
  RPO/RTO provider, Neon PITR, dan dokumen-only bulk restore tetap terbuka.
- **P1 — NOT_REPRODUCIBLE:** backlog tidak menyertakan langkah reproduksi
  spesifik untuk stale dashboard/modal, approval/revocation yang tertinggal,
  atau notification state yang tidak sesuai. Route recovery menggunakan
  revalidation/refresh setelah mutation; temuan ini tetap dicatat untuk
  functional acceptance Phase 7.
- **P1 — DEFERRED:** email provider delivery, off-site immutability, audit-log
  append-only, rate limit per akun/unduh, fresh MFA untuk operasi lain, detail
  Super Admin yang tertunda, dan Neon ownership migration memerlukan provider,
  keputusan pemilik, atau acceptance lintas role.
- **P2 — DEFERRED ke Phase 6:** dashboard/modal, global MFA/OTP visual, email
  template, global components, dan design-system consistency.
- **Migration prerequisite:** `0040_revoke_approved_recovery.sql` beserta
  journal/snapshot telah diuji hanya pada PostgreSQL disposable. Deployment
  wajib memasukkan migration 0040 melalui prosedur resmi; jangan jalankan pada
  database operasional.
- **Git prerequisite:** local branch masih 14 commit ahead dan 29 behind dari
  `origin/develop` yang belum di-fetch/diverifikasi. Reconciliation wajib
  menjadi pekerjaan terpisah sebelum publikasi.

## Phase 5 continuation — 2026-12-17

### Requirement-to-evidence status

Marker historis dideduplikasi berdasarkan requirement/root cause, bukan dianggap
sebagai jumlah defect. Status dan acceptance evidence tetap dipertahankan bila
item belum direproduksi. Setiap item menyatakan phase dan dampak rilis.

| # / priority / requirement | Status | Evidence | Remaining limitation | Assigned phase | Release-blocking |
| --- | --- | --- | --- | --- | --- |
| 1 / P0 — scheduler, manual enqueue, freeze atomicity | **VERIFIED (application writers)** | Shared `recoveryCoordinationLock`; gates in enqueue/claim transaction. Disposable PostgreSQL `recovery-coordination.postgres.integration.test.ts`: 5/5, including before/after/concurrent freeze, duplicate enqueue, claim, generation and rollback. | Direct SQL, external workers, and provider schedulers do not honor application locks; no provider containment claim. | Phase 7.3 provider gate | Yes, provider acceptance |
| 2 / P0 — worker lease fencing and publication | **VERIFIED (local contract)** | Owner + live-lease fences cover heartbeat, metadata, artifact refs, verification, transitions and terminal writes; stale owner/generation cases in PostgreSQL tests; E2E exercises historical stale lease reconciliation. | Remote DB/R2 side effects already in flight cannot be atomically canceled; stale worker is fenced from publication/final success. | Phase 7.3 external writer gate | Yes, external writer containment |
| 3 / P1 — shutdown, timeout, retry and cleanup | **FIXED (focused)** | SIGINT/SIGTERM stops new claims, returns an unstarted claim, drains active job, and wakes idle wait; `pg_dump` timeout sends TERM then KILL after grace and waits for child close before caller cleanup. `postgres-timeout.test.ts` 1/1. | An in-flight remote request may continue after timeout; lease expiry/retry is recovery, not atomic remote cancellation. | Phase 5 | No local blocker |
| 4 / P0 — emergency safety-backup exception | **VERIFIED (authorization contract)** | Emergency/queue PostgreSQL tests: 16 PASS; safety job remains bound to request, incident, one-time grant, verified source and freeze generation. | Actual provider emergency restore/cutover remains provider acceptance. | Phase 7.3 | Yes, provider gate |
| 5 / P1 — verification dimensions and truthful status | **VERIFIED** | Consolidated suite + integrated backup/restore E2E: signed artifact, archive, database snapshot, document bytes/reference/MIME, application access and readiness are separate checks; DB-only backup does not claim document verification. | Post-restore checks remain separate evidence; restoring does not create a new artifact-verification claim. | Phase 5 | No |
| 6 / P1 — backup provenance and cross-store consistency | **VERIFIED (available metadata)** | Manifest records migration version when supplied, schema fingerprint from captured table definitions, package build identity, validated commit SHA or null, source environment or `unknown`, and `sourceTreeState: UNKNOWN`. `crossStoreAtomic: false` remains explicit. | Migration/build/commit/source identity unavailable at capture stays null/unknown; DB and R2 are not an atomic snapshot. | Phase 5 | No local blocker |
| 7 / P1 — authentic recovery point, RPO and stale release | **VERIFIED (local planned-cutover path)** | Authentic signed manifest point/policy/generation flows through quarantine, restore marker, reconciliation, readiness and release. Fresh/stale/missing/future/emergency exception unit tests; freshness re-evaluated at release. E2E planned release uses actual manifest point and audited release. | Authenticated stale emergency exception has focused policy evidence; provider disaster recovery exception acceptance remains Phase 7.3. | Phase 7.3 provider acceptance | Yes, stale emergency provider acceptance |
| 8 / P1 — approval, revocation, cancellation and emergency history | **VERIFIED (backend)** | Disposable PostgreSQL regression covers actor, timestamp, role/session binding, revocation, replay and queue. Closure keeps original incident reason and rollback plan. | Browser state refresh and interaction evidence remain Phase 6. | Phase 6 browser interaction | No |
| 9 / P1 — authentication, MFA and authorization invalidation | **VERIFIED (local contract)** | Existing authorization/MFA tests; disposable Better Auth wrong-password, fresh TOTP login, historical-session rejection, role/suspension predicates and fresh password/TOTP release step-up. Better Auth backup-code handler atomically compare-and-swaps the stored code set when consuming one code. | Full cross-role authenticated browser acceptance remains Phase 7; no auth guard was weakened. | Phase 7 final functional/security QA | Yes before production release |
| 10 / P1 — notification/Brevo reliability | **VERIFIED (mocked contract)** | Email tests cover Resend/Brevo routing, recipient allowlist and non-dispatch behavior; 10-second abort timeout and sanitized errors. In-app dispatch dedupes under lock and suppresses quarantine notifications. No actual mail sent. | 2xx means provider accepted request, not recipient delivery. No automatic resend after ambiguous acceptance to avoid duplicates; provider delivery and event acceptance remain Phase 7.3. | Phase 7.3 provider acceptance | Yes for provider delivery |
| 11 / P1 — dashboard/modal lifecycle synchronization | **DEFERRED (backend stable)** | Mutations use conditional/transactional writes and route revalidation; history/status are reread server-side. Recovery E2E confirms backend transitions. | Toggle feedback, stale modal/detail state, filter/selection/scroll preservation and browser interaction remain OPEN with Phase 6 acceptance. | Phase 6 | No |
| 12 / P1 — known cross-role functional defects | **OPEN (not full-QA scope)** | Existing domain backlog retained; targeted recovery auth/document routes verify 401/403 and patient ownership. No new unrelated defect reproduced in this closure. | Dashboard, patient, appointment, medical record, plan, home program, notification and product-tour acceptance remains Phase 7. | Phase 7 | Yes before production release |
| 13 / P0 — test-only adapter and `module.createRequire` warning | **VERIFIED (guard); warning remains** | Clean production webpack build PASS. Adapter still requires explicit E2E flags, non-production mode, exact loopback DB/port and canonical isolated module path; production path stays Neon-only. No production dependency added. | Webpack emits `module.createRequire failed parsing argument`; it is a warning, not runtime failure. Keep guard unchanged. | Phase 5 closed; monitor in Phase 7 | No, build succeeded |
| 14 / P0 — migration and integrated recovery E2E | **VERIFIED (local, 8/8 stages)** | Current main-repository E2E passes migration replay (41 records), Full System backup/restore, reconciliation, fresh MFA, canonical documents/MIME, quarantine/readiness/release, disposable cutover/rollback and failure injection. | Three `PROVIDER_REQUIRED`: actual SigV4/provider storage authentication and external/direct SQL/provider scheduler containment; Turnstile Siteverify mocked. | Phase 7.3 | Yes, provider acceptance |
| 15 / P0 — production webpack build | **VERIFIED (isolated)** | Clean `next build --webpack` with no `.env`/credentials; DNS access permitted; Next compile, TypeScript, 24 static pages and trace collection completed with exit 0. | E2E module warning above remains informational. Do not infer production readiness from build alone. | Phase 7 final release gate | No build blocker |
| 16 / P1 — emergency/queue regression and evidence reconciliation | **VERIFIED (test identity tracked)** | 16 disposable PostgreSQL emergency/queue tests; consolidated suite 352 PASS/10 skipped; E2E release-interruption PostgreSQL suite passes separately. Skips are not counted as PASS. | The 10 skipped tests remain separately identified; no claim that they executed in the consolidated command. Earlier PASS evidence and failed attempts are retained separately. | Phase 5 closed; Phase 7 for final QA | No local blocker |

### Deferred phases and external prerequisites

- **Phase 6:** dashboard/modal interaction polish; centralized revalidation UX;
  global OTP/MFA component; email template visual; overlays/calendar/select;
  design system and responsive/accessibility pass. Each remains OPEN/DEFERRED,
  not fixed by Phase 5 backend checks.
- **Phase 7 / 7.3:** final functional/security QA; authenticated browser and
  Turnstile; exact provider target identity/emptiness; actual credential and
  SigV4; private bucket; fresh recovery point; external/direct SQL and provider
  scheduler containment; application-ready provider restore; cutover/rollback.
  These are **provider acceptance blockers**, not proven by local PostgreSQL.
- **Git reconciliation:** branch reconciliation remains a separate prerequisite
  before publication; no fetch/pull/merge/rebase/commit/push was performed here.
- **Migration prerequisite:** migration `0040_revoke_approved_recovery.sql`
  must be included in official deployment sequencing; operational DB was not
  migrated.
- **Neon ownership migration:** move from Bagian Corps to Hafta organization
  only under owner/provider procedure; `hafta-db-documents` stays reserved.
- **Infrastructure consolidation:** retain planned four-bucket production
  separation as architecture follow-up; no provider resource was changed.
- **Sandbox decommission:** preserve historical evidence first; decommission
  only after evidence retention is confirmed. No Sandbox work was performed.
- **Production readiness:** keep ownership, cloud scheduler/worker, off-site
  immutability, audit/rate-limit, retention/privacy, and provider controls in P0/P1
  until their stated evidence exists.

### Phase 5 final validation record — 2026-12-17

- Relevant consolidated regression (`tests/backup`, `tests/email`,
  `tests/security`, `tests/api`): **355 PASS, 0 FAIL, 10 SKIPPED**.
  The ten skipped identities were not counted as passes:
  - `recovery-coordination.postgres.integration.test.ts`: 5 cases; separately
    executed against disposable PostgreSQL, **5/5 PASS**.
  - `recovery-quarantine-release.postgres.integration.test.ts`: 3 cases;
    executed by the E2E release-interruption PostgreSQL stage, **3/3 PASS**.
  - PostgreSQL transition test in `emergency.test.ts` and `QUEUE_DRILL` in
    `emergency-queue.integration.test.ts`: 2 cases; separately included in the
    disposable PostgreSQL emergency/queue result, **16 tests PASS**.
- Focused RPO/quarantine regression: **27 PASS**; subprocess timeout: **1 PASS**.
- Scheduler/freeze disposable PostgreSQL concurrency suite: **5/5 PASS**.
- Integrated recovery E2E on the main repository: **8/8 lifecycle stages PASS**;
  **22 PASS, 0 FAIL, 0 BLOCKED, 0 SKIPPED, 3 PROVIDER_REQUIRED**. It exercised
  fresh manifest-point restore/reconciliation/readiness/release, MFA, documents,
  rollback and failure injection. Turnstile Siteverify was mocked.
- Typecheck: **PASS**. ESLint: **PASS**. `git diff --check`: **PASS**.
- Final clean production webpack build: **PASS** (exit 0), without `.env` or
  operational credentials; Google Fonts resolved over the authorized network.
  Next compilation still emits `module.createRequire failed parsing argument`
  from `db/index.ts`; build/typecheck complete successfully and test adapter
  activation remains fail-closed outside explicit disposable E2E.
- Migration replay on disposable PostgreSQL: **41 records / 30 applied**;
  migration `0040` remains a deployment prerequisite. No operational database,
  active environment, provider, or email was used.
- Failed E2E attempts during integration repair are retained as separate
  sanitized evidence files. The historical Phase 3.6.5 PASS evidence remains
  intact; the current canonical acceptance evidence is the successful final run.
- Phase 5 scoped functional remediation: **PASS with Phase 7 provider and
  final role-based acceptance gates outstanding**. Phase 6 UI/UX is **GO**;
  dashboard/modal interaction synchronization remains deferred with criteria
  above. Production readiness remains **NO-GO** pending Phase 7.3 provider
  acceptance, final security/functional QA, Git reconciliation, and deployment
  prerequisites.

## Phase 6 UI/UX remediation — 2026-12-17

Status di bawah merekonsiliasi 21 acceptance groups. Bukti historis Phase 6 di
atas yang menyatakan browser belum tersedia telah superseded oleh browser
disposable pada repository utama. Browser run yang selesai menghasilkan 98 PASS
dan 0 FAIL. Rerun terakhir timeout sebelum assertion pertama; hasil timeout itu
tidak dihitung PASS. Tidak ada test yang dilewati dihitung PASS.

| # / requirement | Status | Actual implementation | Verification / evidence | Remaining limitation | Assigned phase | Release-blocking |
| --- | --- | --- | --- | --- | --- | --- |
| 1 / Emergency grant-expiry regression | **FIXED, VERIFIED** | Memisahkan `escapeHtml` menjadi pure helper agar render email tidak bergantung pada mock transport. | Exact failure was TypeError calling missing `escapeHtml` export from mocked `send-email`; focused emergency regression **5 PASS, 10 filtered SKIPPED**. Selected cases prove DB expiry propagation, expired grant rejection, target mismatch rejection and valid grant. | Filtered skips remain unexecuted; broader emergency test has one environment-gated PostgreSQL skip. | Phase 6 | No |
| 2 / Disposable authenticated browser environment | **VERIFIED** | Existing recovery harness provisions loopback PostgreSQL, local S3, isolated Next runtime, five role fixtures and genuine Better Auth sessions. | Runtime health 200; no application `.env`; only server-side Turnstile Siteverify is mocked in isolated runtime; screenshots are transient in 0700 temp and removed. | Browser-only acceptance intentionally skipped recovery lifecycle; separate full E2E evidence covers it. | Phase 6 | No |
| 3 / Cross-role pages and navigation | **PARTIALLY VERIFIED (actual browser)** | Walkthrough covers `SUPER_ADMIN`, `ADMIN`, `THERAPIST`, `STAFF`, `USER`; route access remains server-side. | Actual Chrome run **98 PASS, 0 FAIL** across representative routes and 375/768/1440 px dashboard breakpoints. | Exhaustive page-by-page form/detail/profile, sidebar and permission-denial matrix remains Phase 7. | Phase 6 / Phase 7 | No local release blocker |
| 4 / Shared component architecture | **PARTIALLY VERIFIED** | Existing shared Base UI Button/Input/Select/Menu/Popover/DatePicker/Tooltip/Modal/Switch retained; shared OTP retained. | Source inventory, positioning unit tests 13/13 and focused component suite from prior phase; no duplicate global component introduced here. | Not every consumer was visually inspected in browser; no deletion of unreferenced component without evidence. | Phase 6 | No |
| 5 / Design token consistency | **FIXED (source), PARTIAL (visual)** | Focus border/ring uses Hafta orange tokens; sizing and surface changes from prior Phase 6 preserved. | Search and source review found affected focus classes use central tokens; role page renders were browser-checked. | Computed styles, typography, spacing, disabled/loading and rounded scrollbar not sampled across every page. | Phase 6 | No |
| 6 / Calendar, select, dropdown, popover and tooltip | **VERIFIED (representative actual interactions)** | Approved calendar and shared overlay positioning preserved; contextual recovery tooltip remains shared. | Browser PASS: calendar opens from full date trigger; filter Select opens; top-nav dropdown opens/closes on Escape; recovery tooltip opens on keyboard focus and arrow is visible. | Click-outside, anchor/scroll drift, selected value, keyboard calendar navigation, mobile collision and all consumers remain for extended overlay regression. | Phase 6 / Phase 7 | No local release blocker |
| 7 / Super Admin dashboard | **PARTIALLY VERIFIED** | Existing information architecture and permission-gated sidebar retained; no menu removed. | Authenticated Super Admin dashboard/maintenance/settings rendered; dashboard sampled at three breakpoints. | Attention queue internal scroll/rounded clipping and Preview palette were not separately asserted. | Phase 6 | No |
| 8 / Backup history and detail modal | **PARTIALLY VERIFIED (actual browser)** | Existing backup detail dialog retains verification/integrity content and contained scroll; schedule mutation remains confirmation-backed. | Actual Chrome opened Full System detail, checked verification content and dialog scroll; schedule mutation `true → false → true` restored fixture. | Copyable ID, complete metadata tabs, terminal-spinner state, modal focus sequence and narrow mobile detail layout not all asserted. | Phase 6 | No local release blocker |
| 9 / Recovery history and classifications | **PARTIALLY VERIFIED (actual browser)** | Recovery list supports local search, kind/status filters, ten-row pagination and Ringkasan/Lifecycle/Audit detail tabs; selected item resolves from current server props. | Authenticated disposable Chrome **PASS** for empty search, production/status filtering, synthetic row and all three detail tabs including lifecycle event and audit actor. Full recovery lifecycle separately **8/8 stages PASS** in the integrated command, whose overall exit was nonzero due to then-ambiguous browser locators; corrected browser-only run later **98/0**. | Fixture has fewer than 10 rows; page transition, compactness and exhaustive actual actor/timestamp matrix remain unverified. | Phase 6 / Phase 7 | No local blocker |
| 10 / Emergency recovery panel | **PARTIALLY VERIFIED (component + lifecycle E2E)** | Stepper separates emergency validation, incident closure and freeze release; latest persisted terminal request can be reselected after refresh; incident reference is read-only/copyable. Backend guards unchanged. | Emergency UI render regression **6/6 PASS**, including approved, closed/frozen, and closed/released persisted states. Integrated recovery E2E **8/8 lifecycle stages PASS**, official MFA release and audit. | Actual browser stepper/countdown/copy click and end-to-end emergency close/release through the panel remain unassessed; emergency API and UI component evidence are distinct. | Phase 6 / Phase 7 | No local release blocker |
| 11 / Mutation synchronization | **PARTIALLY VERIFIED (actual browser)** | Schedule toggle awaits action result, disables while pending, displays error on transport failure and revalidates after success/failure. | Completed authenticated Chrome run **PASS** for schedule enable/disable, fixture restoration, and failed-action transport rollback with error feedback and original state retained. | Pending duplicate-submit assertion is in the uncompleted rerun; backend rejection/conflict and recovery approval/revocation/cancellation/closure/release synchronization remain unverified in browser. | Phase 6 | No local release blocker |
| 12 / MFA enrollment and OTP | **PARTIALLY VERIFIED** | Shared six-digit OTP supports paste, navigation, accessible labels and submission clearing; recovery code remains a separate field. | Earlier standalone Chrome 375px OTP interaction PASS; disposable Better Auth MFA login and fresh recovery release PASS over HTTP. | Browser MFA login/enrollment, QR/manual-key copy, plus-address label, recovery-code display and role profile heading remain unverified. | Phase 6 / Phase 7 | No production gate moved |
| 13 / Email templates | **PARTIALLY VERIFIED (local rendering)** | Shared responsive HTML/plain-text template, escaping, HTTPS action validation and emergency templates retained. | `tests/email/template.test.ts`: 2 PASS; dispatch tests mocked; no message sent. | Visual coverage of every existing event template remains open; provider delivery remains Phase 7.3. | Phase 6 / Phase 7.3 | Yes for actual delivery only |
| 14 / Product tour | **PARTIALLY VERIFIED (actual browser)** | Existing centralized Driver.js provider and persistence retained. | Patient first-login tour auto-started; Next, Previous, Skip and skip persistence passed in browser. | Finish/replay and navigation/refresh persistence remain unverified; added replay assertions did not execute because final rerun timed out before the first browser assertion. | Phase 6 | No |
| 15 / Maintenance and error pages | **PARTIALLY VERIFIED (actual browser)** | Existing localized public/dashboard errors remain; retry/status references stay sanitized. | Browser verified unauthorized, forbidden, 404 and maintenance content, sanitized body and mobile no-overflow. | Retry click/redirect loop and authenticated quarantine messaging remain unverified; reduced-motion covered only by existing tests/source. | Phase 6 / Phase 7 | No |
| 16 / Responsive and accessibility | **PARTIALLY VERIFIED (actual browser)** | Mobile-first shared layout and reduced-motion behavior retained. | Five role dashboards sampled at 375, 768 and 1440px with no horizontal overflow; dropdown Escape, tooltip keyboard focus and standalone OTP browser checks PASS. | Nested-route breakpoints, modal focus trap, contrast, screen-reader walkthrough, touch size and all critical consumers remain open. | Phase 6 / Phase 7 | No local blocker |
| 17 / Visual evidence and browser interaction | **VERIFIED (representative browser suite; not full visual QA)** | Actual disposable Chrome, synthetic records and official Better Auth role sessions; screenshots transient and removed. | Completed browser-only harness: **98 PASS, 0 FAIL** over five roles, route rendering, three dashboard widths, overlay, backup detail/schedule failure, recovery search/filter/detail, public errors and patient first-login/skip persistence. | Latest replay/pending-duplicate rerun timed out before any assertion, so completed run does not prove those new assertions. Screenshots not retained/manual reviewed; full visual report and MFA enrollment remain open. | Phase 6 / Phase 7 | No local blocker |
| 18 / Emergency/template/unit regression | **VERIFIED (focused; clean build PASS)** | Pure HTML escape helper avoids mock coupling; emergency stepper renders distinct persisted validation/closure/release; isolated Next type generation avoids active malformed `.next/dev/types`. | Consolidated relevant suite **97 PASS, 1 SKIPPED**; skip identity: `emergency PostgreSQL transitions > rejects replay, revoked sessions, changed roles and concurrent consumption on PostgreSQL`. Separate disposable PostgreSQL quarantine release integration **3 PASS**. Isolated `next typegen --webpack` + standalone `tsc --noEmit` PASS; full ESLint PASS; `git diff --check` PASS; clean webpack build PASS (24/24 pages and TypeScript). Integrated recovery lifecycle **8/8 PASS**, combined command had nonzero exit on the then-ambiguous browser locators; corrected browser-only run **98/0**. | Warning `module.createRequire failed parsing argument` remains in the build trace; test-only adapter requires development/test, both local flags, loopback host/ports, exact disposable database names, and canonical harness module path; production build completed. Latest browser rerun timed out before assertions and is not PASS. | Phase 6 | No current build blocker |
| 19 / Provider, auth and delivery gates | **PRESERVED** | No provider, actual Turnstile, cloud restore/cutover or email delivery operation performed. | Local recovery reports retain `PROVIDER_REQUIRED`; no cloud resource/credential created. | Exact target, provider SigV4/private access, stale emergency exception, Turnstile, Brevo delivery and external writer gates remain mandatory Phase 7.3. | Phase 7.3 | Yes before production |
| 20 / Git, migrations, Neon and infrastructure backlog | **PRESERVED** | No branch/history or operational environment change; integration remains on `develop`. | No pull/merge/rebase/commit/push or operational migration. | Git reconciliation, migration `0040`, Neon ownership, four production buckets, infrastructure consolidation and evidence-first Sandbox retirement remain prerequisites. | Phase 7–9 | Yes before publication/release as applicable |
| 21 / Phase 6 closure decision | **OPEN — NO-GO FOR PHASE 7 CLOSURE** | Recovery history search/filter/detail and emergency persisted stepper presentation improved without relaxing server authorization. | Completed browser run **98 PASS, 0 FAIL**; standalone recovery lifecycle **8/8 stages PASS** within integrated run (that command exited nonzero because its browser sub-run had two locator failures later corrected); typegen, 97 relevant tests, lint and clean webpack build pass. | Emergency panel stepper/countdown/copy not actual-browser tested; MFA enrollment/browser, product-tour replay completion, pagination transition, modal accessibility, all email templates and remaining role consumers still open. Latest rerun timed out before assertions; do not claim its new assertions. Phase 7.3 provider/security acceptance remains mandatory. | Phase 6 | Yes for Phase 6 closure |

## Sudah selesai pada audit 2026-11-16

- Otorisasi klinis terapis (assignment aktif) dan intake IDOR.
- Kredensial auth tidak lagi bisa masuk query string sebelum hidrasi.
- Sinkronisasi rekam medis → pasien → PDF, termasuk informasi terapi, rencana
  terapi, program latihan, dan footer/lembar pengesahan.
- Footer PDF: halaman sendiri untuk dokumen >1 halaman, tanpa halaman kosong.
- Halaman error 401/403/404/500/503 + `/status` dan referensi insiden.
- Mode maintenance global + countdown + kontrol Super Admin.
- Landing page memakai Hafta Orange 300; ikon tetap memakai warna lama.
- Design docs diselaraskan (Orange 300 + Inter).
- Jam operasional disinkronkan dengan Google Business Profile:
  Senin–Jumat 09.00–19.00, Sabtu 09.00–17.00, Minggu tutup.
- `robots.txt`, `sitemap.xml`, kontras A11y, ARIA, dan navigasi aktif landing.
- Mobile 390 px diverifikasi untuk landing, maintenance, dan preview PDF.

## Prioritas P0 — blocker produksi

### 1. Rate limiting autentikasi dan operasi sensitif

- [x] Rate limit per IP untuk sign-in, sign-up, request/reset password, dan
      kirim ulang verifikasi — memakai tabel `rate_limit_hits` (Neon Postgres),
      jadi berlaku lintas instance, bukan in-memory.
- [x] Respons 429 dengan `Retry-After`; fail-open bila database bermasalah agar
      gangguan DB tidak mengunci semua pengguna.
- [ ] Rate limit per akun (butuh identitas akun dari body) — belum.
- [ ] Rate limit ekspor/unduh sensitif — belum.
- [ ] Audit kegagalan login otomatis — belum.
- Acceptance: percobaan berulang tidak dapat melakukan brute force tanpa hambatan.
- Bukti: 17 percobaan login beruntun → 15× 401 lalu **429** (`retry-after: 48`),
  baris penghitung tersimpan di `rate_limit_hits`.

### 2. Content-Security-Policy

- [x] CSP per-request dengan **nonce** dibuat di `proxy.ts`
      (`lib/security/csp.ts`), header statis di `next.config.ts` dihapus agar
      tidak ada dua CSP yang saling mengiris.
- [x] `script-src` tanpa `unsafe-inline` (nonce + `strict-dynamic`);
      `unsafe-eval` hanya di development.
- [x] Seluruh halaman dipaksa dinamis (`connection()` di root layout) karena
      nonce hanya bisa disuntikkan pada render per-request.
- [x] Diuji tanpa pelanggaran: login, dashboard, pratinjau PDF (blob/self),
      pratinjau dokumen (blob), Google Maps iframe, avatar ulasan.
- [ ] `style-src` masih `'unsafe-inline'` — framer-motion & style inline
      membutuhkannya; perlu kajian lanjutan untuk menghapus.
- Acceptance: tidak ada pelanggaran CSP pada alur login, dashboard, dan cetak PDF.
  **Tercapai** (lihat hasil uji di atas).

### 3. Backup, restore, dan retensi rekam medis

- [x] Backup & Recovery dashboard + job queue, enkripsi, manifest, audit, dan
      runbook (`docs/reports/backup-disaster-recovery/`).
- [x] Dokumentasi konfigurasi Neon + R2 (`configuration-guide.md`).
- [x] Retensi artefak backup dengan proteksi backup terverifikasi terakhir,
      legal hold, dan recovery aktif.
- [x] Drill database terisolasi historis tercatat pada `RST-T-20261213-7A66D3`.
      Jalur snapshot yang diperbarui juga diuji dengan PostgreSQL 18.7 dan data sintetis lokal.
- [ ] Ulangi drill database di Neon dengan `BACKUP_TEST_DATABASE_TARGET`
      dan backup baru yang menyertakan fingerprint snapshot.
- [x] Bucket R2 uji privat `haftafisio-restore-test` beserta kredensial terbatas
      tersedia. List target lulus.
- [ ] Jalankan drill dokumen dan sistem lengkap dari data sintetis di R2/Neon.
- [ ] Validasi worker cloud kontinu, cron terpisah, dan RPO/RTO di lingkungan tujuan.
- [x] Mode darurat admin tunggal memiliki step-up password/TOTP dan grant
      satu kali yang terikat sesi, backup, manifest, target, dan insiden.
      Aktivasi kebijakan menunggu persetujuan pemilik.
- [ ] Off-site copy di provider berbeda dan bucket lock/immutability: **P1**.
- [ ] Retensi rekam medis asli bersama pemilik klinik (terpisah dari retensi
      artefak backup).
- [ ] Jalankan drill break-glass memakai tenant sintetis dengan satu Super Admin,
  kanal keamanan independen, freeze, safety backup, validasi kandidat, dan simulasi
  cutover/rollback manual. Uji juga jalur offline dokumen dan sistem lengkap.
- Acceptance: prosedur restore terbukti, bukan hanya diasumsikan.
- Evidence: `implementation-report.md`, `acceptance-criteria.md`,
  `evidence/test-results/`, screenshot dashboard.

#### Cloud pg_dump failure — 2026-12-21

- [ ] Run 50667959485, 50671533952, dan 50676396495 gagal pada job
      `BKP-20261220-A5XNMW` ketika `pg_dump` keluar dengan status 1.
- [x] Workflow Hafta Backup Worker dijeda sementara; workflow CI lain dan
      jadwal backup operasional tidak diubah.
- [x] Remote workflow memetakan GitHub Environment Secret
      `HAFTA_DIRECT_DATABASE_URL` ke `DIRECT_DATABASE_URL` pada verifier dan
      worker. Nilai secret tidak dibaca atau dicetak.
- [ ] Penyebab PostgreSQL yang sebenarnya belum dapat dibuktikan dari log
      historis: worker hanya menyimpan pesan generic dan membuang stderr.
- [x] Hotfix terpasang di `develop@4cbed6cc`: validasi format/koneksi/identitas
      terpisah, privilege read-only, schema-only preflight, dan diagnostic
      kategori yang tidak pernah mencatat stderr mentah. Schema-only tidak
      menyatakan full data dump lulus.
- [x] Owner membuat dua retry melalui aplikasi. Pemeriksaan metadata database
      read-only menunjukkan `BKP-20261221-ESBLBM` (09:58 WIB) dan
      `BKP-20261221-MT82HH` (09:59 WIB) keduanya tertaut melalui
      `retryOfJobId`/`retryOfReference` ke `BKP-20261220-A5XNMW`. Owner
      membatalkan `MT82HH` melalui aksi aplikasi; status aktualnya `CANCELLED`.
      `ESBLBM` tetap `QUEUED`, sehingga hanya satu retry linked yang eligible.
      Original `FAILED` dan audit history tetap dipertahankan.
- [x] Retry duplicate regression fix terpasang pada aplikasi:
      tombol disabled/loading dengan guard sinkron, serta server-side create
      tertaut yang memakai coordination lock existing, idempotency key unik,
      dan menolak pembuatan selama ada linked retry aktif. Regression tests
      untuk auth, antrean existing, audit dan dispatch ditambahkan. Patch
      dipasang pada `develop@5ec14c34`; CI (typecheck, unit tests, production
      build, lint) lulus. Secret scan pada baris patch tidak menemukan pola
      credential.
- [x] Log worker sebelumnya menunjukkan `WORKER_DISPATCH` INFO: HTTP dispatch
      tidak dikonfigurasi. Retry action menaruh job di antrean; worker CLI
      GitHub diperlukan untuk memprosesnya.
- [x] Metadata jadwal read-only pada 2026-12-21 02:51 UTC menunjukkan Full
      System aktif berikutnya 2026-12-21 19:00 UTC (2026-12-22 02:00 WIB).
      Saat pemeriksaan belum due; schedule lain disabled. Aktivasi terkontrol
      sebelum waktu itu tidak perlu membuat job scheduled tambahan.
- [ ] Setelah retry tertaut selesai, verifikasi dump aktual, enkripsi, upload,
      manifest/checksum, provenance, dan heartbeat.
- [ ] Controlled run `50721275778` (`5ec14c34`) berhenti di verifier sebelum
      scheduler/queue worker. Owner lalu memperbarui secret
      `HAFTA_DIRECT_DATABASE_URL`; metadata GitHub mengonfirmasi `updated_at`
      `2026-12-21 03:42:19 UTC` tanpa membaca nilainya. Satu controlled run
      berikutnya `50723092017` memakai source `14b76a92`, dimulai `03:43:14 UTC`,
      dan mendapat hasil yang sama: `DATABASE_URL`, format direct URL, binary
      PostgreSQL, R2 dan encryption checks PASS; `DIRECT_DATABASE_CONNECTION`
      FAIL dengan kelas aman yang belum teridentifikasi. Koneksi direct tetap
      mengembalikan exit nonzero, dan stderr mentah tidak dicatat. Kedua run
      berhenti sebelum scheduler/queue worker. Pemeriksaan database sesudahnya
      menunjukkan `ESBLBM` tetap `QUEUED` (`attempt=0`, `retryCount=0`),
      `MT82HH` tetap `CANCELLED`, dan satu backup job aktif. Worker kembali
      `disabled_manually`. Full `pg_dump`, enkripsi arsip, upload, manifest,
      signature, checksum, provenance, heartbeat dan acceptance COMPLETED /
      VERIFIED belum berjalan/terbukti. Jangan ulangi run sampai kegagalan
      koneksi direct mendapat diagnostic aman yang dapat ditindaklanjuti dan
      penyebab aktual diperbaiki.
- [ ] Diagnosis lanjutan: satu-satunya sumber lokal yang ditemukan adalah
      `.env:DIRECT_URL`; formatnya valid tetapi host memakai pooler. Nilai
      secret lama GitHub tidak dapat dibaca kembali dan endpoint audit organisasi
      tidak tersedia, jadi sumber persis nilai secret sebelum sync tidak dapat
      dibuktikan. Kandidat unpooled diturunkan dari sumber lokal dengan menghapus
      suffix host `-pooler`, tanpa mengubah user/password/parameter. Pemeriksaan
      privat dengan `psql 18.7` lulus untuk koneksi direct, database
      `hafta-fisioterapi-db`, role `neondb_owner`, TLS `require`, channel binding
      `require`, privilege (`0` schema/table/sequence/RLS kurang), dan
      schema-only dump. Hanya secret Environment `HAFTA_DIRECT_DATABASE_URL`
      disinkronkan dari kandidat teruji (`updated_at` `2026-12-21 04:13:37 UTC`).
      Run `50726595540` setelah sync tetap gagal pada `DIRECT_DATABASE_CONNECTION`
      dengan diagnostic aman generik. Jadi koneksi/proses lokal tervalidasi,
      tetapi akar kegagalan khusus runner belum teridentifikasi; jangan dispatch
      lagi tanpa bukti baru.
- [x] Diagnostic verifier diperluas pada `develop@eac6f7b` untuk mengenali route jaringan,
      transport reset/EOF, password yang tidak diterima dari credential file,
      parameter URI yang ditolak, dan TLS/sertifikat. Regression test terarah
      `tests/backup/security.test.ts` lulus (34 test), bersama lint, typecheck,
      `git diff --check`, serta GitHub CI (typecheck, unit tests, build, lint).
- [ ] Controlled run `50728406945` memakai `develop@e7a5cdc` (HEAD yang memuat
      diagnostic patch; CI lulus). Worker diaktifkan hanya untuk dispatch manual
      dan langsung dijeda; tidak ada cron run tambahan. Verifier tetap memberi
      `DIRECT_DATABASE_CONNECTION` FAIL dengan diagnostic generik meskipun
      kategori transport, URI, TLS, channel binding, dan autentikasi telah
      ditambahkan. Run berhenti sebelum scheduler/queue worker. Pemeriksaan
      database sesudah run menunjukkan `ESBLBM` masih `QUEUED` (`attempt=0`,
      `retryCount=0`), `MT82HH` masih `CANCELLED`, dan satu backup job aktif.
      Worker `disabled_manually`; `pg_dump` aktual, enkripsi arsip, upload,
      manifest/signature/checksum, provenance, heartbeat, dan COMPLETED/VERIFIED
      belum tercapai. Diagnostic stderr runner tetap belum cukup spesifik pada
      run historis tersebut.
- [ ] Root-cause diagnostic-only follow-up (2026-12-21): source audit pada
      `backup-worker.yml`, CI environment mapping, `verify-config.ts`,
      `getDirectDatabaseUrl()`, `verifyPgDumpReadiness()` dan `runCommand()`
      mengonfirmasi worker memetakan secret `HAFTA_DIRECT_DATABASE_URL` ke
      `DIRECT_DATABASE_URL` pada verifier dan subprocess menerima environment
      eksplisit melalui `postgresProcessEnv()`. CLI dipanggil dengan `spawn`
      dan argumen terpisah (tanpa shell), stderr ditangkap terbatas di memori,
      lalu classifier mengembalikan pesan tetap dari allowlist. Tidak ditemukan
      bukti source untuk quoting atau secret mapping yang keliru. Worktree
      diagnostik terisolasi menambahkan perbandingan runtime, DNS/TCP/TLS,
      native `psql`, helper aplikasi, dan schema-only; uji lokal memakai URL
      direct yang sudah ada lulus pada kedua jalur dan schema-only. Bukti lokal
      belum menentukan perilaku runner Linux. Quality gates terarah lulus
      (ESLint, TypeScript, 37 regression tests, `git diff --check`).
- [x] Diagnostic-only patch dipush setelah sesi GitHub
      CLI existing pulih: `develop@7a16d34762962c6333a2022dcef4235aff2c4da4`.
      CI push lulus. Hafta Backup Worker terverifikasi `disabled_manually`.
      Satu dispatch diagnostic-only `50751108671` berjalan hanya job
      `Read-only direct PostgreSQL diagnostic`; job quality dilewati. Report
      aman dari runner Linux x64: psql/pg_dump/pg_restore 18.7 dari bundle,
      URL direct unpooled dan struktur valid, expected database/role/endpoint
      cocok dengan URL operasional, DNS 6 alamat (3 IPv4/3 IPv6), TCP 5432
      lulus, SSLRequest diterima dan TLSv1.3 terotorisasi. Native `psql` dan
      helper aplikasi sama-sama gagal sebelum query identity: exit code 2,
      signal/spawn error/SQLSTATE tidak ada. Schema-only dilewati. Safe
      classifier tidak mengenali stderr aktual, yang tidak disimpan dan tidak
      dicetak. Hasil ini menolak indikasi DNS/TCP/TLS dasar dan source helper
      versus native sebagai perbedaan yang terbukti, tetapi **belum membuktikan
      akar masalah** (mis. autentikasi/negosiasi libpq belum dapat dipisahkan).
      Diagnostic-only run tidak memanggil scheduler atau membaca/meng-claim
      queue. Jangan jalankan diagnostic cloud berikutnya tanpa ACC baru.
- [x] Follow-up source audit (tanpa cloud dispatch): `2d9fa66` berisi evidence
      terdahulu saja. Source pada `7a16d34` memanggil `resolvePostgresExecutable`
      untuk direct `psql` dan helper aplikasi, jadi keduanya memakai binary
      bundled yang sama; hasil run `50751108671` belum membandingkan system
      client independen. Paket terkunci `@equin/pg-client-linux-x64@18.7.1`
      menyatakan libpq statically linked. Pemeriksaan ELF lokal terhadap file
      paket Linux mencatat dynamic dependencies `libm.so.6` dan `libc.so.6`,
      tanpa `libpq.so`, `libssl.so` atau `libcrypto.so`; jadi `found=false` /
      `not-dynamically-resolved` bukan bukti shared libpq yang hilang. Client
      MacPorts lokal `psql 18.7` memakai `libpq.5.dylib` dan OpenSSL 3 dinamis,
      tetapi perbedaan OS membuatnya bukan pembanding runtime Linux.
- [x] Koneksi direct masih membawa `sslmode` dan `channel_binding` dalam URI
      sanitized yang diberikan ke libpq; tidak adanya `PGCHANNELBINDING` pada
      environment sebelumnya tidak membuktikan parameter terbuang. Source kini
      juga memetakan query `channel_binding` ke `PGCHANNELBINDING` secara
      eksplisit, menghapus `PGPASSWORD` kosong dan memakai `PGPASSFILE` saja.
      Test mengunci TLS/channel binding, percent-decoding dan quoting password
      pgpass, serta tidak adanya `PGPASSWORD`. Perbaikan ini menghilangkan
      ambiguitas config, tetapi belum membuktikan penyebab exit 2 sebelumnya.
- [x] Diagnostic source kini menjalankan bundled `psql`, client system
      `psql` yang berbeda bila tersedia dan major-compatible, serta helper
      aplikasi sebagai jalur terpisah. Tidak ada pembuatan resource atau
      dependency. Diagnostic dipisah ke workflow manual
      `.github/workflows/direct-database-diagnostic.yml`; `.github/workflows/ci.yml`
      selalu menjalankan quality gate normal pada push/PR tanpa diagnostic job
      atau kondisi skip. DNS/TCP/TLS probes dihapus dari diagnostic agar PASS
      run sebelumnya tidak diulang. Workflow manual tidak ikut dijalankan oleh
      CI reguler. Targeted lint, TypeScript, 38 regression tests, dan
      `git diff --check` lulus.
- [x] ACC independent-client diagnostic 2026-12-21 dijalankan satu kali sebagai
      run `50755455215` pada `develop@5ef7a1c`. Workflow memastikan system
      PostgreSQL client tersedia pada `/usr/lib/postgresql/18/bin/psql`. Binary
      sudah tersedia, sehingga step install PGDG ephemeral tidak dijalankan;
      fallback resminya adalah `postgresql-client-18`. Runtime menunjukkan
      system psql `18.7`, berbeda dari bundled psql `18.7`. DNS/TCP/TLS tidak
      dijalankan ulang. Secret tidak diubah.
- [ ] Hasil perbandingan: bundled direct psql, system direct psql, dan
      application helper semuanya gagal pada koneksi dengan `exitCode=2`, tanpa
      signal, spawn error, atau SQLSTATE. Environment ketiganya menunjukkan
      `PGPASSFILE` dan `PGCHANNELBINDING`; `PGPASSWORD` tidak ada. Struktur URL
      direct valid, unpooled, parameter `sslmode=require` dan
      `channel_binding=require` terdeteksi, serta endpoint/database/role dalam
      konfigurasi cocok secara sintaktis dengan `DATABASE_URL`. Query identity
      belum berhasil, sehingga identitas aktual PostgreSQL belum terverifikasi.
      Karena ketiga client independen gagal sama, evidence mengarahkan ke
      konfigurasi koneksi bersama; ia tidak membedakan password/passfile,
      autentikasi, atau parameter libpq.
- [ ] Safe classifier masih tidak mengenali pesan stderr aktual; raw stderr
      tidak dicetak maupun disimpan dan SQLSTATE tidak tersedia. Schema-only
      dilewati karena koneksi tidak lulus. Diagnostic melaporkan
      `operationalWorkerInvoked=false`, `schedulerInvoked=false`, dan
      `backupQueueReadOrClaimed=false`. Worker tetap `disabled_manually`;
      `ESBLBM` tetap queued dan `MT82HH` cancelled. Tidak ada dispatch kedua,
      backup, perubahan secret, atau acceptance operasional. Akar spesifik
      tetap belum terbukti.
- [x] Perbandingan empat jalur terbaru dijalankan satu kali pada
      `develop@8aaa006`, run `50787936719`. System `psql 18.7` dan bundled
      `psql 18.7` berbeda executable. Jalur A (system psql, URI secret asli),
      B (system psql, variabel libpq minimal), dan C (system psql, PGPASSFILE
      dari parser aplikasi) semuanya menjalankan query read-only dan cocok
      dengan database `hafta-fisioterapi-db` serta role `neondb_owner`.
      C membuat PGPASSFILE mode `0600`; B memakai PGPASSWORD hanya pada env
      subprocess. URL tetap unpooled dengan `sslmode=require` dan
      `channel_binding=require`. DNS/TCP/TLS tidak diulang.
- [ ] Jalur D, `verifyPgDumpReadiness`, gagal pada exit 2; tidak ada signal,
      spawn error, atau SQLSTATE. Sanitizer mencatat stderr 81 byte, satu baris
      kelas `CLIENT`, tanpa teks mentah. Bukti ini mengisolasi masalah ke
      eksekusi helper aplikasi setelah tiga jalur native sukses, tetapi belum
      membuktikan apakah penyebabnya URI helper yang disanitasi/argumennya
      atau query privilege helper. D menjalankan query berbeda yang lebih
      luas daripada query identitas A–C. Karena stderr aktual tidak tersimpan,
      pesan spesifik tidak dapat dipulihkan dari run ini.
- [x] Diagnostic tetap read-only: `operationalWorkerInvoked=false`,
      `schedulerInvoked=false`, `backupQueueReadOrClaimed=false`. Schema-only
      dilewati karena jalur D gagal. Worker terverifikasi
      `disabled_manually`; run ini tidak mengubah antrean, sehingga
      `ESBLBM` tetap queued dan `MT82HH` tetap cancelled. Tidak ada run
      diagnostic tambahan, perubahan secret, backup, atau restore.
- [x] Berdasarkan perbandingan run `50787936719`, helper sebelumnya selalu
      memilih bundled PostgreSQL 18.7 pada Linux, sedangkan native comparison
      yang lulus memakai system PostgreSQL 18.7. Resolver kini memilih system
      `psql`, `pg_dump`, dan `pg_restore` hanya jika ketiganya berasal dari
      direktori yang sama dan melaporkan versi lengkap yang sama (major 18);
      bila set tidak tersedia/kompatibel, ketiga tool tetap memakai bundle
      bersama. Workflow worker menyiapkan client system 18 dan
      manual dispatch default tidak menjalankan scheduler agar validasi antrean
      existing tidak membuat jadwal baru. Lint, typecheck, 40 targeted tests,
      YAML parse, dan `git diff --check` lulus.
- [x] Cloud acceptance untuk `BKP-20261221-ESBLBM` lulus pada satu dispatch
      queue-only `50790777003` dengan source `9784f41`; `run_scheduler=false`.
      Preflight pada runner lulus 14/14, termasuk koneksi direct, privilege,
      schema-only, dan psql/pg_dump/pg_restore PostgreSQL 18.7 dari toolchain
      system yang sama. Worker melaporkan `completed BKP-20261221-ESBLBM:
      Backup selesai dan terverifikasi.` Tidak ada scheduler invocation atau
      job lain diproses. Implementasi menandai job COMPLETED sesudah upload
      artefak terenkripsi, pemeriksaan signature manifest, checksum arsip
      terenkripsi/plaintext, `pg_restore --list`, pencatatan verification,
      dan heartbeat worker/job; sehingga completion log ini membuktikan full
      dump, enkripsi, upload R2, manifest/signature/checksum, provenance job,
      dan verification berhasil. Worker tetap aktif agar cron worker
      melanjutkan jadwal harian Full System pukul 02.00 WIB.
- Retry existing bounded pada `maxRetries` (default 3) dengan waktu ulang dari
  backoff yang ada. Pemeriksaan read-only database menunjukkan job ini sudah
  terminal: `FAILED`, `retryCount=3`, `maxRetries=3`, `attempt=4`,
  `errorCode=PG_DUMP_FAILED`. Tidak ada retry internal tersisa.
- Acceptance tercapai: satu backup cloud existing berstatus `COMPLETED` dan
  `VERIFIED`, tanpa restore, job baru, atau dependensi Mac. `MT82HH` tetap
  `CANCELLED`; `ESBLBM` diproses satu kali.

### 4. Test authorization regresi

- [x] Therapist unassigned tidak bisa read/write rekam medis.
- [x] Therapist unassigned tidak bisa melihat/mengekspor intake.
- [x] Patient tidak bisa membuka dokumen/record pasien lain.
- [x] Super Admin tanpa clinical permission tidak bisa membuka rekam medis.
- Acceptance: test gagal jika scope assignment dihapus dari query/action.
- Status: `tests/authorization/clinical-scope.test.ts` (33 test) mencakup tulis
      rekam, baca rekam (`getTherapyProgressById`), metadata/lampiran rekam,
      surat intake, unduh dokumen, IDOR pasien, dan matriks izin lintas peran.

## Prioritas P1 — sebelum rilis stabil

### 5. Mobile Gate penuh

- [x] 320 px, 360 px, 390 px, 430 px.
- [x] 768 px dan 834 px tablet.
- [x] 1024/1280/1440 px desktop.
- Halaman diuji: `/`, `/login`, `/kontak`, `/maintenance`, `/dashboard`,
  `/dashboard/documents`, `/dashboard/progress`, `/dashboard/patients`, serta
  portal pasien (`/dashboard`, `/dashboard/progress`, `/dashboard/history`).
- Hasil: **overflow horizontal 0 px di semua kombinasi** (metode iframe
  berlebar terkunci; `scrollWidth - clientWidth`).
- [x] Tap target utama halaman Dokumen: pencarian, Filter, dan Unggah kini
  **44 px** di mobile; tombol hapus ikon memakai utilitas `.tap-target`
  (area sentuh 44 px tanpa mengubah ukuran visual).
- [ ] Sisa: beberapa kontrol bersama (pagination, tombol ikon lain) masih 40 px
  dan breadcrumb berupa tautan teks — perlu pass desain terpisah bila ingin
  seluruhnya ≥44 px.
- Acceptance: tidak ada body-level horizontal scroll **tercapai**; tap target
  utama sebagian tercapai (lihat sisa di atas).

### 6. Halaman dokumen pasien

- [x] Route `/dashboard/documents` untuk USER (aturan route `ALL_ROLES`,
      guard halaman memakai `document:read-own`).
- [x] Hanya dokumen `patient_visible` milik pasien sendiri (filter query pada
      `patients.user_id`, `patient_visible = 1`, status `ACTIVE`).
- [x] Unduh lewat `/api/documents/[id]` yang diproteksi + audit
      (`document.download`).
- [x] Navigasi pasien: menu **Terapi → Dokumen**.
- Bukti uji: pasien Budi melihat 8 dokumen miliknya; unduh dokumen sendiri
  `200 image/png`; dokumen pasien lain `403`; dokumen internal tidak muncul.
- Catatan: tombol unggah/hapus otomatis tidak tampil untuk pasien.
- Acceptance: object-level authorization diuji untuk pasien lain.

### 7. Halaman Super Admin yang belum ada

- [ ] `/dashboard/users/[userId]` detail pengguna.
- [ ] `/dashboard/roles` (v1 boleh read-only code-defined matrix).
- [ ] `/dashboard/staff` atau dokumentasikan resmi sebagai out-of-scope v1.
- Acceptance: route tidak muncul di navigasi jika belum diimplementasikan, dan
      keputusan scope dicatat di PRD.

### 8. Monitoring error produksi

- [x] Integrasi Sentry/OpenTelemetry.
- Bukti: `@sentry/nextjs` + `withSentryConfig` di `next.config.ts`,
      `sentry.server.config.ts`/`sentry.edge.config.ts`,
      `instrumentation.ts`/`instrumentation-client.ts`,
      `Sentry.captureException` pada `app/global-error.tsx`, dan health check
      event masuk `lib/monitoring/sentry-health.ts` di Control Center Super
      Admin (test: `tests/monitoring/sentry-health.test.ts`).
- [x] Redaksi ketat: tanpa nama, kontak, diagnosis, isi rekam medis, token, cookie.
- Bukti: `lib/monitoring/scrub.ts` membuang user/header/cookie/body/query string
      dan meredaksi email/telepon/NIK pada `message`/`extra`/`contexts`/`tags`;
      `dataCollection` mematikan pesan exception, breadcrumb `console`, dan
      variabel stack. Test: `tests/security/sentry-scrub.test.ts`,
      `tests/security/csp-sentry.test.ts`.
- [x] Hubungkan digest error boundary dengan referensi insiden.
- Bukti: suffix referensi `HF-{kode}-{suffix}` diturunkan dari `error.digest`
      (`createIncidentReference` di `components/errors/error-state.tsx` dan
      `global-fatal-fallback.tsx`) sehingga referensi yang diberikan pasien dapat
      dicocokkan dengan digest di log server dan event Sentry yang sama; halaman
      insiden tidak pernah menampilkan digest mentah (lihat `docs/ERROR-SYSTEM.md` §6).
- Acceptance: error produksi dapat ditelusuri tanpa data pasien.

## Prioritas P2 — peningkatan

### 9. Dead UI primitives

- [ ] Putuskan hapus/dipertahankan: `components/ui/pagination.tsx`,
      `tabs.tsx`, `sheet.tsx`, `chart.tsx`.
- Acceptance: tidak ada komponen tanpa pemilik/roadmap.

### 10. Fallback preview PDF

- [x] Pratinjau rekam medis dirender di modal (iframe satu tingkat) agar viewer PDF
      tidak kosong karena iframe bertingkat.
- [x] Toolbar tambahan (Cetak/Unduh PDF/Buka di tab) dihapus: viewer PDF bawaan
      sudah menyediakan cetak dan unduh, sehingga seluruh alur selesai di modal.
- [x] Tombol Coba lagi saat PDF gagal dibuat.
- Catatan CSP: `connect-src` wajib memuat `data:`/`blob:` dan `worker-src` wajib
      memuat `blob:`; tanpa itu `@react-pdf/renderer` (WASM Yoga + worker) macet
      di status "Menyiapkan dokumen PDF…". Lihat `next.config.ts`.
- **Iframe PDF diganti penampil canvas (pdf.js).** Iframe hanya bekerja bila
  browser punya viewer PDF internal; iOS Safari tidak punya toolbar, dan sebagian
  browser Android (Firefox, Samsung Internet) tidak merender PDF di iframe sama
  sekali. Sekarang halaman PDF digambar ke `<canvas>` lewat `pdfjs-dist`
  (`components/pdf/pdf-canvas-viewer.tsx`) sehingga tampil di semua browser,
  dengan toolbar sendiri (**Unduh PDF**, **Cetak**) dan cetak via `window.print`
  (CSS `body:has(.pdf-print-root)` hanya mencetak kanvas dokumen). Modal pratinjau
  full screen di mobile (`100dvh`, safe-area atas).
- Kinerja render PDF:
  - logo PDF memakai aset ringan `logos-text-pdf.png` (59 KB) — render 3,8 s → ~1,2 s
    dan ukuran PDF 1,39 MB → 72 KB;
  - lampiran R2 diambil paralel (bukan berurutan);
  - cache render server 60 detik (kunci `id + updatedAt + jumlah lampiran`);
  - halaman dirender bertahap (canvas placeholder + IntersectionObserver);
  - cache byte PDF di klien 20 detik.
  Hasil ukur (dev): buka pertama ~1,9 s, buka ulang ~0,7 s.

### 11. Rate limit/cache endpoint publik

- [ ] `/api/reviews` — cache dan batasi request berlebihan.
- [ ] Pastikan respons tidak membocorkan data internal.

### 12. Perbarui laporan QA setiap rilis

- [ ] Regenerate `artifacts/qa/qa-report-hafta-<tanggal>.pdf`.
- [ ] Perbarui status temuan di `scripts/qa/qa-report-data.ts`.
- [ ] Simpan screenshot bukti baru di `artifacts/qa/screenshots/`.

## Cara menjalankan quality gate

```bash
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/eslint .
./node_modules/.bin/vitest run
corepack pnpm build
```

Generator laporan QA: lihat `scripts/qa/README.md`.

## Consolidated Phase 6 / Phase 7.1 / Phase 7.2 acceptance — 2026-12-17

This section supersedes the older interim Phase 6 browser counts and status
claims above. It records the final execution batch and keeps untested work open;
historical skipped cases are not counted as passes. Source identity: canonical
repository `/Users/mac/Documents/CODE/cln-haftateraphys`, branch `develop`,
HEAD `8b3bd80` (dirty working tree, including existing user changes). No branch,
remote, operational environment, database, provider, or credential was changed.

### Phase 6 — 21 acceptance groups

| # | Requirement | Status | Implementation / evidence | Remaining limitation / assigned phase |
|---:|---|---|---|---|
| 1 | Emergency authorization PostgreSQL transitions | VERIFIED | Disposable PostgreSQL: 16/16 focused cases passed, including replay, revoked/expired session, changed role, concurrent consumption, fresh step-up and target binding. | Application-level proof only; provider containment remains Phase 7.3. |
| 2 | Disposable authenticated browser environment | VERIFIED | Existing harness created isolated PostgreSQL, local S3-compatible storage, Next runtime, synthetic accounts and clinical/document fixtures; no operational `.env` was loaded. | Local S3 does not implement SigV4 validation; Phase 7.3. |
| 3 | Cross-role representative browser coverage | PARTIAL | Actual Chrome: five implemented roles (Super Admin, Admin, Terapis, Staff, Pasien), representative routes, 375/768/1440px dashboards; 107 assertions passed, 0 failed, no sampled server errors. | Not a complete role-feature acceptance matrix; unsampled workflows remain Phase 7.1. |
| 4 | Shared component consumer consistency | PARTIAL | Existing shared implementations retained; actual checks exercised button/actions, input, Select, calendar, dropdown, tooltip, modal and history consumers. | Consumer-by-consumer visual inventory and remaining distinct consumer behavior need Phase 6 follow-up. |
| 5 | Design tokens, typography and sizing | PARTIAL | Orange focus token and shared controls present; mobile/tablet/desktop dashboard renders and focus behavior passed in representative browser checks. | Full typography, spacing, contrast, disabled states and all-role design audit not established. |
| 6 | Calendar, select, dropdown, popover and tooltip | PARTIAL | Browser verified calendar opens from input, filter Select, top-nav dropdown opens and closes on Escape, tooltip keyboard focus and arrow. | All placements, mobile collision, outside click and every consumer not covered. |
| 7 | Super Admin dashboard feedback | PARTIAL | Actual dashboard rendered at three widths; backup schedule success, pending duplicate prevention and failed-request rollback/feedback passed. | Perlu Tindakan overflow, sidebar permission inventory, and Preview Halaman palette not individually asserted in this run. |
| 8 | Backup detail modal | PARTIAL | Browser verified metadata loads, verification visible, contained scrolling, focus contained/restored; screenshots use synthetic backup metadata. | Mobile modal and all metadata fields/duration semantics not fully walked. |
| 9 | Recovery history | PARTIAL | Actual browser exercised search, status/kind filters, synthetic record, summary/lifecycle/audit tabs and audit actor. | More than 10 records, page transitions, full lifecycle actor/timestamp matrix and preservation of scroll/page selection remain unverified. |
| 10 | Emergency panel and persisted stepper | NOT_ASSESSED (browser) | Backend lifecycle and official service path passed within integrated disposable recovery harness; no browser backend success was fabricated. | Authenticated interactive emergency step-up through validation, closure and freeze release needs dedicated browser fixture. Phase 6. |
| 11 | Mutation and UI synchronization | PARTIAL | Actual schedule enable/disable, fixture restoration, pending duplicate prevention and transport-failure rollback/feedback passed. | Recovery approval/revocation/cancel/validate/close/release browser revalidation and filter/page/scroll preservation remain open. |
| 12 | MFA enrollment and profile UI | PARTIAL | Actual Better Auth synthetic login/MFA over HTTP; UI OTP keyboard/component evidence retained; recovery lifecycle used official fresh password/TOTP step-up. | Browser QR/manual key, plus-address label, recovery-code presentation, profile headings and security panel not fully exercised. |
| 13 | Email templates | PARTIAL | Shared template unit/render tests and mocked dispatch; no email sent. Integrated harness records no external dispatch. | Full template consumer inventory, event-specific rendered snapshots and real provider delivery remain Phase 7.3. |
| 14 | Product tour | VERIFIED (covered interaction) | Actual patient browser first-login, skip, replay, finish, completion persistence and refresh-without-repeat all passed. | Print-route exclusion not checked in this browser run; retain as open targeted case. |
| 15 | Maintenance and error pages | PARTIAL | Browser verified unauthorized, forbidden, not-found and maintenance response/content sanitization and mobile overflow. | Retry-loop and authenticated recovery-quarantine messaging not exercised in browser. |
| 16 | Responsive and accessibility | PARTIAL | Actual dashboard breakpoints at 375/768/1440; backup modal focus trap/restoration; dropdown Escape; tooltip keyboard/arrow; mobile maintenance overflow. | Full screen-reader, contrast, touch-target, reduced-motion and all overlay viewport coverage remain Phase 7.1. |
| 17 | Browser screenshots and interaction evidence | VERIFIED (representative only) | 107 actual browser assertions; sanitized synthetic screenshots retained under `artifacts/qa/phase-6-7-final/screenshots/` with private permissions. | Does not represent full visual QA or all role features. |
| 18 | Relevant regression, type, lint and build | VERIFIED (listed scope) | Consolidated Vitest: 537 passed, 10 skipped; skipped PostgreSQL emergency cases separately executed 16/16; standalone typegen+`tsc`, ESLint, clean webpack build and integrated recovery harness passed. | Skips remain skips unless a matching separately executed identity is listed; nonfatal `module.createRequire` warning remains. |
| 19 | Phase 7.3 provider acceptance | OPEN / RELEASE BLOCKING | Local proof covers disposable PostgreSQL/S3 and isolated restore/cutover/rollback only. | Exact target/emptiness, R2 auth/SigV4/private bucket, external SQL/provider scheduler containment, fresh provider point, provider restore/cutover/rollback, stale exception, Turnstile and Brevo delivery. |
| 20 | Git, migrations and infrastructure prerequisites | OPEN / RELEASE BLOCKING | Existing branch and dirty changes preserved; no operational migration/provider action performed. | Git reconciliation; migration 0040 deployment prerequisite; Neon ownership transfer; infrastructure consolidation; four production buckets; preserve evidence before Sandbox decommission. |
| 21 | Phase 6 closure decision | OPEN — NO-GO | Verified work is preserved; this run adds 107 browser checks and a current 8-stage integrated recovery lifecycle. | Groups 3–13, 15–16 retain concrete acceptance gaps above. Do not close Phase 6 by relabeling these as Phase 7 work. |

### Phase 7.1 — functional QA coverage

Role inventory from current navigation and route implementation: Super Admin,
Admin, Terapis, Staff, and Pasien (`USER`). Browser evidence covers dashboard
rendering and the representative routes recorded in group 3, but is not full
workflow acceptance. `HTTP/browser` means an actual isolated runtime response;
`unit/integration` means repository tests; `source` is inspection only.

| Domain / feature | Coverage and status | Remaining acceptance |
|---|---|---|
| Registration, login, logout, reset, verification, MFA/recovery codes | PARTIAL — unit/security tests, synthetic Better Auth HTTP password failure and MFA login, historical-session rejection; no full browser lifecycle. | Positive/negative browser workflows and recovery-code lifecycle for every applicable role. |
| Dashboards, users/roles, profile/settings | PARTIAL — five-role dashboard browser checks at three viewports; Admin/Staff user routes, Super Admin settings and selected role pages HTTP/browser checked. | Full CRUD, permission matrix, profile mutation and role-change outcomes. |
| Patient registration/intake/management and therapist assignment | PARTIAL — representative Admin/Terapis/Staff patient route responses and existing regression tests. | Complete positive/negative workflow, validation and cross-role ownership matrix. |
| Appointment/scheduling | PARTIAL — representative Admin/Terapis/Staff and Pasien routes plus repository tests. | Full create/edit/cancel, conflict, timezone and permission scenarios. |
| Medical records, anatomy/assessment, treatment plans, home programs, consent | NOT FULLY ASSESSED — existing feature and regression tests only; no complete browser walkthrough this batch. | Role-based create/read/update, versioning, consent and cross-patient negative scenarios. |
| Documents: upload, preview, download, scope | PARTIAL — integrated isolated HTTP returned original PDF/PNG MIME and SHA; unauthenticated 401, cross-patient 403, post-restore access verified. | Full browser upload/preview/download UX, invalid MIME/size and complete role scope matrix. |
| Notifications | PARTIAL — mocked/unit reliability and quarantine suppression evidence; no actual mail sent. | In-app event matrix and provider delivery (Phase 7.3). |
| Backup, restore, scheduler, recovery/quarantine | VERIFIED for integrated local lifecycle — full system backup, application-ready restore, reconciliation, persistent quarantine, readiness, release, disposable cutover/rollback and failure injection passed. | Provider-level acceptance remains Phase 7.3; emergency panel browser lifecycle remains Phase 6. |
| Maintenance, product tour, error pages | PARTIAL — representative actual browser content, tour interaction and safe error responses. | Retry loop, print route, quarantine browser UX and full role acceptance. |

Phase 7.1 decision: **PARTIAL / NO-GO for full functional acceptance**. This is
not a finding that untested workflows fail; their acceptance is outstanding.

### Phase 7.2 — security QA findings and coverage

| Severity | Finding / root cause | Remediation or evidence | Residual status |
|---|---|---|---|
| P0/P1 | No new reproducible local P0/P1 defect in the executed targeted gates. Emergency authorization PostgreSQL test had previously been skipped by the default suite. | The exact PostgreSQL test identity and related emergency queue tests ran on disposable PostgreSQL: 16/16 pass. Integrated lifecycle enforced historical session rejection, target binding, quarantine, role/origin denial and no external email. | This is scoped evidence, not complete security acceptance or provider writer containment. |
| P1 (remediated) | Production dependency graph contained known advisories in older Next.js/Better Auth/Vite-family versions and vulnerable transitive ranges. | Updated affected packages and constrained vulnerable transitive resolutions; `pnpm audit --prod` now reports zero advisories. Regression, type, lint and production build passed after updates. | Re-run audit at release against the then-current lockfile/advisory database. |
| P2 | `module.createRequire` argument parsing warning from bundled disposable adapter in `db/index.ts`. | Build trace shows warning is non-fatal; disposable adapter requires explicit local E2E markers, dev/test mode, loopback target/ports, exact disposable database identity and canonical harness module path. Production build passes and production mode fails the guard. | Technical debt; do not relax guards. |
| P2 / open | Storage request timeout, graceful shutdown/remote side-effect limitations, notification idempotency and provider dispatch are not all verified through actual external providers in this batch. | Existing focused tests and safe local integration retained; remote cancellation and provider delivery are not claimed. | Remaining tests and provider acceptance; release-blocking where specified below. |

Security review evidence: production dependency audit (0 advisories); 537
repository tests pass with 10 explicitly skipped identities; focused disposable
PostgreSQL emergency transitions 16/16; integrated lifecycle 8 stages; actual
isolated auth/MFA and document HTTP boundaries; five-role sampled routes; source
review of authorization, recovery, guards, headers, file validation and logging.
Source inspection alone is not runtime proof. No actual Turnstile, Brevo delivery,
provider credentials, external SQL writer, or provider scheduler was exercised.

The 10 default-suite skips are not counted as passes. Identity reconciliation:
one emergency PostgreSQL transition test and one emergency queue PostgreSQL test
were independently run together (16/16 total); five coordination PostgreSQL
cases retain the Phase 5 disposable PostgreSQL evidence; three quarantine-release
PostgreSQL cases retain prior focused disposable evidence and are additionally
covered by the present integrated release/interruption stage. All other tests
ran in the consolidated suite. Preserve the per-command reports as evidence.

### Execution update — 2026-12-17 (synthetic browser expansion)

The existing browser harness was extended to exercise a real browser sign-in
attempt for the synthetic plus-address MFA account, 12 terminal recovery-history
fixtures, page 2/search reset, and keyboard route checks. Fixtures are inserted
only in disposable PostgreSQL; terminal rows are FAILED and are not presented as
successful recovery. Turnstile is mocked only in the isolated browser/runtime
test adapter; actual Turnstile remains provider acceptance.

| Item | Before this execution | Result / status after execution | Remaining work |
|---|---|---|---|
| Browser MFA login, plus address and OTP | HTTP login/MFA verified; browser sign-in not exercised | **BLOCKED (browser acceptance)** — the email field is valid after entry and the form reports valid, but the browser run produced no `/sign-in/email` request and did not reach the MFA challenge. Invalid/valid OTP was therefore not submitted through this UI. This is not counted as a pass or as a confirmed application defect; the browser submission root cause needs resolution. | Reproduce with a safe browser trace that records only route/status/field-state booleans; verify plus-address password submit, invalid OTP clearing, valid OTP session and recovery-code flow. Do not include credential values. |
| Recovery history >10 rows and pagination | Fixture had fewer than 10 rows; page transition unverified | **VERIFIED (actual disposable browser)** — 12 synthetic terminal failures; newest item on page 1, page 2 item visible, search reset returned matching result. | Actor/timestamp matrix and mutation-driven history revalidation/preserved modal selection remain open. |
| Schedule toggle | Previous browser evidence passed enable/disable and transport rollback | **VERIFIED again (actual browser)** — confirmation, state change/restoration, pending duplicate prevention and network-failure rollback/feedback passed. | No failure/conflict from official server-action authorization was simulated in this batch. |
| Product tour | Replay/finish persistence had prior actual evidence | **VERIFIED again (actual browser)** — first-login, skip, replay, finish, completion persistence and refresh no-repeat passed. | Print-route exclusion remains open. |
| Keyboard tooltip and filter Select | Representative interaction evidence existed | **VERIFIED in latest browser run** — Select opens; tooltip opens on keyboard focus and its arrow is visible. | Other distinct overlay consumers and mobile collision remain open. |
| Five-role route walkthrough | 107 browser checks, representative routes only | **PARTIAL** — latest browser run reported 114 PASS and 1 FAIL; the failing item is the blocked MFA UI submit above. The browser command exited nonzero and is not a full-harness PASS. | Cross-role clinical workflows and direct-route permission-denial matrix remain unaccepted; retain existing actual cross-patient document 403 and authorization tests. |

No application source/dependency change occurred in this expansion; only the
disposable harness and this evidence ledger changed. Therefore existing 537
regression, 16/16 PostgreSQL, 8/8 integrated lifecycle, standalone typecheck,
full ESLint and clean webpack build remain valid for their earlier tested
source identity. The new browser-only command exits nonzero because of the MFA
browser blocker; it intentionally skips the full integrated lifecycle, whose
previous successful 8/8 evidence remains separate.

### Final source and lockfile identity for this execution

- Canonical root: `/Users/mac/Documents/CODE/cln-haftateraphys`.
- Branch / HEAD: `develop` / `8b3bd80eb1c8f97028814aee976b718a6458209e`.
- `package.json` SHA-256: `b82d7c75ebb9432f28951ee47c4ea72cc373e0fb44ba25d9064d3019f4ae1cfd`.
- `pnpm-lock.yaml` SHA-256: `34becc416764a3c2526a9afc9e1c1c6f43dc1635e6269b4d123c83db045d75ea`.
- `pnpm install --lockfile-only --frozen-lockfile --offline`: PASS. A full frozen
  install was not run because pnpm requested replacing `node_modules`; it aborted
  without removal to avoid disturbing a runtime that may use that tree.
- Working tree has 184 dirty paths and remains preserved. Fingerprint below is
  SHA-256 `bb3abbcaf97b05ccf84cb969ac8d2770d7400b64a69a31303b11bb211b35ceda`.
  It hashes the tracked binary diff plus the filtered status/path list, excluding
  this ledger, generated QA artifacts, `.env*`, `.git`, `node_modules` and build
  outputs. It is a working-tree identity aid, not a clean-tree claim.

### Release decisions and Phase 7.3 handoff

- Phase 6: **NO-GO / OPEN**, because emergency panel browser acceptance, history
  actions and MFA browser submit remain unproven. History pagination and schedule
  failure rollback now have actual browser evidence; full recovery mutation
  synchronization remains unproven.
- Phase 7.1 functional acceptance: **PARTIAL / NO-GO**; role-feature matrix above
  shows actual coverage and untested workflows.
- Phase 7.2 security acceptance: **PARTIAL / NO-GO**; no open local critical/high
  dependency advisory remains, but the full security matrix and provider gates
  are incomplete.
- Phase 7.3: **HANDOFF PREPARED, NOT ACCEPTED**. Before provider activity, obtain
  exact approved target identities and prove database/bucket emptiness; verify
  real R2 credential/SigV4 and private access; contain provider scheduler and
  direct/external SQL writers; identify a fresh signed recovery point; execute
  actual application-ready restore, stale emergency exception, controlled
  cutover and rollback; separately verify Turnstile and Brevo delivery. No cloud
  resource or provider operation was performed in this batch.
- Production: **NO-GO** until Phase 6, full Phase 7.1/7.2, mandatory Phase 7.3,
  Git reconciliation, migration 0040 deployment prerequisite, Neon ownership
  migration, infrastructure consolidation, four-bucket production plan, and
  evidence-preserving Sandbox decommission are complete.

### Final execution amendment — 2026-12-17

This amendment supersedes stale interim browser counts in the acceptance table
above. No application or dependency implementation changed in this continuation;
only the disposable recovery browser harness, this ledger, and QA evidence changed.
The source/lock identities are listed in
`artifacts/qa/phase-6-7-final/execution-evidence-2026-12-17.json`.

| Open/partial requirement | Executed result | Decision and exact remaining limitation |
|---|---|---|
| Browser MFA and plus-address submit | Actual isolated Chrome: the client submit handler was hydrated; plus-address form accepted; challenge displayed; invalid OTP rejected and cleared; valid synthetic TOTP issued Better Auth session. Focused harness **10/10 PASS, exit 0** after making fixture generation avoid the TOTP 30-second expiry boundary. | **VERIFIED for browser login/MFA only.** MFA enrollment QR/manual key, account security profile, recovery-code display/use, and role/session mutation matrix remain OPEN. Earlier harness failures were stale-locator/timing and TOTP-boundary fixture defects; no auth guard or app code was weakened. |
| Cross-role browser sample and responsive dashboards | Latest complete browser walkthrough: five roles at 375/768/1440; backup detail and focus restoration; schedule success, duplicate prevention, network failure rollback; calendar, nav Escape, filter Select; recovery history search/filter/tabs/12-row pagination/audit actor; tooltip keyboard/arrow; tour skip/replay/finish/persistence; error pages. **121 PASS, 1 FAIL, exit 1** before the TOTP fixture-window adjustment. | **PARTIAL.** One full walkthrough command was nonzero; the sole failure is independently fixed and passes in the focused MFA run. A full walkthrough was not rerun after that fixture-only adjustment, so do not report a full browser command PASS. Clinical and administrative CRUD workflows are not covered by route walkthroughs. |
| Backup detail modal | Actual browser verified hydrated trigger, dialog open, title, metadata, verification, contained scroll, focus contained and restoration. | **VERIFIED for tested desktop path.** Mobile detail layout and every metadata field remain PARTIAL/OPEN Phase 6. |
| Recovery history | Actual browser tested >10 synthetic terminal records, page 1/page 2, search reset, status/kind filter, summary/lifecycle/audit tabs and actor. | **PARTIAL.** Recovery mutation-driven revalidation, accurate full actor/timestamp matrix, and preserving modal/page/scroll under recovery actions remain OPEN Phase 6. |
| Emergency panel browser lifecycle | Prior integrated official-service recovery remains **8/8 PASS, exit 0**; current browser run did not submit the emergency lifecycle. | **OPEN / NO-GO Phase 6.** No browser evidence for incident binding, step-up, safety backup, countdown, validation, closure and freeze release as separate confirmed steps. |
| Schedule mutation synchronization | Actual browser confirmed backend success, state restore, pending duplicate prevention, and transport failure rollback with feedback. | **VERIFIED for schedule toggle.** Recovery lifecycle mutations and data preservation under those mutations remain OPEN Phase 6. |
| Product tour | Actual patient browser: first login, skip, replay, finish, completion persistence and refresh no-repeat passed. | **VERIFIED for these interactions.** Print-route exclusion remains OPEN Phase 6. |
| Maintenance/errors/accessibility | Actual browser checked unauthorized, forbidden, not-found and maintenance content/sanitization/mobile overflow; modal focus containment/restoration; Escape and keyboard tooltip. | **PARTIAL.** Maintenance retry, quarantine messaging, complete contrast/touch/screen reader/reduced-motion matrix remain OPEN. |
| Clinical and administrative workflows | Focused authorization/clinical-scope/scheduling/API/security suites passed; direct document route 401 unauthenticated and cross-patient 403 remain prior actual HTTP evidence. Five-role browser route sample passed. | **PARTIAL Phase 7.1.** No actual interconnected registration→intake/consent→assignment→appointment→assessment/records/plans/home-program/progress workflow was executed in this batch; document browser upload/preview/download and full CRUD/negative-role matrix remain open. |
| Security matrix | Focused 196 tests and additional 83 focused tests passed (overlap; do not add). Disposable PostgreSQL release tests 16/16 passed. Prior emergency PostgreSQL 16/16, document 401/403, and integrated recovery 8/8 evidence retained. | **PARTIAL Phase 7.2.** No new P0/P1 defect was reproduced in executed tests. Rate limits and input guards have unit evidence; full server-action/IDOR, suspended/role-change, recovery-code, upload/MIME/traversal, storage timeout, notification idempotency and provider security matrix remain OPEN/PROVIDER_REQUIRED as applicable. |
| Email templates and delivery | Existing template unit tests/mocked dispatch retained; no email was sent. | **PARTIAL.** Full event-template synthetic render inventory is still OPEN Phase 6; actual Brevo delivery remains Phase 7.3. |
| Disposable PostgreSQL execution blocker | `shmget: Operation not permitted` came from host System V IPC capacity: all 32 shared-memory slots were occupied; 31 unattached segments belonged to exited processes. Through the official elevated permission mechanism, only those stale, unattached segments were removed; the one segment associated with the active runtime PID was preserved. No sysctl/global OS security setting changed. Disposable `initdb` then worked; release interruption regression and integrated test passed. | **RESOLVED for local disposable execution.** Root cause was host IPC state, not application or PostgreSQL schema. No operational PostgreSQL was used. |
| Regression/build/dependencies | Existing 537 regression PASS, 10 skipped, prior integrated recovery 8/8, typecheck, full ESLint, webpack build, 0 production advisories, frozen lockfile PASS preserved. Latest focused Vitest sets: 196/196 and 83/83 (overlap); harness ESLint and diff check passed. | **VERIFIED within tested source identity.** Full integrated E2E/build were not repeated because only test harness/docs/evidence changed. Browser-only command is not the integrated lifecycle command. |

**Phase decisions after this batch:** Phase 6 **OPEN / NO-GO** (emergency panel lifecycle, remaining recovery mutation synchronization and listed UI cases are still unverified); Phase 7.1 **PARTIAL / NO-GO** (interconnected clinical CRUD acceptance missing); Phase 7.2 **PARTIAL / NO-GO** (security matrix remains incomplete); Phase 7.3 **HANDOFF PREPARED / NOT ACCEPTED**; production **NO-GO**. Preserve target emptiness, real provider credentials/SigV4/private access, external writer and scheduler containment, fresh RPO point, provider restore/cutover/rollback, stale emergency exception, Turnstile, Brevo, Git reconciliation, migration 0040, Neon ownership migration, infrastructure consolidation, four production buckets and evidence preservation before Sandbox decommission.

### Clinical workflow acceptance update — 2026-12-17

The existing disposable recovery harness now runs the official clinical server
actions and read services against its already-migrated disposable PostgreSQL and
local S3-compatible storage. It uses a real synthetic Better Auth registration;
the official Better Auth email verification endpoint accepted a synthetic,
short-lived signed verification link. No email was dispatched. The per-action
session actor is injected only inside the Vitest service test; this verifies
server-side permission and assignment logic with database persistence, while
actual Better Auth HTTP registration/verification and prior authenticated
document-route evidence remain separate.

| Requirement | Executed result | Decision and remaining limitation |
|---|---|---|
| Patient registration, authentication and email verification | Synthetic user registered through Better Auth HTTP; signed test verification link accepted at the official verification endpoint; DB readback reports verified. | **VERIFIED (isolated auth endpoint).** No outbound email transport or user-clicked email browser workflow was exercised. |
| Intake and consent | `startNewPatientIntake`, `savePatientIntake(..., 'submit')` and `grantMyConsent('CLINICAL_SERVICE')`; patient, submitted intake, consent status and actor read back from PostgreSQL. | **VERIFIED (official actions + PostgreSQL).** No production email or patient data used. |
| Therapist assignment | Admin action assigned synthetic therapist; active assignment and staff user identity read back. | **VERIFIED (official action + PostgreSQL).** Super Admin clinical write remains explicitly denied by policy. |
| Appointment lifecycle | Assigned therapist created a future initial assessment, rescheduled it, created a same-day follow-up and completed it; scheduled time and terminal status read back. | **VERIFIED (official actions + PostgreSQL).** This checks the existing appointment contract, not a browser form walkthrough. |
| Clinical assessment, anatomy and medical record | Therapist created and updated `therapy_progress_records`; anatomy region is recorded in the current `physicalExamination` assessment field; draft fields were read back, finalized, and exposed by the patient-scoped read service. | **VERIFIED for the implemented data model.** There is no separate anatomy assessment table in the current schema; no new schema was invented. |
| Treatment plan and home program | Therapist saved an ACTIVE visible plan and home program/item; persisted rows were read back and patient-owned official read services returned both. | **VERIFIED (actions, read services, PostgreSQL).** |
| Document upload, preview/download and patient result access | Therapist uploaded a synthetic PDF through `uploadDocument`, linked to the progress record; metadata, patient-owned download authorization and exact object bytes were verified using the official read service/local storage. Patient read their visible progress, plan, home program and document. | **VERIFIED (server action/read service + local object bytes).** This run did not exercise the newly uploaded document through authenticated browser HTTP; retain prior actual API evidence: unauthenticated 401 and cross-patient 403. Local S3 does not prove provider SigV4. |
| Notification event | Appointment completion generated the patient notification in PostgreSQL; the exact event title was asserted. | **VERIFIED (local persisted notification only).** Delivery, retry/idempotency and Brevo remain open/provider-specific. |
| Authorization matrix — clinical actions | Assigned therapist positive write; unassigned therapist denied; STAFF and SUPER_ADMIN progress writes denied; patient read-own succeeds and cross-patient progress/document reads are denied; unauthenticated action request rejected; unauthorized writes left row count unchanged. Admin assignment succeeds. | **VERIFIED (server-action/read-service tests on actual PostgreSQL with test actor injection).** Suspended/revoked sessions and role mutation rely on prior Better Auth/security evidence; direct API document 401/403 uses prior authenticated HTTP evidence. The full route/server-action matrix remains partial. |
| Connected clinical workflow test | `HAFTA_CLINICAL_ONLY=1 pnpm test:recovery-e2e`; isolated schema migration 41 records / 30 tables, runtime, synthetic Better Auth account, local storage, official actions and database readback; command exit 0. | **VERIFIED for this connected workflow scope.** Formal whole-product Phase 7.1 is not complete. Disposable evidence: `artifacts/phase-3-6-evidence/phase-7-clinical-workflow-acceptance.json`. |
| Initial test failures | The first clinical run exposed stale test expectations for rescheduled time and same-day completion; a second failure queried an empty document UUID after the first failure. | **FIXED_AND_VERIFIED (test harness only).** Assertions now use persisted reschedule state and select the actual same-day fixture; downstream security test asserts identity preconditions. No application authorization policy changed. |
| Incidental full browser/recovery harness run | Browser subrun reported **120 PASS, 3 FAIL** on backup schedule confirmation/state transition; a separate run reported **123 PASS, 0 FAIL**. The integrated run later safely failed at the existing stage-07 source rollback validation. | **OPEN / NOT ACCEPTED as a full harness.** The schedule interaction is flaky/unresolved; stage-07 failure remains a separate lifecycle blocker. Preserve previous 8/8 and 537-test evidence only as earlier source-specific evidence; this continuation did not produce a new full integrated pass. |

Remaining independent work is still OPEN: actual browser clinical form workflows,
MFA enrollment/manual-key/recovery-code flow, emergency panel browser lifecycle,
recovery mutation synchronization, suspended/revoked-session negative testing,
complete IDOR/server-action matrix, storage timeout, notification retry and
deduplication, full email-template rendering, and remaining UI/accessibility
items. This amendment does not close any Phase 6/7 group by reassignment.

**Decision:** connected clinical workflow scope **GO (scoped integration evidence)**;
Phase 6 **OPEN / NO-GO**; Phase 7.1 **PARTIAL / NO-GO overall** despite this
workflow acceptance; Phase 7.2 **PARTIAL / NO-GO**; Phase 7.3 **PROVIDER_REQUIRED**;
production **NO-GO**. Preserve all existing provider, Git, migration 0040, Neon
ownership, infrastructure consolidation, four-bucket and Sandbox-evidence gates.

Evidence handling note: the first clinical-only harness attempt reused and
overwrote `phase-3-6-5-local-acceptance.json` before the harness output path was
corrected. The clinical-only run now writes to
`phase-7-clinical-workflow-acceptance.json`. The previous 8/8 integrated result
remains summarized in `artifacts/qa/phase-6-7-final/execution-evidence-2026-12-17.json`,
the formal QA PDF, and this backlog, but its former standalone raw JSON is no
longer available. The latest full integrated attempt was nonzero and must not be
used to upgrade that historical result.

Focused authorization/reliability regression after workflow verification:
`clinical-scope`, intake notification, document download route, database
subprocess timeout, recovery action authorization/idempotency, emergency
actions, and email routing suites: **90 PASS, 1 SKIPPED**, exit 0. The skipped
identity is `emergency PostgreSQL transitions` (guarded by local socket
availability); it remains a skip here and is not recounted. Historical separate
disposable PostgreSQL emergency transition evidence remains 16/16 PASS.

## Regression closure continuation — 2026-12-17

This addendum supersedes the previous continuation's OPEN status for the
stage-07 rollback assertion, schedule-toggle browser check, and integrated
recovery run. It does not close the unrelated Phase 6/7 items below.

| Requirement | Status | Executed evidence | Remaining limitation / phase |
|---|---|---|---|
| Stage-07 source rollback | **FIXED_AND_VERIFIED** | `pnpm test:recovery-e2e` exit **0**; integrated recovery **8/8 stages PASS**. The prior assertion compared source state after rollback with the older backup snapshot. At that point the disposable source had valid post-snapshot changes in `appointments` and `patients`; rollback itself preserved the source state captured immediately before cutover. The PDF route returned HTTP 200, `application/pdf`, and the same SHA-256 as the pre-cutover source object. Candidate and source identities were distinct (`hafta_e2e_candidate` → `hafta_e2e_source`; local source bucket `source-documents`). Source runtime restarted healthy; the original authenticated patient session remained usable; source quarantine remained ACTIVE and bound to the source target. Rollback generation and private file generation both read **8**. | Harness baseline defect, not evidence of an application rollback defect. The exact post-snapshot writes producing the two-table drift were not individually attributed; the browser/recovery harness is the only writer context between snapshot and rollback. Direct SQL/provider writer containment remains Phase 7.3. |
| Clinical workflow fixture isolation | **FIXED_AND_VERIFIED** | Official actions/read services and PostgreSQL assertions passed; after readback, the integration test removes only its freshly created synthetic patient's document object and dependent clinical rows in a transaction. The integrated fixture precondition then passed with the expected two active recovery documents. | Workflow evidence is a disposable integration test, not authenticated browser form acceptance. No operational rows/storage were touched. |
| Backup schedule toggle regression | **FIXED_AND_VERIFIED (test harness)** | Latest integrated Chrome walkthrough: **124 PASS, 0 FAIL**. Starts deterministically disabled; verifies named schedule switch `false → true → false`, confirmation wording, pending duplicate prevention, transport-failure rollback, and error feedback. Assertions now observe the named switch rather than the first global `[role=switch]`. | No application toggle defect reproduced; schedule remains covered by this browser fixture. |
| Recovery/browser evidence preservation | **FIXED_AND_VERIFIED** | Each run has a unique ID/scope, UTC timestamp, HEAD, working-tree fingerprint, lockfile SHA-256, explicit result/exit code, and sanitized results. Integrated runs publish separate clinical, browser, recovery, and integrated evidence; each unique file is written mode 0600 then atomically renamed. A `latest-<scope>-PASS.json` pointer is replaced only by a passing result for that scope. | Earlier overwritten historical raw `phase-3-6-5-local-acceptance.json` was not found in private snapshots and remains unavailable; it was not reconstructed. Failed attempts are retained as separate run records. |
| Targeted security/reliability regression | **VERIFIED (focused scope)** | 12 relevant Vitest files: **114 PASS, 0 FAIL**, exit 0, covering patient/document authorization, dashboard authorization, MFA policy, rate limits, injection guards, DB subprocess timeout, storage, email routing/template, notifications, and backup security. Integrated disposable release-interruption regression also passed. | These suites do not constitute the full authorization/security matrix or provider tests. |
| Connected clinical workflow | **VERIFIED (disposable integration scope)** | Integrated run again passed registration-backed synthetic patient, verified email through Better Auth endpoint, intake/consent, admin assignment, therapist appointment/reschedule/completion, anatomy/clinical progress, plan, home program, document bytes/readback, patient-visible reads, notification persistence, and role denials. | Authentication was real for Better Auth signup/login and document HTTP routes; the clinical server-action suite injects actors and mocks `requireSession`. Actual authenticated browser form submission, server-action session binding, full CRUD and all five roles' negative matrix remain **OPEN, Phase 7.1**. |
| MFA and recovery UI | **PARTIALLY VERIFIED** | Actual browser Better Auth login: valid/invalid OTP, session issuance; post-restore old session denied and fresh password/TOTP session accepted. Official quarantine release endpoint required fresh password/TOTP. | MFA enrollment QR/manual-key presentation, recovery-code issue/use, and actual emergency panel step-up/validation/closure/freeze-release interaction remain **OPEN, Phase 6**. Lifecycle API acceptance is not panel-browser acceptance. |
| Remaining security/provider gates | **OPEN / PROVIDER_REQUIRED** | Local actual HTTP document request: unauthenticated **401**, cross-patient **403**; local application recovery and release tests pass. | Broader direct API/server-action IDOR, suspended/role-change/revoked-session matrix, actual R2/SigV4/private access, provider scheduler/direct-SQL containment, Turnstile, and actual Brevo delivery remain gated; no provider resource or operational environment was used. |

**Latest decision:** stage-07 rollback and schedule-toggle regression are closed;
the integrated recovery/browser harness is **PASS (8/8 stages, 124/124 browser
checks, exit 0)**. Connected clinical workflow is **PASS for disposable
integration scope only**. Phase 6, full Phase 7.1 and Phase 7.2 remain **OPEN /
NO-GO** for their listed browser/authorization/security gaps. Phase 7.3 remains
**PROVIDER_REQUIRED**; production remains **NO-GO**. Git reconciliation,
migration `0040`, Neon ownership migration, infrastructure consolidation, the
planned four production buckets, and evidence-first Sandbox decommissioning
remain unchanged.

## Source drift and actual clinical authorization — 2026-12-17

This continuation preserves the prior integrated recovery **8/8 PASS**, browser
**124 PASS**, clinical workflow, schedule toggle, rollback, MFA login and
immutable evidence. It adds only newly executed focused evidence; browser-only
runs below do not claim integrated recovery lifecycle acceptance.

| Requirement | Status | New execution/evidence | Remaining work |
|---|---|---|---|
| Patients/appointments drift attribution | **VERIFIED — authorized pre-freeze fixture lifecycle** | Run `2026-12-17T14-26-54-166Z-18bc5b49-c95e-4341-9459-b680f412364e`, browser scope, exit 0. Row snapshots around the clinical fixture test showed no drift. Browser-boundary snapshots showed only `appointments.status/updated_at` and `patients.updated_at`: the synthetic appointment dated 2026-12-16 was `SCHEDULED` before the therapist opened `/dashboard/appointments`, then the existing `expireMissedAppointments()` read-side lifecycle transitioned it to `NO_SHOW` and synchronized its synthetic patient's timestamp. The change occurred before recovery freeze and is attributable to that authorized fixture lifecycle; no other patient/appointment row or field changed. | The baseline used for cutover/rollback remains the pre-cutover source fingerprint; prior integrated E2E 8/8 verifies source remains stable across disposable cutover/rollback. Provider/direct SQL containment remains Phase 7.3. |
| Actual Better Auth clinical form action | **VERIFIED (representative action/session boundary)** | Same browser-scoped run: **19 PASS, 0 FAIL**; actual output lists therapist route checks and clinical action checks only. A therapist with an active patient assignment opened the actual clinical form and submitted through the Next Server Action with its genuine Better Auth session. PostgreSQL readback found exactly one matching record and confirmed `therapist_id` is the session actor and `patient_id` is the assigned synthetic patient. The captured action was replayed with patient, unassigned therapist, and modified cross-patient target payloads; all replay responses stayed below HTTP 500, and the database invariant remained exactly one row, so unauthorized replays made no mutation. Success toast was visible after server confirmation. | This is a representative write action, not complete authenticated clinical CRUD, suspended/revoked-session browser acceptance, admin/Super Admin matrix, or all server actions. Actor-injection clinical workflow evidence remains separate. |
| Freeze/scheduler and worker boundary | **VERIFIED (local application coordination)** | Disposable PostgreSQL `recovery-coordination.postgres.integration.test.ts`: **5/5 PASS**, exit 0 on 2026-12-17; covers enqueue-before/after and concurrent freeze, duplicate enqueue, worker claim, stale lease/generation and transaction rollback. Prior integrated recovery **8/8 PASS** verified pre-cutover source baseline and stable source after rollback. | These tests prove cooperating application writers only. Direct/external SQL and provider scheduler containment remain **PROVIDER_REQUIRED** Phase 7.3. |
| Focused document, recovery UI, notification and email regressions | **VERIFIED (unit/component scope)** | Nine targeted Vitest files: **75 PASS, 0 FAIL**, exit 0 on 2026-12-17; document download authorization, document-reference integrity/restore, local R2 behavior, recovery action idempotency/stepper rendering, recipient allowlist, template escaping and notification mapping were exercised. No email was sent. | These tests do not prove full upload traversal/MIME boundary, remote storage timeout, actual email delivery, retry/idempotency at provider, or browser emergency step-up lifecycle. |
| Browser harness source attribution | **FIXED_AND_VERIFIED** | Source snapshots now take separate live disposable connections at the clinical fixture and browser boundaries; browser-only mode is narrow and reports accurate role scope. One earlier failed attempt exposed a closed pool; the pool lifecycle was corrected. Browser action locator now targets the visible form field because the shared dialog wrapper has no bounding box; no product UI code changed. | Do not describe browser-only result as full integrated E2E. The raw failed runs remain separate immutable evidence and are not overwritten. |

### Remaining local acceptance status

- **Still OPEN, Phase 6:** actual emergency panel interaction through step-up,
  safety backup, countdown, validation, closure, freeze release and persisted
  stepper; browser synchronization for recovery mutations; MFA enrollment QR /
  manual key / recovery-code presentation and reuse rejection; remaining
  interaction/accessibility and complete synthetic email-template rendering.
  No backend success was simulated and no credential was placed in evidence.
- **Still OPEN, Phase 7.1:** full connected clinical browser/HTTP positive and
  negative matrix across all five roles, including patient intake/consent,
  clinical CRUD and document HTTP access for the newly created record. The
  existing connected workflow integration and the new authenticated browser
  Server Action prove their stated scopes only.
- **Still OPEN, Phase 7.2:** suspended/revoked session and role-change matrix,
  upload traversal/MIME acceptance, storage timeout behavior, notification
  retry/idempotency/quarantine suppression and remaining direct API/server
  action IDOR coverage. Prior dependency audit has zero production advisories,
  but is not a complete security acceptance.
- **Phase 7.3 PROVIDER_REQUIRED:** exact provider target identities and emptiness,
  actual R2 credentials/SigV4/private access, external/direct SQL writer and
  provider scheduler containment, fresh provider recovery point, application-
  ready provider restore, stale emergency exception, cutover/rollback, actual
  Turnstile and actual Brevo delivery. No provider resource or operation was
  used in this continuation.
- Preserve Git reconciliation, migration `0040` deployment prerequisite, Neon
  ownership migration, infrastructure consolidation, planned four production
  buckets, and evidence-first Sandbox decommissioning.

**Updated decisions:** Phase 6 remains **OPEN / NO-GO**; Phase 7.1 remains
**PARTIAL / NO-GO**; Phase 7.2 remains **PARTIAL / NO-GO**; Phase 7.3 is
**HANDOFF PREPARED / NOT ACCEPTED**; production remains **NO-GO**. No prior PASS
evidence was rerun or relabeled. The new browser evidence is
`artifacts/phase-3-6-evidence/phase-browser-2026-12-17T14-26-54-166Z-18bc5b49-c95e-4341-9459-b680f412364e.json`.

## Outstanding MFA, recovery UI and security acceptance — 2026-12-17

This update adds one focused actual-browser MFA enrollment attempt on the
disposable runtime. Previously accepted clinical browser 19/19, scheduler/freeze
5/5, focused regression 75/75, connected clinical workflow, recovery 8/8, and
browser 124 PASS remain preserved and were not rerun.

| Requirement | Current status | New evidence | Remaining limitation |
|---|---|---|---|
| MFA password confirmation, enrollment and authenticator setup | **FIXED_AND_VERIFIED (browser scope)** | Disposable Better Auth therapist with a plus-address email: valid password required (wrong password rejected); enrollment request returned QR and manual key; manual-key copy worked; issuer and `Hafta Fisioterapi:<account-email>` label verified; valid OTP enabled MFA; recovery codes were presented and copied; profile reflected enabled status. No secret/code was written to evidence. Run `2026-12-17T16-28-44-542Z-f9fd92ca-74c0-4a27-81e3-2b0751d37b55`. | Recovery-code login did not reach the Better Auth sign-in endpoint in the browser. The run observed no sign-in or backup-code request after waiting for React handler hydration and the Turnstile “verified” status; the actual diagnostic did not preserve enough form-state detail to attribute app versus harness conclusively. Recovery-code login, reuse rejection, and post-login session authorization remain **OPEN**. The run exited 1 and is not a full E2E pass. |
| MFA fixture and issuer assertions | **FIXED_AND_VERIFIED** | Earlier false negatives were traced to the test expecting the wrong issuer-prefixed TOTP label and to the therapist fixture not having completed official Better Auth email verification before sign-in. The harness now verifies that synthetic account through the official local verification endpoint; no email was sent. | The remaining no-request login boundary is separate and unresolved. |
| Recovery code login and one-time-use | **OPEN** | Browser successfully displayed/copied recovery codes; browser attempted sign-out then recovery sign-in. Latest scope reached the challenge stage but timed out with observed sign-in status 0 and backup-code status 0. | Need actual request/response through Better Auth, successful session issuance, then a second login proving the same code is rejected. Do not count enrollment-code verification or HTTP-only evidence as recovery-code login. |
| Emergency recovery panel browser lifecycle | **BLOCKED / PROVIDER_REQUIRED for this official UI contract** | Existing disposable local recovery lifecycle/API evidence remains 8/8. The official emergency/test-restore UI activation contract requires an exact isolated direct-Neon target and separately scoped Cloudflare R2 target/credentials; the local PG/S3 adapters cannot satisfy the hard target guards. | No provider was provisioned or guard weakened. Actual panel step-up, safety backup, countdown, restore, validation, closure and freeze-release browser workflow remains unverified; resolve under the authorized provider acceptance gate. |
| Automatic NO_SHOW transition during freeze/quarantine | **FIXED_AND_VERIFIED (application coordination scope)** | Shared `recoveryCoordinationLock` now serializes the expiry sweep with freeze activation; the guarded transition also checks persistent freeze and quarantine state, and patient summary timestamps update only with successful appointment transitions. Focused scheduling/freeze tests passed 10/10; combined scheduling and R2 timeout suite passed 13/13 (overlapping tests, not additive). | Tests assert the application coordination/SQL contract; this does not prove external/direct SQL writer containment or provider scheduler containment. |
| Storage request timeout | **VERIFIED (mocked local contract)** | Focused test confirms bounded 30-minute GET abort signal is propagated through AWS4Fetch and abort is observed. Included in the 13 passing tests. | No real R2 timeout behavior was tested; provider-specific timeout acceptance remains Phase 7.3. |
| Existing email/notification and document regressions | **VERIFIED (focused unit/mock scope)** | Prior relevant focused suites recorded 70 PASS across document route/MIME, restore fidelity, DB subprocess timeout, storage, email template/routing and notification policy. No actual email was sent. | Retry/backoff and duplicate suppression across provider boundaries, quarantine notification suppression, and actual Brevo delivery remain open/provider-required as applicable. |
| Prior accepted evidence | **PRESERVED** | Clinical browser 19/19; scheduler/freeze concurrency 5/5; focused regression 75/75; clinical workflow; integrated recovery 8/8; browser 124 PASS remain earlier source-scoped evidence. | The latest MFA-only run was **10 PASS / 1 FAIL, exit 1**; it skipped the integrated lifecycle and clinical scopes. Do not relabel it as full E2E. Immutable run: `artifacts/phase-3-6-evidence/phase-browser-2026-12-17T16-28-44-542Z-f9fd92ca-74c0-4a27-81e3-2b0751d37b55.json`. |

Remaining local authorization/security acceptance is still specific: suspended,
revoked/expired session and changed-role invalidation; broader IDOR and direct
API/server-action role matrix with unchanged database assertions; upload
traversal/MIME negative cases; notification retry/idempotency/duplicate and
quarantine-suppression integration. The prior connected clinical workflow,
actual representative authenticated Server Action, and document 401/403 tests
remain valid only for their tested routes and roles.

**Decisions:** Phase 6 **OPEN / NO-GO** (recovery-code login/reuse and official
emergency-panel browser lifecycle remain incomplete); Phase 7.1 **PARTIAL / NO-GO**
(previous connected workflow and clinical browser evidence retained, full role
negative matrix still open); Phase 7.2 **PARTIAL / NO-GO** (listed security
matrix gaps remain); Phase 7.3 **NOT READY / PROVIDER_REQUIRED** (no isolated
provider target, credential authentication, SigV4/private access, external
writer/scheduler containment or provider restore/cutover was performed);
production **NO-GO**. Preserve Git reconciliation, migration `0040`, Neon
ownership migration, infrastructure consolidation, four planned production
buckets, and evidence-first Sandbox decommissioning.

## Final local acceptance and provider handoff — 2026-12-18

| Requirement | Decision and exact evidence | Remaining limitation |
|---|---|---|
| Recovery-code browser sign-in | **FIXED_AND_VERIFIED (actual browser + official Better Auth request concurrency).** Latest focused run `2026-12-17T21-51-16-488Z-7bc98cec-5ae2-424f-a445-74637bf2b4f4`: **15/15 PASS, exit 0**. It verifies password confirmation, QR/manual key, plus-address authenticator identity, enrollment OTP, recovery-code display/copy, invalid code rejection/clear, valid code login and session, reuse rejection, and concurrent code consumption yielding exactly one authorized session. | Root cause was the browser harness filling email before React hydration; hydration replaced the entered value, so frontend required-email validation stopped the request. The harness now waits for the submit handler before filling and checks only boolean input readiness. Concurrent consumption uses two independent official Better Auth HTTP contexts against disposable PostgreSQL, not two browser tabs. No credential/code/session was recorded. |
| NO_SHOW/freeze/quarantine transaction coordination | **VERIFIED (disposable PostgreSQL transaction contract).** `HAFTA_RUN_DISPOSABLE_PG=1 pnpm exec vitest run tests/backup/recovery-coordination.postgres.integration.test.ts`: **10/10 PASS**. The suite includes NO_SHOW before freeze, during freeze, a concurrent freeze transaction acquiring the shared advisory lock first, active quarantine, patient next-appointment consistency, and rollback after an injected transaction error, in addition to the existing five scheduler/fencing cases. Both freeze and sweep acquire `pg_advisory_xact_lock(119049324, 4)` before their state read/write; the concurrency case completed without deadlock and observed the freeze first. | This reproduces the shared lock/gate SQL contract against actual PostgreSQL; the case uses representative transaction SQL, not a call through the application’s Drizzle service. Direct SQL writers and provider schedulers do not honor this lock and remain provider containment requirements. |
| Local authorization/API matrix | **VERIFIED for the listed tests and routes only.** `pnpm exec vitest run tests/authorization/clinical-scope.test.ts tests/api/document-download-route.test.ts tests/api/recovery-quarantine-control.test.ts tests/backup/actions-authorization.test.ts tests/backup/history-queue-query.test.ts tests/security/mfa-policy.test.ts tests/security/email-verification-policy.test.ts tests/email/send-email.test.ts tests/email/template.test.ts tests/authorization/intake-review-notification.test.ts`: **104/104 PASS, 10 files**. Earlier actual document HTTP evidence remains unauthenticated 401/cross-patient 403; earlier actual clinical Server Action evidence remains one assigned therapist write plus patient/unassigned/cross-patient replay with unchanged row count. Emergency PostgreSQL transitions previously passed 16/16 within their recorded scope, including expired session, changed role, replay and concurrent grant consumption. | No new request-context matrix was run here for suspended actor, explicitly deleted/revoked session, every role/route, every server action, or every unauthorized DB write. `clinical-scope` and action tests include mocked actor-level scenarios; they are not a full authenticated matrix. Keep these exact cases OPEN. |
| Upload/MIME and storage | **PARTIAL.** The 104-test set covers the document download route and authorization; prior 75 focused tests cover document reference/restore fidelity. The new focused PostgreSQL suite does not cover uploads. `tests/storage/r2.test.ts` and freeze tests together: **13/13 PASS** before this batch; GET abort propagation is mocked. | Negative upload type/size/traversal and actual provider request timeout remain unproven. R2 timeout/auth/SigV4 is provider-required. |
| Notification timeout, dedupe and quarantine suppression | **FIXED_AND_VERIFIED at mocked/unit contract scope.** Added `tests/backup/notifications.test.ts`: quarantine returns without DB dispatch; notification batch includes shared advisory lock, recent-event `NOT EXISTS` dedupe, and active Super Admin recipients. Added `tests/email/send-email.test.ts` abort test: configured 10-second timeout, one request only, false on ambiguous abort (no blind retry). `pnpm exec vitest run tests/backup/notifications.test.ts tests/email/send-email.test.ts tests/email/template.test.ts`: **10/10 PASS**. No actual email sent. | No live provider retry/delivery or actual concurrent PostgreSQL notification dispatch test. Email provider 2xx remains “accepted,” not “delivered.” Brevo delivery remains Phase 7.3. |
| Emergency recovery UI without provider | **PARTIALLY VERIFIED.** Existing emergency component rendering tests and quarantine tests: `pnpm exec vitest run tests/backup/emergency-recovery-ui.test.tsx tests/backup/recovery-quarantine-operator.render.test.tsx tests/security/maintenance.test.ts tests/backup/recovery-quarantine.test.ts`: **29/29 PASS**. | Actual step-up, safety backup, validation, closure and release panel interaction depends on a valid isolated database/storage target and remains **PROVIDER_REQUIRED**, not locally passed. Mutation synchronization against provider remains open. |
| Disk and build capacity | **BLOCKED — no files deleted.** Read-only `df -h`: 4.8 GiB free on the shared filesystem. Workspace 6.3 GiB; active `.next` 3.7 GiB (`.next/dev` 2.3 GiB, `.next/cache` 1.4 GiB); main `node_modules` 2.1 GiB; preserved QA/recovery artifacts 2.8 MiB; `.git` 286 MiB; pnpm cache 313 MiB; `/private/tmp` 1.2 GiB. No `/private/tmp/hafta-recovery-e2e-*` harness directory remained after cleanup. | A 1.1 GiB `/private/tmp/hafta-phase7-build.X6hQY1/project` copy from 2026-12-17 and a 100 MiB `/private/tmp/hafta-phase7-typecheck.Qsj8TV` directory are outside this harness cleanup scope; their historical use/evidence value is not confirmed. The active `.next`, `node_modules`, pnpm cache, and unrelated temp files were not removed. A 15–20 GiB isolated-build headroom target is not met; a clean build was not attempted to avoid ENOSPC and any chance of disturbing active runtime state. |
| Credential/resource expiry for provider testing | **NOT_VERIFIABLE from available evidence.** Read-only search of the existing backlog, QA evidence and recovery runbook found no exact provider credential/resource expiry timestamp around 2026-12-21. | Verify target identity, credential scope and expiry using the authorized provider console immediately before Phase 7.3; assume no credential remains valid based solely on old notes. No credential was accessed or exposed here. |
| Non-blocking UI/email | **PARTIAL.** Existing tour/browser and approved UI evidence remain unchanged. Email template/dispatch tests above pass with synthetic data. | Full event-template rendering inventory, screen-reader/contrast/touch-target coverage, every modal focus path, and remaining role consumers are not newly assessed. No actual email sent. |

**Updated decisions:** Phase 6 local acceptance **PARTIAL / NO-GO** (recovery-code
browser lifecycle is now verified, but full event-template and accessibility
consumer coverage remains open; emergency panel lifecycle is provider-dependent); Phase 7.1 local
functional acceptance **PARTIAL / NO-GO** (previous connected workflow evidence
preserved, full role-specific functional/negative matrix remains incomplete);
Phase 7.2 local security acceptance **PARTIAL / NO-GO** (the 104 focused tests
pass, but the exact suspended/revoked-session, full IDOR/API/action, upload
negative and provider timeout cases above remain open); Phase 7.3 **HANDOFF
PREPARATION COMPLETE; execution readiness **CONDITIONAL / NO-GO** until remaining
local P1 authorization/upload checks and a current isolated build are completed,
and provider identity/expiry are revalidated. Production remains **NO-GO**. Existing Git reconciliation,
migration `0040`, Neon ownership migration, infrastructure consolidation, four
planned production buckets, and evidence-first Sandbox decommissioning remain
unchanged.

### Phase 7.3 minimum operational handoff checklist

- [ ] Inventory existing approved Neon/R2 resources and decide which can be
  retained; record exact target identity and independently prove target DB and
  bucket emptiness before restore.
- [ ] Verify credential scope, least privilege, and exact expiry immediately
  before use. Prior notes mentioned test resources/credentials expiring around
  2026-12-21, but this date was not corroborated in current evidence; do not
  assume they remain active. No resource or credential was accessed here.
- [ ] Prove candidate bucket is private and validate actual R2 authentication
  and SigV4; verify source/backup bucket denial with candidate-scoped credentials.
- [ ] Contain direct/external SQL writers and provider schedulers independently
  of application advisory locks; preserve evidence of the containment boundary.
- [ ] Produce a fresh signed recovery point and verify its RPO age/provenance.
  Execute actual application-ready restore, quarantine validation/release, and
  emergency browser step-up/safety-backup/validation/closure/freeze-release.
- [ ] Verify recovery mutation synchronization against provider-backed state;
  then execute separately authorized controlled cutover, stale emergency
  exception exercise, and rollback with source-state evidence.
- [ ] Verify actual Turnstile and Brevo delivery separately. Provider accepted
  email requests must not be reported as delivered-to-recipient.
- [ ] Preserve Git reconciliation, migration `0040` deployment prerequisite,
  Neon ownership migration, infrastructure consolidation, four-bucket plan,
  and evidence-first Sandbox decommissioning as release prerequisites.

## Focused local blocker closure — 2026-12-18

| Requirement | Status | Evidence and result | Remaining limitation / phase / release block |
|---|---|---|---|
| Upload MIME, extension, and content agreement | **FIXED_AND_VERIFIED (validator + disposable integration)** | `lib/documents.ts` checks allowlisted MIME, filename suffix, and minimal format structure (PDF header/EOF, JPEG markers, PNG signature/IEND, WebP RIFF/WEBP size); `server/actions/documents.ts` does so after authorization and before storage. Unit contract **13/13 PASS**; the connected PostgreSQL/S3 workflow integration also passed on final run `2026-12-18T00-16-38-970Z-9db7f699-11f9-4d67-8ffe-389c8bd68516`. | Format identification is not complete parsing or malware scanning. Actual R2 authentication and timeout remain Phase 7.3 PROVIDER_REQUIRED. |
| Negative upload cases and no orphan effects | **VERIFIED (disposable PostgreSQL + S3-compatible storage)** | `tests/clinical/connected-workflow.postgres.integration.test.ts` ran inside the final integrated command: rejected disallowed MIME, extension/content mismatch, malformed/truncated content, oversized file, unauthorized STAFF, cross-patient therapist, and client traversal key were tested. Rejected requests left patient-document rows and object listing unchanged; valid upload/readback worked and produced a server-scoped key. | Local S3rver does not implement SigV4 and is not proof of R2 auth, timeout, or malware scanning. Exact evidence is the `connected-clinical-workflow-disposable-postgresql` PASS in the integrated JSON named above. |
| Actual authenticated session-state API matrix | **VERIFIED (actual Better Auth sessions + disposable PostgreSQL)** | Integrated stage `stage-05-authenticated-session-state-authorization` PASS: a previously valid session was rejected after account suspension with 401 and revoked; role change to STAFF was rejected with 403; expired and explicitly deleted sessions returned 401. Each request used real Better Auth cookies; synthetic DB changes were restored in the disposable candidate. | These targeted assertions cover the document API and these session/role transitions; they do not claim exhaustive per-route authorization. Broader previously accepted 104/104 API/auth suite and clinical action evidence remain separate. |
| Integrated recovery and browser acceptance on current source | **PASS (integrated command exit 0)** | `pnpm test:recovery-e2e` final run `2026-12-18T00-16-38-970Z-9db7f699-11f9-4d67-8ffe-389c8bd68516`: **exit 0**. Disposable PostgreSQL migration, full-system backup/restore, reconciliation, runtime identity/quarantine, actual session-state matrix, application readiness, official local quarantine release, controlled cutover/rollback, and failure injection all passed. The browser sub-run reported **150 PASS, 0 FAIL** across five synthetic roles, MFA/recovery codes, clinical action, backup schedule failure rollback, history, modal, and tour. | Local storage SigV4 authentication and external/direct SQL/provider scheduler containment are explicitly PROVIDER_REQUIRED; this local run does not establish provider acceptance. |
| Email template/event rendering | **VERIFIED for existing template consumers (synthetic render only)** | Source inventory: password reset and verification in `lib/auth/index.ts`; recovery incident and manual authorization notification in `lib/backup/emergency.ts`. These all use shared `renderHaftaEmail`; no appointment/revocation/closure/release email consumer exists in current source. Existing template tests cover branding, safe action URLs, escaping and plain text; updated synthetic event-family test covers all four available event types. Included in focused **13/13 PASS** above. No message was sent. | Email provider delivery, retry behavior and recipient delivery remain Phase 7.3 PROVIDER_REQUIRED; provider acceptance is not delivery. |
| Critical accessibility | **VERIFIED for executed automated/browser scope; screen reader NOT_ASSESSED** | Final browser run ran axe WCAG 2.0/2.1/2.2 A/AA checks on MFA profile/enrollment, clinical record form, and active backup detail dialog: zero violations. Browser checks also passed backup dialog focus containment/restoration, keyboard Escape for select/top navigation, keyboard-focused recovery tooltip, and responsive 375/768/1440 layouts. The earlier contrast result was a false-positive scope from scanning the dimmed background tab; rerun scoped axe to the active dialog and passed. | No physical/OS screen-reader session was available, so actual screen-reader output remains unverified. No task-blocking accessibility defect was observed in checked surfaces; exhaustive all-consumer/touch-target auditing is not claimed. |
| Storage headroom | **VERIFIED inventory; no unknown artifacts deleted** | Previous read-only inventory found one volume and documented cleanup only of a confirmed regenerable, unreferenced isolated `.next`; active `.next`, `node_modules`, QA/evidence, rollback snapshots and other temporary directories were preserved. After this final integrated run, `df -h` reports **4.1 GiB free**. The harness removed its own disposable DB/runtime/object artifacts at exit. | No other artifact was removed this batch. Remaining private temp/test directories were not deleted absent proven ownership/safety. Headroom supports the completed tests but is below the recommended 15–20 GiB. |
| Clean production webpack build, latest source | **PASS** | Built a copy of current source in a private isolated `/private/tmp` workspace, without copying `.env` or credential files and with clean environment variables, using `pnpm exec next build --webpack`. Build completed successfully: TypeScript, 24 static pages, route generation and trace collection all completed; exit **0**. Copy and generated `.next` were removed afterward. | Host DNS initially returned `ENOTFOUND fonts.googleapis.com`. With the formally permitted network-enabled rerun, Inter/Poppins/Satisfy fetched and build passed. Nonfatal `module.createRequire failed parsing argument` warnings remain in `db/index.ts` import traces; build continued and typechecking passed. Warning remains technical debt, not an observed production runtime failure. |
| Typecheck, ESLint, diff hygiene, focused regressions | **PASS for executed scope** | `pnpm exec tsc --noEmit --incremental false`, ESLint on changed harness, `git diff --check`: exit **0** before final integrated run. Focused validator/email/storage tests: **13/13 PASS**. Final integrated command exit 0; its stage-08 PostgreSQL interruption regression passed. | Earlier failed runs remain immutable historical evidence and are not counted as passes. Latest integrated evidence is the run ID above. |
| Provider testing resource/credential expiry near 2026-12-21 | **UNKNOWN (candidate auth verified; expiry/control-plane scope not verified)** | Neon `hafta-restore-test` and R2 `haftafisio-restore-test` accepted read-only connections at check time. PostgreSQL role `validuntil` was null/unlimited, which does not prove provider-token expiry. Control-plane ownership, token scope/expiry, and all other named-resource status remain unknown. | Owner must verify resource/key ID, scope, expiry/revocation and target status in Neon/Cloudflare control plane before provider execution. Treat historical ~2026-12-21 estimate as unverified; target DB and bucket are non-empty and must not be cleared. |

**Decision update (after final run):** Phase 6 local acceptance **GO for the tested local UI/accessibility scope**: authenticated browser **150/150 PASS**, selected axe/browser checks passed; actual screen-reader testing remains unperformed. Phase 7.1 local acceptance **GO for the requested local integration scope**: connected clinical flow, upload rejection/no-orphan behavior, session-state API cases, and recovery lifecycle passed. Phase 7.2 local acceptance **GO for the targeted matrix executed here**; this is not a claim that every route or provider control received exhaustive security testing. Phase 7.3 **READY TO BEGIN PROVIDER PREFLIGHT, NOT ACCEPTED**: first verify exact existing resources, target identity/emptiness, and credential scope/expiry (prior evidence suggested around 2026-12-21 but current validity is unverified). R2 SigV4/private access, actual storage timeout, external writer/scheduler containment, fresh provider recovery point, application-ready provider restore, provider emergency browser flow, stale emergency exception, cutover/rollback, Turnstile, and Brevo remain provider gates. Production readiness **NO-GO**. Preserve Git reconciliation, migration `0040`, Neon ownership migration, four production buckets, infrastructure consolidation, and evidence-first Sandbox decommissioning. No operational environment, database, storage, credentials, provider resource, or Git history was changed.

## Phase 7.3 provider disaster-recovery preflight — 2026-12-18

**This section supersedes the preliminary Phase 7.3 readiness statement immediately above.**

### Read-only checks and evidence

The accepted integrated local run is `2026-12-18T00-16-38-970Z-9db7f699-11f9-4d67-8ffe-389c8bd68516`; its existing evidence JSON confirms **exitCode 0 / PASS**. No local tests were rerun for this preflight.

The repository `.env` was parsed in memory for target metadata only. Secret values were not emitted. The configured `BACKUP_TEST_DATABASE_TARGET` matches the Neon test endpoint and `BACKUP_TEST_R2_TARGET` matches the configured R2 account/bucket identity. Read-only checks were restricted to these candidate resources:

- Neon endpoint authentication succeeded at check time. `current_database()` matched `hafta-restore-test`, the transaction reported `read_only=on`, and the database has **32 non-system relations**. No table rows or clinical record contents were queried. Catalog privilege metadata shows the configured role is not a superuser, but has `CREATEDB`, `CREATEROLE`, database/schema create privileges, and INSERT/UPDATE/DELETE on 31 tables. That scope is too broad for least-privilege acceptance; do not use this credential for provider acceptance until a target-scoped credential is verified. PostgreSQL role `rolvaliduntil` was null/unlimited; this does **not** establish expiry of a Neon API credential or provider token.
- SigV4 LIST authentication succeeded at check time for `haftafisio-restore-test`. It contains **2 objects**. Keys were suppressed and not recorded. Both targets are non-empty and ineligible as application-ready restore destinations. No cleanup or overwrite was attempted.
- Anonymous S3 bucket HEAD returned HTTP 400. That is inconclusive for public/private configuration; authoritative Cloudflare control-plane verification is still required.
- The configured candidate DB endpoint differs from the configured operational DB endpoint. The operational DB and configured serving/backup buckets were not contacted.
- No Neon/Cloudflare control-plane connector or `neonctl`/`wrangler` CLI is available. Organization/account ownership, canonical project/branch IDs, resource status/expiry, provider token scope/expiry, and bucket public-access settings remain **UNKNOWN**. Historical notes suggesting expiry around 2026-12-21 are estimates only.

Sanitized mode-0600 evidence is preserved in `artifacts/phase-3-6-evidence/provider-preflight-readonly-2026-12-18.json`. Existing integrated JSON, QA evidence, PDF and screenshots remain untouched.

Historical provider evidence in the recovery runbook records restore drill `RST-T-20261213-7A66D3` with 31 tables. Read-only evidence `BKP-20261213-BAGTGR` verified manifest/archive checksums and a snapshot for 30 public tables, but equivalence with the restored result was not established. Neither record establishes current target emptiness, credential expiry, or current provider acceptance; preserve both as historical evidence.

### Neon inventory

| Resource | Current evidence | Target eligibility | Owner/status/expiry |
|---|---|---|---|
| `hafta-restore-test` | Configured endpoint `ep-cool-fire-biiyxjdj.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-restore-test`; read-only authentication passed. Configured role is not superuser but has `CREATEDB`, `CREATEROLE`, and write/create privileges on the target. | **Not eligible:** 32 non-system relations. Preserve as historical/test resource; role scope is also too broad for acceptance. | Project/branch IDs, organization, control-plane status and provider credential expiry UNKNOWN. |
| `hafta-emergency-drill` | Not present in local target configuration; no control-plane listing. | Emptiness and eligibility UNKNOWN. | UNKNOWN. |
| `hafta-offline-recovery` | Not present in local target configuration; no control-plane listing. | Emptiness and eligibility UNKNOWN. | UNKNOWN. |
| `hafta-cutover-test` | Not present in local target configuration; no control-plane listing. | Emptiness and eligibility UNKNOWN. | UNKNOWN. |
| `hafta-db-documents` | Reserved by repository documentation for the Hafta organization. No provider query made. | Do not use as a recovery target. | Current control-plane existence/status UNKNOWN. |

### R2 inventory

| Bucket | Current evidence | Target eligibility | Owner/access/expiry |
|---|---|---|---|
| `haftafisio-restore-test` | Configured account/bucket match; SigV4 LIST passed. | **Not eligible:** 2 objects. Preserve both. | Account ownership, credential scope/expiry and public/private setting UNKNOWN. |
| `haftafisio-emergency-source` | Not present in local candidate configuration; no control-plane listing. | Object inventory/eligibility UNKNOWN. | UNKNOWN. |
| `haftafisio-emergency-backups` | Not present in local candidate configuration; no control-plane listing. | Object inventory/eligibility UNKNOWN. | UNKNOWN. |
| `haftafisio-emergency-candidate` | Not present in local candidate configuration; no control-plane listing. | Object inventory/eligibility UNKNOWN. | UNKNOWN. |
| `haftafisio-emergency-drill` | Not present in local candidate configuration; no control-plane listing. | Object inventory/eligibility UNKNOWN. | UNKNOWN. |
| `haftafisio-offline-recovery` | Not present in local candidate configuration; no control-plane listing. | Object inventory/eligibility UNKNOWN. | UNKNOWN. |
| `haftafisio-cutover-test` | Not present in local candidate configuration; no control-plane listing. | Object inventory/eligibility UNKNOWN. | UNKNOWN. |

The local config names `haftafisio-documents` and `haftafisio-db-backups`; neither was contacted or considered a candidate. Preserve the four-bucket plan: `haftafisio-documents`, `haftafisio-db-backups`, `haftafisio-restore-test`, `haftafisio-disaster-recovery`. Do not create the DR bucket before reviewing its need/configuration contract. Neon ownership migration remains Phase 8.

### Reuse and minimum resource requirement

The only configured restore-test pair is non-empty, so it cannot be selected for a new application-ready restore. The other named candidate/drill resources have no verified inventory. The minimum number of new resources is therefore **not yet determinable**. If the control-plane inventory finds no reusable empty pair, the minimum isolated target is one Neon branch/database and one private R2 bucket. If one side has a valid empty resource, provision only the missing side after separate approval. No resource is to be created during preflight.

The application allowlist matches the currently configured `hafta-restore-test` pair, but allowlist equality does not prove emptiness, ownership, credential isolation, or provider security settings. Revalidate allowlists against whichever exact pair is selected.

### Required project-owner actions

1. Provide an authorized read-only Neon and Cloudflare control-plane session, or return sanitized exports for all four Neon test projects, reserved `hafta-db-documents`, and all six named R2 buckets. Include organization/account, project/branch/resource IDs, status, expiry and object/table counts; omit secrets and object keys.
2. Return each credential/key ID, exact resource scope and permissions, creation/expiry/revocation state, and rotation owner. Do not send connection strings, passwords, tokens, or secret keys. Replace or re-scope the current test DB credential for an isolated target role without project-wide `CREATEDB`/`CREATEROLE` unless provider docs prove they are strictly required for the approved restore; document only the target DB/schema permissions required. Check the historical ~2026-12-21 estimate immediately; do not assume credentials are valid.
3. Identify a database/bucket pair whose user schema and object inventory are empty, isolated from operational resources, and has isolated credentials. Confirm whether the existing 32-relation database and 2 objects are retained evidence/test assets; preserve them absent an approved disposition.
4. Confirm a synthetic-only source and an authorized test recipient. Separately authorize provider backup/restore, credential use, external writer/scheduler containment, and any test email. Actual cutover needs its own explicit incident/cutover decision and runbook approval contract; single-admin emergency activation remains disabled without owner approval.

### Integrated provider acceptance plan

| Order | Acceptance | Preconditions and authority |
|---|---|---|
| A — Provider security | Verify exact targets/allowlist, private bucket control-plane setting, valid SigV4 and invalid-credential rejection, least-privilege scope, and bounded storage timeout. | Read-only control-plane identity check; target-scoped credentials. Use only isolated test resources, never operational buckets. |
| B — Fresh backup | Create a fresh encrypted Full System backup from a confirmed synthetic source; independently read back manifest/archive, signature/checksum and authentic recovery point; verify planned RPO is within six hours. | Authorized isolated source and backup bucket; key custody and retention verified. No production patient data. |
| C — Application-ready restore | Recheck exact target emptiness immediately before restore; restore DB and canonical document keys; verify schema/provenance, snapshot fingerprint, object count/bytes, SHA-256/MIME and actual authenticated synthetic document reads; run official reconciliation. | Exact isolated target pair, matching allowlist, disposable runtime; no operational DB or bucket. |
| D — Emergency browser lifecycle | Actual fresh step-up, safety backup, countdown, target choice, restore progress, validation, closure, quarantine release, audit actor/time, UI synchronization and failure handling. | Authorized operator session, fresh password/TOTP, synthetic incident, independent approval or owner-approved emergency contract; exact target identity binding. |
| E — Writer containment | Fence direct SQL writers, provider schedulers, old runtimes, workers and in-flight operations; verify no writes after freeze and check leases/generation fencing. | Provider operator authority and timestamped evidence. Application freeze/advisory locks alone do not contain direct SQL/provider writers. |
| F — Cutover/rollback | In isolated runtime, test planned cutover with fresh RPO, separately validate audited stale-point emergency exception bound to the backup, restore, operation, target, generation and expiry, verify new session, preserve source, rollback, quarantine and post-rollback integrity. | Separate explicit owner cutover/rollback authorization, exact identities, dual approval or owner-approved emergency contract, fresh step-up, verified writer containment. No production cutover in preflight. |
| G — External services | Actual Turnstile hostname/action/single-use checks; Brevo send to named authorized test recipient and recipient-side delivery confirmation. | Authorized test domain/key and mailbox. Provider acceptance is not delivery. No external operation in this preflight. |

### Preflight decision

**Provider acceptance execution is NO-GO for restore/cutover now.** The configured restore-test DB and bucket are non-empty, and its Neon test role has broader create/write privileges than the least-privilege gate allows. Other named resources, ownership, R2 credential scope/expiry and privacy settings are not verified in a control plane. **Read-only owner-assisted inventory and target-scoped credential setup are the next actions.** Once an exact reusable empty pair and least-privilege credentials are confirmed, the plan can start without repeating local acceptance. Production remains NO-GO. No provider resources were created/deleted, no provider migration/restore/cutover/email was run, and no secret value or object key was stored.

### Complete existing provider inventory addendum — 2026-12-18

This addendum records additional read-only data-plane checks. It supplements and does not overwrite the earlier preflight JSON or historical recovery evidence. Sanitized per-run evidence is `artifacts/phase-3-6-evidence/provider-inventory-2026-12-18T0623Z.json`.

Only recovery-specific mode-0600 files were parsed in memory; values were never printed, sourced into the shell, or copied into evidence. No explicit obsolete/rotated/revoked/expired marker was present in the selected files. That is not proof of current validity: successful authentication below proves only that the credential worked at the check time. The newest matching resource/credential bundle was preferred (`emergency-sandbox.env` for source, `emergency-offline-recovery.env` for drill, `phase-3-5-offline-20261215.env` for offline, and `cutover-test-offline-recovery.env` for cutover). Older split files were retained and not used where a newer combined configuration existed. The separate `emergency-offline-reader.env` was used only for LIST against the backup bucket.

All database checks used explicit connection values from those files and read-only transactions; they queried catalogs and effective privileges only, never clinical rows. R2 checks used SigV4 LIST with pagination; object keys were neither displayed nor recorded. The configured operational DB and buckets were compared locally for separation but were never contacted. There is no authorized Neon/Cloudflare control-plane session or CLI in this workspace, so project/branch ownership, current resource expiry, token expiry/scope, bucket privacy, and resource status remain UNKNOWN.

| Resource | Read-only data-plane result | Reuse eligibility |
|---|---|---|
| Neon `hafta-restore-test` | Earlier check: authenticated, 32 non-system relations. | Not empty; role also has `CREATEDB`, `CREATEROLE`, and broad target table writes. Preserve; ineligible. |
| Neon `hafta-emergency-source` | `ep-weathered-pine-bi8r0c3l.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-emergency-source`; authenticated; 31 relations / 30 public tables. Different from configured operational DB. | Synthetic source, not an empty target. Role is non-superuser but has create-role/database/schema and INSERT/UPDATE/DELETE on all 30 public tables. |
| Neon emergency candidate `hafta-emergency-target` | `ep-muddy-night-biz80jwn.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-emergency-target`; authenticated; 31 relations / 30 public tables. Different from configured operational DB. | Not empty; same broad role-privilege profile. |
| Neon `hafta-emergency-drill` | `ep-tiny-shape-bi7al8hb.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-emergency-drill`; authenticated via the newer matching offline-recovery config; 31 relations / 30 public tables. | Not empty; same broad role-privilege profile. |
| Neon `hafta-offline-recovery` | `ep-morning-sea-bio3qn3o.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-offline-recovery`; authenticated; 31 relations / 30 public tables. | Not empty; same broad role-privilege profile. |
| Neon `hafta-cutover-test` | `ep-empty-pond-bih5a5co.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-cutover-test`; authenticated; 31 relations / 30 public tables. | Not empty; same broad role-privilege profile. |
| R2 `haftafisio-restore-test` | Earlier SigV4 LIST authenticated; 2 objects. | Not empty. Preserve. |
| R2 `haftafisio-emergency-source` | SigV4 LIST authenticated; 5 objects; bucket differs from configured operational bucket. | Not an empty target. |
| R2 `haftafisio-emergency-backups` | Both current sandbox backup credential and separately named offline-reader credential authenticated for LIST; 38 objects; bucket differs from configured operational bucket. | Preserve all objects as recovery evidence; not an empty target. Reader-only scope is not proven by LIST. |
| R2 `haftafisio-emergency-candidate` | No matching credential/resource identity in the selected recovery configs; no request made. | UNKNOWN; needs authorized control-plane inventory or exact target-scoped read-only config. |
| R2 `haftafisio-emergency-drill` | SigV4 LIST authenticated via the newer matching offline-recovery config; 5 objects. | Not empty; preserve. |
| R2 `haftafisio-offline-recovery` | SigV4 LIST authenticated; 5 objects. | Not empty; preserve. |
| R2 `haftafisio-cutover-test` | SigV4 LIST authenticated; 5 objects. | Not empty; preserve. |
| Neon `hafta-db-documents` | No query made. | Reserved for Phase 8; never use as a recovery target. |

For each authenticated Neon role, `rolvaliduntil` was null (no PostgreSQL role-level expiry). Provider/API credential expiry cannot be inferred from that field. All inspected DB roles had `superuser=false` but `CREATEDB=true`, `CREATEROLE=true`, database and public-schema CREATE, and INSERT/UPDATE/DELETE on all 30 public tables. This exceeds the least-privilege acceptance requirement. R2 credentials authenticated for LIST only; write/delete scope and expiry were not tested. Anonymous bucket privacy and control-plane ownership were not established.

Historical evidence `RST-T-20261213-7A66D3` reports a 31-table restore; `BKP-20261213-BAGTGR` covers a 30-public-table snapshot and manifest/archive checksums, without proven equivalence. The 38 objects in the emergency backup bucket were not inspected and remain untouched. Local per-run and historical evidence files were not modified or removed.

**Minimum target decision:** no checked database is empty, and every checked source/backup/target bucket has objects. No existing empty pair is currently proven. The candidate R2 bucket remains unknown. If owner control-plane inspection cannot identify an eligible empty candidate bucket, the minimum isolated provisioning is **one empty Neon target database/branch and one private R2 target bucket**; do not provision before that owner verification and separate authorization. Existing source and backup buckets are not eligible restore targets. Project `hafta-db-documents` remains reserved.

**Expiry:** the historical estimate around 2026-12-21 remains unverified. Current data-plane authentication succeeded at check time for the listed resources; no exact provider resource or token expiry was available. Verify expiry and rotation/revocation status in the provider consoles immediately before Phase 7.3 execution.

**Updated decision: NO-GO for actual provider restore/cutover.** Required owner prerequisites are: (1) sanitized Neon and Cloudflare control-plane export for all named projects/buckets, including ownership, IDs, status, privacy and expiry; (2) select or separately authorize the minimum empty isolated target pair; (3) target-scoped least-privilege Neon and R2 credentials with confirmed expiry and private-bucket setting; (4) preserve the existing populated candidate/source/backup resources and all evidence; (5) revalidate allowlist against the exact selected pair. Once those checks pass, execute the existing integrated Phase 7.3 plan in its established order. No provisioning, credential change, restore, cutover, email dispatch, operational access, or Git-history operation occurred in this addendum.

### Owner evidence correction and new R2 target verification — 2026-12-18

This addendum supersedes the earlier statements that the Disaster Recovery bucket had not been provisioned and that all control-plane details were unknown. Dashboard facts below are **OWNER_DASHBOARD_VERIFIED** from the project owner; they are distinct from independent data-plane checks.

**R2 target `haftafisio-disaster-recovery`:** the owner supplied dashboard status: 0 B / empty, Public Access Disabled, Standard storage; token `hafta-disaster-recovery-restore` is Object Read & Write scoped only to this bucket, issued 2026-12-18 and expiring 2027-01-17. Independent check used only `~/.config/hafta/disaster-recovery-r2.env` (regular file, owner-only mode `0600`), with no `.env` fallback. Parsing and endpoint/bucket identity validation passed; signed LIST returned **HTTP success and 0 objects**. No object content was read. Thus target identity, authentication, and emptiness are independently verified at check time; private setting, credential scope, and expiry are owner-dashboard evidence, not independently verified by LIST.

**Historical Neon owner evidence (before provisioning below):** organization Bagian Corps; project `hafta-restore-test` ID `wild-hall-89428137`; source branch `emergency-source` ID `br-mute-sky-bixcincs`, shown expiring 2027-01-17 03:11; candidate branch `emergency-candidate`, shown expiring 2027-01-17 03:17. The then-proposed target was project `hafta-cutover-test`, project ID `patient-cherry-01338223`, DB `hafta-disaster-recovery`, role `hafta_recovery_owner`. The newer owner dashboard identity and actual provisioning result are recorded in the dated addendum below.

**Isolation decision:** do not put the target database in the existing `hafta-cutover-test` branch. A focused read-only catalog query on its existing synthetic evidence database found `PUBLIC` privileges `CONNECT,TEMPORARY`; `PUBLIC` has `USAGE` but no `CREATE` on schema `public`, and no table DML grants. A same-branch login would therefore still be able to connect and create temporary objects in the evidence database. Although persistent table/schema writes are not granted, this does not meet the strict no-write boundary. Use the minimum alternative: create one dedicated branch inside existing project `hafta-cutover-test`, leaving its current branch and evidence untouched. The branch gets a distinct direct endpoint; create the target database from `template0` there. The target login must be created only on that dedicated branch, with no membership in `neon_superuser` or any other role. If the owner requires zero access even to a cloned evidence database in the dedicated branch, revoke `CONNECT,TEMPORARY` from `PUBLIC` on that cloned database in the new branch only; never run that revocation on the existing branch.

**Historical owner-run provisioning instructions (superseded by the actual provisioning addendum below):** the branch has since been created by the owner and the database/role have since been provisioned.

```sql
-- On the dedicated recovery branch only, as the project administrator.
CREATE ROLE hafta_recovery_owner
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
  NOREPLICATION NOBYPASSRLS;

-- CREATE DATABASE cannot run inside a transaction.
CREATE DATABASE "hafta-disaster-recovery"
  OWNER hafta_recovery_owner
  TEMPLATE template0;

-- Connect to "hafta-disaster-recovery" as its owner, then:
REVOKE ALL ON DATABASE "hafta-disaster-recovery" FROM PUBLIC;
GRANT CONNECT ON DATABASE "hafta-disaster-recovery" TO hafta_recovery_owner;
REVOKE TEMPORARY ON DATABASE "hafta-disaster-recovery" FROM hafta_recovery_owner;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO hafta_recovery_owner;
```

The database owner needs CREATE only in this target DB so `pg_restore --no-owner --no-privileges` can create restored objects as that login. The application migrations use `btree_gist`; PostgreSQL marks this extension trusted, so a non-superuser with CREATE on the target DB can install it, subject to Neon making the extension available. [PostgreSQL `btree_gist` documentation](https://www.postgresql.org/docs/17/btree-gist.html). Do not grant `CREATEDB`, `CREATEROLE`, `SUPERUSER`, `BYPASSRLS`, `neon_superuser`, or broad project/database memberships to `hafta_recovery_owner`.

Before use, verify as the administrator on the dedicated branch:

```sql
-- Role is unprivileged and has no role memberships.
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolinherit,
       rolreplication, rolbypassrls,
       (SELECT count(*) FROM pg_auth_members m WHERE m.member = r.oid) AS membership_count,
       EXISTS (
         SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
         WHERE m.member = r.oid AND g.rolname = 'neon_superuser'
       ) AS neon_superuser_member
FROM pg_roles r WHERE rolname = 'hafta_recovery_owner';

-- Target ownership and effective restore privileges.
SELECT d.datname, pg_get_userbyid(d.datdba) AS owner,
       has_database_privilege('hafta_recovery_owner', d.oid, 'CONNECT') AS can_connect,
       has_database_privilege('hafta_recovery_owner', d.oid, 'CREATE') AS can_create,
       has_database_privilege('hafta_recovery_owner', d.oid, 'TEMP') AS can_temp
FROM pg_database d
WHERE d.datname IN ('hafta-disaster-recovery', 'hafta-cutover-test');

-- Run while connected as hafta_recovery_owner to the target database.
SELECT current_database(), current_user,
       has_schema_privilege(current_user, 'public', 'USAGE') AS public_usage,
       has_schema_privilege(current_user, 'public', 'CREATE') AS public_create,
       current_setting('transaction_read_only');
```

Expected: role flags all false, membership count zero, `neon_superuser_member=false`; target owner is `hafta_recovery_owner`, target can connect/create, TEMP is false, and public schema USAGE/CREATE are true. On a cloned `hafta-cutover-test` database in the **dedicated branch**, target login must have no CONNECT/TEMP after the branch-local PUBLIC revocation; on the parent evidence branch, a connection attempt using this target login must fail. Set `BACKUP_TEST_DATABASE_TARGET` to the exact direct target identity in the isolated test runner only. `assertIsolatedRestoreTarget` rejects pooler endpoints, requires direct Neon TLS on port 5432, rejects the configured application endpoint, and enforces this exact allowlist. The application-ready offline restore path checks strict emptiness before publishing restored state.

**Credential timing:** owner dashboard states `hafta-emergency-source`, `hafta-emergency-backup-worker`, and `hafta-emergency-offline-reader` expire 2026-12-21; all three authenticated in the preceding preflight. As of 2026-12-18 they are currently usable, but the project acceptance window extends through 2026-12-31 and no pre-expiry completion slot is confirmed. Reissue only these three credentials, with the same narrow scopes, before any Phase 7.3 run that starts or may continue on/after 2026-12-21. Do not extend unrelated historical credentials. The new Disaster Recovery R2 token is owner-reported valid through 2027-01-17; no rotation is needed for a run completed before that expiry.

**Remaining prerequisites:** owner creates the dedicated Neon branch/database/role and supplies its direct endpoint plus branch ID/expiry; run the SQL verification above and prove the target login cannot write to the evidence branch; install the new database identity and R2 bucket identity/credential in an isolated disposable runner (not active `.env`); revalidate application allowlists and target emptiness immediately before restore. Then execute provider acceptance. The new R2 target is ready for that isolated configuration, but provider restore/cutover has not occurred. Other Phase 7.3 gates (fresh signed backup/RPO, actual restore and authenticated document access, writer/scheduler containment, emergency lifecycle, cutover/rollback, Turnstile and Brevo) remain open.

Sanitized independent R2 evidence is stored in `artifacts/phase-3-6-evidence/provider-r2-disaster-recovery-2026-12-18.json`; the previous preflight JSON and historical evidence remain unchanged. At that earlier check no resource had yet been provisioned and no database privilege had yet changed; the actual later provisioning, including the dedicated-branch ACL change, is recorded in the addendum below. No restore/cutover or email was performed.

## Phase 7.3 dedicated Neon target provisioning — 2026-12-18

**Supersedes the earlier “not provisioned” statements above for this specific target.** The project owner supplied dashboard evidence for Neon organization Bagian Corps, project `hafta-cutover-test` (`patient-cherry-01338223`), branch `disaster-recovery` (`br-morning-night-bi24fmu6`), Singapore, direct connection, expiry 2027-01-17 14:00 WIB. The direct endpoint was independently reached with verified TLS; read-only identity returned database `hafta-cutover-test` and login `neondb_owner`. The exact branch ID association remains owner-dashboard evidence because no Neon control-plane API was used.

Provisioning completed on that dedicated branch only:

- Database: **`hafta-disaster-recovery`** (quoted PostgreSQL identifier; not the historical underscore spelling), created with `template0`, owned by `hafta_recovery_owner`.
- Login: `hafta_recovery_owner`; LOGIN enabled and SUPERUSER, CREATEDB, CREATEROLE, INHERIT, REPLICATION, and BYPASSRLS disabled. The role has zero memberships, including no `neon_superuser` membership.
- Effective target privileges: CONNECT and CREATE on this database; USAGE and CREATE on `public`; TEMP denied. PUBLIC database privileges are revoked. `btree_gist` 1.8 is available and marked trusted.
- Strict empty-target check: zero relations, routines, user-defined types, user schemas, extensions, large objects, and base tables.
- Separation: the target role cannot CONNECT/TEMP on the cloned evidence database; a direct login attempt there was denied with SQLSTATE 42501. Parent evidence branch login was denied with SQLSTATE 28P01. No evidence rows or objects were read or changed. On the dedicated branch, PUBLIC CONNECT/TEMP was revoked from the cloned `hafta-cutover-test` database while the database owner retained access.
- A one-way membership row remains for provisioning principal `neondb_owner` as a member of `hafta_recovery_owner`; catalog options are `SET=false`, `INHERIT=false`, `ADMIN OPTION=true` (grantor reported as Neon-managed `cloud_admin`). A direct revoke issued by `neondb_owner` did not remove this Neon-managed grant. This is **not** a membership of the runtime target role in an administrative role, and it does not let the provisioning principal SET ROLE or inherit target privileges as currently configured. Keep the provisioning credential out of runtime and ask the owner to retire it after provisioning; if policy requires zero administrative association in either direction, owner-side Neon control-plane removal is a prerequisite before restore.
- New target login password was generated privately and set over verified TLS using Neon's required plaintext `ALTER ROLE` operation. It was never printed or written to evidence. The failed `psql \\password` attempt sent a client hash rejected by Neon; no credential was emitted. The successful target-role login was then verified.
- R2 `haftafisio-disaster-recovery`: SigV4 LIST succeeded and returned 0 objects both before and after DB provisioning. Dashboard private setting remains `OWNER_DASHBOARD_VERIFIED_DISABLED`; LIST does not independently prove bucket privacy or token scope/expiry.
- Private configs were atomically published outside the repo: `~/.config/hafta/disaster-recovery-db.env` and `~/.config/hafta/disaster-recovery-runner.env`, directory mode 0700, files mode 0600. They contain the dedicated runtime DB identity and target-scoped R2 configuration only; provisioning credential is absent. Both retain `BACKUP_TEST_RESTORE_ENABLED=false`. No active `.env` was changed.
- Sanitized per-run evidence: `artifacts/phase-3-6-evidence/provider-neon-disaster-recovery-provision-2026-12-18T1440+0700.json`.

No restore, cutover, email dispatch, operational migration, production endpoint access, or Git history operation was performed. **Target preparation is GO for the isolated provider acceptance runner, conditional on owner review/retirement of the temporary provisioning credential and confirmation of the Neon-managed membership noted above. Actual Phase 7.3 restore/cutover remains NOT ACCEPTED.** Reverify target identity and emptiness immediately before restore. The three historical Neon credentials expected to expire 2026-12-21 must be renewed or reverified before any run that may cross that date; do not extend unrelated credentials. Preserve Git reconciliation, migration 0040, Neon ownership migration, four-bucket production plan, infrastructure consolidation, and evidence-first Sandbox decommissioning.

### Provisioning credential retirement verification — 2026-12-18 15:05 WIB

- The old credential from `~/.config/hafta/disaster-recovery-provisioning.env` was tested against the exact dedicated direct endpoint and rejected by Neon with SQLSTATE **28P01**. Its owner-only (`0600`) file was then removed; the secret was not retained in this evidence.
- A read-only query to `pg_stat_activity` from the recovery target reported **0** other `neondb_owner` sessions and **0** active queries at check time. No session termination was performed. This is a point-in-time check, not proof that a newly issued administrator credential cannot open another session.
- `hafta_recovery_owner` authenticated successfully to `hafta-disaster-recovery`. `current_database()` and `current_user` matched the exact target. Node TLS socket reported encrypted and certificate-authorized (`rejectUnauthorized=true`). Neon `pg_stat_ssl` reported no compute-side TLS, consistent with endpoint proxy termination; client-to-endpoint TLS was independently verified.
- Revalidation passed: strict target emptiness; owner, no-elevated-role flags and zero role memberships; CONNECT/CREATE only on the target, no TEMP, required public schema rights; same-branch evidence login denied with 42501; parent evidence branch login denied with 28P01. Runtime/runner configs remain 0600 under a 0700 directory, use `hafta_recovery_owner`, keep restore activation false, contain no provisioning credential, and no provisioning variable was inherited by the check process.
- **Residual risk retained explicitly:** `neondb_owner` remains a member of `hafta_recovery_owner` with `ADMIN OPTION=true`, `SET=false`, `INHERIT=false`, grantor `cloud_admin`. It was not removed and is not claimed removed. ADMIN OPTION permits management of membership; keep the replacement administrator credential outside the recovery runtime. Owner must remove this membership via Neon-supported control plane if zero administrator association is required, or formally accept and record the risk before restore.
- Sanitized, immutable run evidence: `artifacts/phase-3-6-evidence/provider-neon-disaster-recovery-credential-retirement-2026-12-18T1505+0700.json`.

**Current decision:** provisioning credential retirement and target credential verification **PASS**. Target remains prepared for isolated acceptance, but actual restore/cutover remains **NO-GO** until owner resolves or formally accepts the residual ADMIN OPTION risk and confirms the expiring source/backup credentials for the execution window. No restore, cutover, active environment change, migration, or operational-data access occurred.

### Final R2 credential rotation and isolated runner staging — 2026-12-18 15:34 WIB

All three owner-provided v2 credential files are canonical owner-only regular files (`0600`) in the private `0700` directory. Each uses `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, and `R2_ENDPOINT`; parsed account/endpoint identity is `232219117ba85401d6ea14ec7bc7d5fe` at `232219117ba85401d6ea14ec7bc7d5fe.r2.cloudflarestorage.com`. The three access IDs and secrets are pairwise distinct.

Owner scope/expiry is recorded separately from data-plane evidence:

| Credential | Owner-confirmed scope | Owner-confirmed expiry | Signed LIST | Count |
|---|---|---|---|---:|
| `emergency-source-r2-v2.env` | Object Read & Write, `haftafisio-emergency-source` | UNKNOWN; not supplied | PASS | 5 |
| `emergency-backup-r2-v2.env` | Object Read & Write, `haftafisio-emergency-backups` | UNKNOWN; not supplied | PASS | 38 |
| `emergency-offline-reader-v2.env` | Object Read only, `haftafisio-emergency-backups` | UNKNOWN; not supplied | PASS | 38 |

Signed LIST proves endpoint authentication and listing only; no write/delete was attempted, so owner dashboard evidence remains the basis for permission scope. These checks used only the named synthetic recovery buckets. No production bucket was contacted.

Read-only provider revalidation also confirmed source DB `ep-weathered-pine-bi8r0c3l.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-emergency-source` over verified TLS and target DB `ep-solitary-art-biityf1h.c-5.ap-southeast-1.aws.neon.tech:5432/hafta-disaster-recovery` as `hafta_recovery_owner`. The target remains strictly empty (0 relations, routines, custom types, user schemas, extensions, large objects, base tables) with the previously verified least-privilege flags. The existing DR R2 target `haftafisio-disaster-recovery` was re-listed successfully and remains at **0 objects**. No object keys or clinical rows were queried.

Runner configuration was updated without touching active `.env`:

- `disaster-recovery-runner.env` maps source v2 to the application `R2_*` contract, backup-worker v2 to `BACKUP_R2_*`, and retains the exact DR database/R2 test target under `BACKUP_TEST_*`. `BACKUP_TEST_RESTORE_ENABLED` remains `false`.
- Because offline CLI uses `BACKUP_R2_*` for its read-only backup reader while the backup worker needs a distinct writer credential under that same prefix, the offline CLI has its own exact-contract config, `disaster-recovery-offline.env`, plus `disaster-recovery-offline-policy.json`. The official `loadOfflineEnvironment` parser accepted these configs and the `APPLICATION_READY` target policy. The offline env maps the read-only v2 token to `BACKUP_R2_*`, the existing DR target token to `OFFLINE_RECOVERY_R2_*`, and the dedicated DB to `OFFLINE_RECOVERY_DATABASE_URL`.
- The existing encryption key ID remains `sandbox-k1`; the preserved current key and offline keyring entry were compared in memory and match. No encryption key was rotated. The isolated runner rollback snapshot is `~/.config/hafta/disaster-recovery-runner.env.pre-r2-v2-rotation-20261218T1530+0700.rollback` (mode 0600). All staged configs/policy are mode 0600; provisioning administrator credential is absent.
- The new owner-supplied v2 tokens have **UNKNOWN expiry** until owner dashboard verification. Do not assume the previous token expiry applies to replacements.

The current DR runner and offline config contain no old-token identifiers. The three old tokens are **not recommended for global revocation yet** because private execution profiles still reference them: source and backup-worker IDs remain in `emergency-sandbox.env` and its pre-normalization rollback snapshot; offline-reader ID remains in `emergency-offline-reader.env`, `emergency-offline-recovery.env`, `phase-3-5-offline-20261215.env`, and `cutover-test-offline-recovery.env`. Those historical profiles were preserved and not rewritten. Owner must retire or update those profiles before revoking the corresponding old tokens.

Residual Neon `ADMIN OPTION` membership remains **PENDING OWNER ACCEPTANCE**, not removed. No restore/cutover, email, token write/delete test, local test suite, build, or active environment change was run. Sanitized per-run evidence: `artifacts/phase-3-6-evidence/provider-r2-v2-rotation-2026-12-18T1534+0700.json`.

**Historical readiness at the 2026-12-18 credential-rotation check (superseded by the actual provider run below):** v2 credential expiry and the residual `ADMIN OPTION` decision were then pending. Owner later confirmed v2 expiry through 2027-01-17 and accepted the residual risk for the isolated synthetic run. The actual Full System restore has since populated the target and left it quarantined; do not treat it as empty or reuse it for another restore.
# Phase 7.3 actual provider execution — 2026-12-18

**Run outcome: PARTIAL; overall provider acceptance NO-GO.** Owner authorization
for the synthetic target and the residual Neon `ADMIN OPTION` risk is recorded
for this test only; that membership remains present and is not accepted for
production. No production resources were contacted.

| Gate | Actual result | Evidence / remaining limitation |
| --- | --- | --- |
| Source/target identity and initial eligibility | **VERIFIED** | Exact synthetic source `hafta-restore-test/wild-hall-89428137/emergency-source/hafta-emergency-source`; recovery target `hafta-cutover-test/patient-cherry-01338223/disaster-recovery/br-morning-night-bi24fmu6/hafta-disaster-recovery`; target direct TLS identity was rechecked. The dedicated target was empty before restore. Branch/token expiry is owner-dashboard evidence through 2027-01-17. |
| R2 authentication and authorization | **FIXED_AND_VERIFIED** | New v2 source, backup-writer, and offline-reader tokens were used. Disaster-recovery target signed LIST was empty before restore; invalid signature was rejected; target token was denied LIST against source and backup buckets (403). Synthetic target PUT/GET/HEAD/LIST preserved payload SHA-256 and MIME; the run-created probe was deleted and the bucket returned to 0 objects before restore. HEAD omitted content length, so byte size was confirmed by GET. A 1 ms signed-request abort propagated; this does not prove provider-side timeout behavior. Owner dashboard says Public Access Disabled; anonymous S3 requests returned HTTP 400, which is inconclusive on their own. |
| Fresh Full System backup | **VERIFIED** | `BKP-20261218-M6K8DY`, job `8bbc295e-6356-4d07-b6e6-21b83e5060e4`, status COMPLETED / VERIFIED, worker duration 12,000 ms. The first runner attempt failed before backup because its temporary env parser did not JSON-decode a quoted keyring; no application defect was identified and a new job completed. Offline-reader v2 independently verified the signed manifest, encrypted archive checksum, decryption/plaintext checksum, `pg_restore --list` (31 tables), and 5 encrypted document objects/hashes/MIME metadata. Recovery point `2026-12-18T09:11:20.928Z` was 3.68 minutes old at independent readback, within six-hour RPO. Provenance: migration `0040_revoke_approved_recovery`, package/build identity `0.1.0`, commit unavailable, source tree `UNKNOWN`; `crossStoreAtomic=false`. |
| Application-ready restore | **VERIFIED** | Official offline restore `a1bd5ef0-5663-45ca-b871-7209d5b30dff` restored `BKP-20261218-M6K8DY` to the exact Neon/R2 target with destination APPLICATION_READY. Snapshot equivalence, 31-table archive, foreign keys (0 unvalidated), 5 canonical document mappings, 12,077 document bytes, SHA-256, MIME, and metadata fidelity were verified. Target is now nonempty and must not be reused as an empty target. |
| Reconciliation and persistent quarantine | **VERIFIED** | Read-only reconciliation returned matching operation/restore/backup/target marker; authorized execution completed. A fresh process read quarantine ACTIVE/RECONCILED generation 3. Restored DB reported 0 unexpired sessions, 0 active jobs, 0 unvalidated FKs, and reconciliation COMPLETED. Restore-to-verified-marker duration was 18,568 ms; this is not end-to-end RTO because release and service readiness were not reached. Test restore flags remain false; no emergency grant was issued. |
| Writer/scheduler containment | **BLOCKED — RELEASE BLOCKING** | Application-layer recovery quarantine is active. Direct SQL writers, external/provider scheduler, older runtime, and in-flight provider operations are not contained by this evidence. No Neon/Cloudflare control-plane access was available to suspend/fence the synthetic source or prove external schedule state. Owner/control-plane operator must disable or fence those writers, drain active connections/jobs, and provide before/after evidence. Do not release or cut over before this. |
| Emergency browser lifecycle / authenticated document access | **PROVIDER_REQUIRED / NOT EXECUTED** | Offline application-ready restore and reconciliation passed, but no isolated authenticated application runtime was started; browser step-up, safety-backup authorization, authenticated document route, release, and post-release mutation sync were not run against provider identity. Current target is already populated/quarantined; do not reset it. A separately authorized empty candidate is needed if the emergency path requires a distinct target. |
| Actual cutover, release, rollback, RTO | **BLOCKED — RELEASE BLOCKING** | Not executed because provider writer containment is unproven and authenticated application readiness/release is incomplete. Keep quarantine active. Full RTO is not measured. RPO must be rechecked at the eventual release boundary. |
| Stale emergency exception | **PROVIDER_REQUIRED** | No stale restore/release was attempted. The current target is populated; a distinct empty database and bucket plus authentic stale recovery point are required. No additional resource was provisioned. |
| Turnstile and Brevo | **PROVIDER_REQUIRED** | No actual Siteverify/challenge or email dispatch was performed. Brevo requires an explicitly authorized synthetic recipient; provider acceptance and delivery confirmation must be recorded separately. |
| End-of-run normalization | **VERIFIED (contained state)** | Isolated worker exited; restore flags remain disabled; provisioning-admin credential is absent from runtime configs; no grant was created; quarantine deliberately remains active. Port 3000 remained running and was not touched; port 3001 had no listener at the initial check. Host denied process-list inspection, so unrelated external workers remain UNKNOWN. |

Security hygiene note: a target database URL was inadvertently included in a tool result during a read-only check. The target role password was immediately rotated; the former credential was rejected with SQLSTATE 28P01, the three private target configs were updated with owner-only rollback snapshots, and no secret was copied into evidence. This is resolved for current execution; historical private rollback snapshots remain protected and contain only the now-revoked credential. The accepted Neon ADMIN OPTION membership was not altered.

**Owner action before continuing:** use Neon control plane to fence direct/external writers and confirm scheduler/old-runtime containment on the synthetic source; provide an authenticated synthetic Super Admin browser path for provider emergency/release actions (fresh Better Auth session and TOTP); authorize a separate empty target if stale-exception or distinct emergency drill requires it; provide/confirm an authorized Brevo test recipient. Then revalidate target/source identities, freshness, and quarantine before any release. Do not provision resources or release quarantine until separately authorized and all gates pass.

Sanitized per-run evidence: `artifacts/phase-3-6-evidence/provider-phase73-execution-2026-12-18.json`. The run did not change application source or dependencies; no local suite/build was repeated.

### Continue from restored/quarantined state — 2026-12-18

This addendum keeps restore `a1bd5ef0-5663-45ca-b871-7209d5b30dff` and backup
`BKP-20261218-M6K8DY` intact. No restore, reset, truncate, write, delete, release,
or cutover was performed. Quarantine remains ACTIVE/RECONCILED generation 3.
Per-run sanitized evidence: `artifacts/phase-3-6-evidence/provider-phase73-containment-followup-2026-12-18T1007Z.json`.

| Gate | Result | Actual evidence and limit |
|---|---|---|
| Credential exposure and runner hygiene | **FIXED_AND_VERIFIED (execution hygiene)** | Root cause of the prior URL disclosure was raw diagnostic inspection of a private env file; the application sanitizer was not in that output path. Focused `pnpm exec vitest run tests/backup/security.test.ts -t "error sanitization"`: 2 PASS, 25 filtered (not run). It confirms application error redaction only. Current `disaster-recovery-db.env`, `disaster-recovery-runner.env`, and `disaster-recovery-offline.env` are mode 0600; their target DB credentials agree, the provisioning-admin variable is absent, and runner restore flags are false. Isolated runner R2 identities match source-v2, backup-worker-v2, target-v2 and offline-reader-v2 scopes. Five historical rollback snapshots are unchanged and have separate mode-0600 `NON_EXECUTABLE` sidecars. `emergency-sandbox.env` also mismatches current source/backup R2 v2 credentials; its original bytes are retained and a mode-0600 `NON_EXECUTABLE` sidecar now prevents use as a runner profile. Historical evidence records the former target password rejected with SQLSTATE 28P01. A DB password rotation does not retroactively identify/revoke existing sessions; current read-only target inspection saw zero other sessions for `hafta_recovery_owner`. |
| Synthetic source identity and writers | **BLOCKED — RELEASE BLOCKING** | Explicit direct and application URLs both resolve to the same direct Neon endpoint/database (no `-pooler` host). Client-side TLS is required and `psql \conninfo` confirmed TLS 1.3. Read-only inventory: 30 public tables; effective DML reaches all 30 for `neondb_owner` and `cloud_admin`; `neon_service` has effective DML on 0 tables but LOGIN/CREATEDB/CREATEROLE/BYPASSRLS. `neondb_owner` has membership in `neon_superuser` plus ADMIN OPTION on `neon_service`. `cloud_admin` is SUPERUSER in the catalog; whether provider-managed and externally usable requires Neon owner/provider confirmation. `pg_stat_activity` showed only the query's `neondb_owner` connection at that instant; this does not prove absence of all deployment, hidden/provider, or later sessions. No scheduler/runtime control plane was available. |
| Restored target identity and quarantine | **VERIFIED (read-only)** | Direct TLS 1.3 connection identified `hafta-disaster-recovery` as `hafta_recovery_owner`; 32 restored non-system relations; role flags: LOGIN only among elevated/login flags, no SUPERUSER/CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS, zero memberships, zero other same-role sessions. No table/data mutation was made. Target is populated and remains ineligible for another restore. |
| Current DB/source consistency | **PARTIAL — NOT A CONTAINMENT BASELINE** | Normalized read-only row fingerprints matched 23/30 public tables. All listed patient/clinical tables matched exactly, including patients, appointments, intakes, consents, assignments, assessments/progress, treatment/home-program records and document references. Seven operational/auth tables differ: `app_settings`, `audit_logs`, `backup_job_events`, `backup_jobs`, `backup_verifications`, `notifications`, and `sessions`; only aggregate row counts were recorded (no rows/values). Some differences are expected from reconciliation/quarantine/session invalidation, but `notifications` and all row-level causes were not attributed. Do not call the full database unchanged and do not use this as proof of no writer activity during freeze. `crossStoreAtomic=false` remains. |
| Source and restored document objects | **VERIFIED (read-only equality at check time)** | Actual source-only credential LIST/GET and target credential LIST/GET each found 5 objects / 12,077 bytes. SHA-256/MIME/key inventory fingerprints matched exactly (`04e03a1bd4ee54c9f061e6aed033ac86e259ad79ac91663db09a4fda12323412`). No keys or object contents were emitted. This is a point-in-time equality check, not proof of writer containment or future stability. |
| Recovery point freshness | **FRESH NOW; RELEASE MUST RECHECK** | Signed manifest recovery point remains `2026-12-18T09:11:20.928Z`; age at 2026-12-18 10:00:26Z was 49.08 minutes, inside the six-hour planned RPO. This age is not frozen; compute it again at release. Full DB state has the seven differences above, so planned release remains blocked until their provenance/consistency contract is resolved and containment is demonstrated. Do not invoke the stale emergency exception for this fresh point. |
| Actual Turnstile | **PARTIAL** | One actual Siteverify request using the synthetic sandbox secret and a unique deliberately invalid token returned HTTP 200, `success=false`, `invalid-input-response`. This shows the Siteverify endpoint/secret path responded and rejected invalid input; no real widget challenge, valid token, hostname binding, expiry, or replay scenario was exercised. |
| Provider browser, quarantine release, cutover, rollback | **BLOCKED / NOT EXECUTED** | No provider runtime or fresh Better Auth/MFA browser session was created. No readiness action, worker, grant, validation, release, cutover, or rollback was attempted. The restored target stays quarantined. A distinct empty DB/bucket is required only for an emergency flow that explicitly requires an empty target or stale-point drill; do not reset the current restore. |
| Brevo, provider timeout/retry | **PROVIDER_REQUIRED** | No message was sent because no explicitly approved synthetic recipient was identified. Prior 1 ms abort evidence is client-abort propagation, not provider-side timeout or bounded retry under an actual provider fault. |

Configuration-classification correction: after the first follow-up evidence was
published, the historical source profile `~/.config/hafta/emergency-sandbox.env`
was compared in memory with the current scoped v2 source/backup configs. Both
R2 identities differed. The original profile remains byte-for-byte unchanged;
`emergency-sandbox.env.status` now marks it `NON_EXECUTABLE` (mode 0600). The
profile-classification result is recorded separately in
`artifacts/phase-3-6-evidence/provider-phase73-runner-classification-2026-12-18T1010Z.json`.

#### Exact owner containment actions before release

1. In Neon Console, open **project `hafta-restore-test` / project ID `wild-hall-89428137` / branch `emergency-source` / database `hafta-emergency-source`**. Export a timestamped connection/compute inventory and role membership/privilege view. Use the Console/control plane to suspend the branch compute to drain current sessions, then keep external clients stopped while it is restarted for verification. Neon compute suspension closes sessions but a new connection can reactivate compute, so suspension alone is not containment. [Neon compute lifecycle](https://github.com/neondatabase/website/blob/main/website/content/docs/introduction/compute-lifecycle.md)
2. Corrected managed-role guidance: do **not** modify, delete, disable, or attempt to revoke `cloud_admin`, `neon_service`, or `neon_superuser`; these are Neon-managed/provider roles. The source `neondb_owner` is the customer-controlled project role and currently retains its Neon-admin membership. Reset only its password in this exact synthetic branch after pausing matched clients, keep the replacement secret offline as a controlled rollback credential, and restart the branch compute to close already-open direct and pooled sessions. Neon documents that a password reset does not close existing sessions and that the managed `neon_superuser` membership cannot be revoked by SQL. Keep `hafta_source_reader` as the SQL-only read verification identity; it is not a writer rollback credential. Provider-internal administrative trust remains a provider assurance limitation, not evidence that every administrator has been disabled. [Neon role management](https://neon.com/docs/manage/roles)
3. In Cloudflare R2, do not revoke source writer tokens until a replacement, bucket-scoped Object Read & Write token is privately prepared for rollback and all source clients are stopped. The existing read-only token `emergency-source-reader.env` has already passed signed LIST/GET for `haftafisio-emergency-source`; retain it for post-fence fingerprints and do not use it for writes. Then revoke only `hafta-emergency-source` and `hafta-emergency-source-v2`, preserving all five objects. Keep the isolated runner disabled while credentials change. Do not touch backup/target/operational bucket tokens. [R2 token scopes](https://developers.cloudflare.com/r2/api/tokens/)
4. In the Vercel project/deployment whose private DB identity matches that exact synthetic source (do not change production), disable Cron Jobs and stop all active deployments/worker invocations using it. Repository contract currently declares `GET /api/cron/appointment-reminders` at `0 1 * * *`; `/api/cron/backup-scheduler` and `/api/backup/worker` are callable routes but are not declared in this repository's `vercel.json`. Inspect Vercel Schedules/Cron Jobs and external cron/CI/Cloudflare automation for those exact paths and disable only source-bound invokers. Then drain requests/jobs and provide timestamped zero-active invocation evidence. Vercel exposes project-level enable/disable for Cron Jobs. [Vercel project Cron Jobs settings](https://vercel.com/docs/project-configuration/project-settings)
5. After the above, recheck direct and pooled database connection inventories (both configured source URLs currently resolve to the same direct host), no in-flight transactions, no active app/NO_SHOW/notification/backup workers, old credential rejection, and R2 write denial for revoked credentials. Recompute the source/restore DB fingerprints and source/restore document fingerprints twice across a quiet interval. Explain the seven differing lifecycle tables before any planned release; preserve the existing target and quarantine throughout.

Exact repository scheduling finding: `vercel.json` contains only the appointment-reminder cron path. It does not prove what is configured in the deployed Vercel project or any external scheduler. Local app-level advisory locks/quarantine do not contain direct SQL, provider schedules, already-running requests, or R2 credentials.

### Provider writer containment continuation — 2026-12-18

The existing restore and target remain untouched: backup `BKP-20261218-M6K8DY`, restore `a1bd5ef0-5663-45ca-b871-7209d5b30dff`, APPLICATION_READY, RECONCILED, quarantine ACTIVE generation 3. No release, worker, restore, or cutover was run.

| Gate | Status | Evidence / limitation |
|---|---|---|
| Read-only source SQL identity | **PARTIAL — SOURCE DATA READ-ONLY, DATABASE SCOPE TOO BROAD** | `hafta_source_reader` has LOGIN only, no elevated flags or memberships, public schema USAGE/SELECT on 30 source tables, and no effective DML or schema CREATE. A fresh catalog check found that PostgreSQL `PUBLIC` defaults grant effective CONNECT and TEMP on five branch databases (`hafta-emergency-source`, `hafta-restore-test`, `neondb`, `postgres`, `template1`); therefore this role is **not** limited to CONNECT on the source database. It can SELECT two `postgres.public` telemetry views (`pg_stat_statements`, `pg_stat_statements_info`) through PUBLIC. No view contents were read. Do not use this role against other databases. Role-specific denial cannot override PUBLIC grants; revoking PUBLIC ACLs would affect other branch users, so no ACL was changed. Owner must decide whether to authorize narrowly scoped PUBLIC ACL remediation on this synthetic branch or accept the bounded catalog/telemetry exposure. The original provisioning evidence's “CONNECT only” assertion is superseded by this sanitized erratum. |
| Source R2 reader | **VERIFIED (read-only operations)** | Owner-supplied `emergency-source-reader.env` is mode 0600 and maps to `haftafisio-emergency-source`; signed LIST/GET previously returned 5 objects / 12,077 bytes, matching restored-target key/MIME/SHA-256 aggregate fingerprint `04e03a1bd4ee54c9f061e6aed033ac86e259ad79ac91663db09a4fda12323412`. No write/delete was attempted; token scope itself remains owner-dashboard evidence. |
| Seven database table differences | **ATTRIBUTED IN PART; NO UNAUTHORIZED DRIFT PROVEN, CONTAINMENT NOT PROVEN** | Sanitized source/target aggregates show expected lifecycle effects: `audit_logs` target adds `recovery.snapshot_reconciled` while source has a later `backup.completed`; backup job/events and verification counts differ at the authentic 2026-12-18 09:11:20.928Z recovery-point boundary because the source backup completed/verified after that point while the restored snapshot captured an in-flight job; target reconciliation records the interrupted job as failed and adds quarantine markers. `sessions` has 10 rows on both sides; target expiry was normalized at 09:19:17.516867Z, invalidating historical sessions, while source retains their original future expiry. `app_settings` has four target-only entries timestamped 09:16:48Z and 09:19:17Z, aligned with restore/reconciliation/quarantine; setting keys/values were not read, so semantic attribution is not asserted. `notifications` has a two-row source excess in a single hashed-title group; newest rows are timestamped at 09:11:35.558745Z, alongside post-point backup completion/verification. This is consistent with notifications emitted for backup lifecycle after the snapshot, but row-to-job linkage was not read; exact attribution remains unresolved. The clinical table and document equality evidence from the prior run remains valid only at its sampled time. `crossStoreAtomic=false`; none of this proves writers were contained during a quiet interval. |
| Current source R2 writer containment | **BLOCKED — RELEASE BLOCKING** | Read-only SQL and R2 verification identities work. Customer-controlled `neondb_owner`, the two source-bucket R/W tokens (`hafta-emergency-source`, `hafta-emergency-source-v2`), matching runtime/worker processes, and any actual source-bound external schedules have not been fenced. Managed provider roles remain under Neon’s control and must not be altered. No active process inventory/control-plane view was available in this execution. |
| Authenticated browser / quarantine UI | **BLOCKED — NOT EXECUTED** | No fresh isolated application-auth profile is available in the current DR runner/offline configs. The only profile containing synthetic Better Auth credentials is historical `emergency-sandbox.env`, marked NON_EXECUTABLE because it binds obsolete source/backup R2 identities; it was not loaded or reused. The active port 3000 runtime was left untouched and no isolated provider-bound browser runtime was started. Thus fresh Better Auth/MFA, document GET/MIME/SHA, cross-patient rejection, quarantine/readiness UI, and restart persistence were not asserted in a browser. Owner prerequisite: privately prepare a mode-0600 isolated app profile bound only to this populated target DB and target R2, carrying the matching Better Auth secret and an authorized synthetic SUPER_ADMIN credential/MFA path; no active `.env` fallback. No recovery UI action was submitted and quarantine was not changed. |
| Actual Turnstile | **PARTIAL / PROVIDER GATE OPEN** | Prior actual Siteverify invalid-token response remains evidence of endpoint/rejection only. This batch did not perform a valid widget challenge, hostname/action validation, expiry, or replay. |
| Provider timeout/retry | **NOT PROVEN** | Prior 1 ms abort proves client abort propagation only. This batch did not simulate an actual provider-side timeout or bounded retry; source/target objects were not modified. |
| RPO | **FRESH AT OBSERVED TIME; NOT RELEASE AUTHORIZATION** | Authentic point remains `2026-12-18T09:11:20.928Z`. At 2026-12-18 10:37:49Z it was about 1h26m old, within six hours; the boundary is 15:11:20.928Z (22:11:20.928 WIB). Recompute at release. Writer containment, seven-table provenance, authenticated readiness, and all release guards remain unmet. Do not rush release to the boundary or substitute an emergency exception. |

#### Exact owner actions to make containment reversible

1. In Neon Console, act only on project `hafta-restore-test` (`wild-hall-89428137`), branch `emergency-source`, database `hafta-emergency-source`: first identify every active deployment/scheduler using this exact database identity; pause those clients and drain in-flight requests. Keep the replacement `neondb_owner` credential offline in the project’s private secret manager as break-glass rollback material. Reset only this branch’s `neondb_owner` password. Restart/suspend the branch compute after clients are paused to terminate existing direct and pooled sessions; verify zero old-role sessions and confirm the old credential is rejected. Do not touch managed Neon roles or attempt to revoke their membership.
2. Before revoking any source R2 writer token, create/authorize a replacement Object Read & Write token scoped only to `haftafisio-emergency-source`, store it privately for controlled rollback, and verify its identity. Then stop all matching source clients and revoke only `hafta-emergency-source` and `hafta-emergency-source-v2`; retain the existing read-only token for fingerprint verification. Do not touch backup, target, or operational bucket tokens.
3. In the Vercel Console, search environment configurations for the exact synthetic source project/branch/database identity. Disable Cron Jobs and stop only deployments that match that identity. Inspect the configured schedule for `/api/cron/appointment-reminders` (`0 1 * * *` in repository `vercel.json`), plus externally configured invocations of `/api/cron/backup-scheduler` and `/api/backup/worker`. Inspect any external CI/cron/Cloudflare integrations that point to that exact source. Record which deployment/invoker was matched and zero active invocations; do not infer that the operational deployment uses this source.
4. Keep the rollback pair private and disabled: the rotated source DB credential plus the newly scoped source R2 writer token. Exercise rollback only by an owner-approved isolated runtime after restoring the original source configuration and verifying source identity; never reuse them in an operational runtime.
5. After actions 1–3, verify old SQL password rejection, fresh read-only fingerprint access, zero active source sessions/transactions/jobs, old R2 token rejection (read-only permission test must not attempt write/delete against historical data), no source-bound scheduled invocations, and stable DB/document fingerprints across two quiet observations. Owner/provider evidence is required for provider-managed writers that customer credentials cannot fence.
6. Resolve the source-reader database scope before reusing it beyond the source DB: `hafta_source_reader` currently inherits `PUBLIC` CONNECT/TEMP on all five branch databases and PUBLIC SELECT on the two `postgres` telemetry views above. PostgreSQL has no role-specific deny that can override those PUBLIC ACLs. Owner may authorize a branch-local ACL change only after reviewing impact: remove PUBLIC SELECT from those two views in `postgres`; restricting CONNECT/TEMP on the other four databases would also affect all PUBLIC-dependent roles and therefore requires a complete access inventory and explicit approval. Until then, use the reader only with its source-database URL and keep it out of general runner profiles.

This checklist intentionally treats provider-managed `cloud_admin`, `neon_service`, and `neon_superuser` as managed trust. It does not claim provider-internal administrators are disabled. Neon states SQL-created roles lack automatic `neon_superuser` membership, while project/Console-created roles commonly receive it; the existing SQL reader follows the former contract. [Neon role management](https://neon.com/docs/manage/roles)

Current decision: **NO-GO for release/cutover/rollback**. Continue only read-only quarantine-compatible browser checks and independent provider tests with properly scoped credentials. Brevo remains blocked pending explicit authorization of a synthetic recipient. No target data was modified by this batch.

#### Independent next actions and decisions

- Authenticated provider browser checks may resume only when a disposable runtime can bind to this exact restored DB/R2 identity, use a fresh synthetic Better Auth session/MFA, and comply with active quarantine. No worker starts before provider containment/readiness.
- An emergency flow requiring an empty restore target needs one additional isolated Neon DB and one private R2 bucket; no resource is authorized or created by this addendum. A stale-point restore/release likewise needs a distinct empty pair and an authentic older signed recovery point.
- Brevo requires the owner to name one synthetic recipient and confirm it is authorized for actual delivery; then record provider acceptance and recipient-side delivery separately.
- Phase 7.3 remains **NO-GO** for release/cutover/rollback. Existing backup and application-ready restore remain **PASS** in their original scope. No source application, dependency, active `.env`, operational resource, runtime port, Git history, or deployment was changed.

### Provider continuation — authorized source-reader ACL plan and browser/network blocker (2026-12-18)

The project owner explicitly authorized the exact branch-local database ACL remediation discussed in the pending request (“Authorize exact branch-local ACL change and rollback if needed”). No ACL statement was executed in this continuation: no current authorized source administrator credential was available to this isolated runner, and the source branch could not be resolved from the host network. The obsolete `emergency-sandbox.env` profile was not used. No managed Neon role definition, membership, database owner, schema, or data was changed; residual Neon `ADMIN OPTION` remains present.

The previously proposed ACL transaction remains the approved plan, subject to an authorized current session on **only** project `hafta-restore-test` / branch `emergency-source`: preserve direct `CONNECT` for `hafta_source_reader` only on `hafta-emergency-source`; revoke `PUBLIC CONNECT,TEMPORARY` on that source database and the four other branch databases (`hafta-restore-test`, `neondb`, `postgres`, `template1`), with `PUBLIC TEMPORARY` removed on source as well; then grant back equivalent database access to the existing principals that currently inherit it (`neon_service` / `neon_superuser` on the first three, and additionally `neondb_owner` on `postgres` and `template1`). This does not alter those managed roles or memberships. Since `postgres` and `template1` are owned by managed `cloud_admin`, the `neondb_owner` grant authority on those two ACLs is not established; use Neon-supported owner control-plane execution for those exact ACL statements if SQL rejects them. Reversible rollback: restore the prior `PUBLIC CONNECT,TEMPORARY` grants on the first four databases and `PUBLIC CONNECT` on `template1`, then revoke only the direct grants added by the approved change. Re-query effective privileges for all five databases and verify `hafta_source_reader` has no TEMP/DML/CREATE and CONNECT only on the source DB before using it again.

A targeted safe read of target `app_settings` (status/phase/active/generation fields only) was attempted using only `BACKUP_TEST_DATABASE_URL` from `~/.config/hafta/disaster-recovery-db.env`; it failed before authentication because DNS could not resolve the exact Neon host (`nodename nor servname provided, or not known`). No operational fallback was attempted. Therefore current marker status was not re-read in this continuation; the last verified status remains ACTIVE/RECONCILED generation 3, and this run made no database/storage mutation.

The isolated browser runtime was started only on loopback port 3015, bound to the restored target profile, with workers/schedulers and restore flags disabled. Actual Chrome interaction reached the Turnstile gate, but the challenge never became ready: a dynamically assigned `*.challenges.cloudflare.com` host failed DNS (`ERR_NAME_NOT_RESOLVED`). The submit stayed disabled; no sign-in, Better Auth request, session, OTP, document request, or recovery mutation occurred. The host block prevented actual fresh MFA/document/quarantine/readiness/restart-persistence acceptance and a valid Turnstile/Siteverify/hostname/replay test. The run-owned port 3015 process was stopped after diagnosis; ports 3000/3001 were not touched. Existing invalid-token Siteverify rejection remains rejection-only evidence.

Targeted contract inspection shows the official quarantine release path can carry a just-in-time emergency RPO exception bound to the existing recovery point, backup, restore ID, operation, exact DB/R2 identities, operator and quarantine generation, with a maximum 30-minute expiry and release-time freshness evaluation. It does not require a new restore by contract. Whether this particular stored recovery point is marked `EMERGENCY_DISASTER_RECOVERY`, and whether the on-target quarantine/readiness markers still match, could not be rechecked due DNS; do not issue an exception or release until those exact bindings and current RPO are verified. At 2026-12-18 11:29 UTC, the authentic point `2026-12-18T09:11:20.928Z` was about 2h18m old (inside the six-hour threshold); freshness must be recomputed at the actual release boundary, not inferred from this check.

Seven-table attribution is now complete for `notifications`: two source-only rows at 09:11:35.558745Z both link to the one post-point backup completion job via the exact backup worker event template; the job emitted to two distinct Super Admin recipients. No title, message, recipient, or patient data was emitted. The other six differences retain the previously recorded attribution: post-point backup job/event/verification completion, target reconciliation/audit/quarantine markers, and target historical-session expiry. No source/target data was altered to equalize fingerprints; `crossStoreAtomic=false` remains. The four target-only `app_settings` entries still have timestamp alignment only; this continuation could not inspect their semantic status due host DNS.

**Current provider decision:** writer fence **NOT READY / NO-GO**; no reset/revocation was performed. The exact owner sequence remains: (1) identify and pause only deployments/invokers whose private config matches the synthetic source DB identity; drain them; (2) keep a fresh `hafta-emergency-source-rollback` R/W token offline and verify it is source-bucket-only; (3) reset only source-branch `neondb_owner` password, restart that branch compute, then verify prior direct/pooled credentials fail; (4) revoke only `hafta-emergency-source` and `hafta-emergency-source-v2`; retain source reader and backup/target/offline-reader credentials; (5) verify zero sessions/transactions/jobs and no matched schedules/in-flight writes, old R2 tokens rejected, and stable DB/document fingerprints across two quiet observations. No matching Vercel/external scheduler or process inventory was available, so existence and shutdown remain UNKNOWN. Keep rollback credentials disabled/offline.

No Brevo recipient has been explicitly authorized; no email was sent. No R2 source write/delete probe, provider timeout fault, quarantine release, cutover, or rollback was performed in this continuation. Preserve backup `BKP-20261218-M6K8DY`, restore `a1bd5ef0-5663-45ca-b871-7209d5b30dff`, target contents, and generation 3 quarantine. Sanitized immutable evidence: `artifacts/phase-3-6-evidence/provider-phase73-authenticated-recovery-continuation-2026-12-18T1129Z.json`.

#### Additional independent network gate (2026-12-18 11:33 UTC)

A DNS-only reachability check used the explicit target profile `~/.config/hafta/disaster-recovery-r2.env` and found the configured Cloudflare R2 endpoint hostname unresolved (`ENOTFOUND`). No DNS address was returned, no HTTP/SigV4 request was issued, and no bucket operation occurred. This means the new run did not re-authenticate to R2, perform a valid Turnstile challenge, or test provider-side timeout/retry; it does not invalidate prior signed LIST/PUT/GET evidence. Source inspection confirms bounded `AbortSignal.timeout(...)` settings on R2 operations and a retry loop in the R2 migration utility, but neither inspection nor a DNS failure proves actual provider timeout/retry behavior. Do not run repeated requests until host DNS/network conditions change. Immutable supplemental evidence: `artifacts/phase-3-6-evidence/provider-phase73-network-gates-2026-12-18T1133Z.json`.

## Phase 7.3 network recovery and provider continuation — 2026-12-18 12:07 UTC

This addendum supersedes the 11:29/11:33 UTC claims that the runner could not resolve providers or re-read the restored target. The owner has since reported completing the source-owner password reset, creating `hafta-emergency-source-rollback`, approving the exact branch-local ACL remediation, and accepting the synthetic Neon `ADMIN OPTION` residual risk. Those actions were not repeated.

### Verified in this continuation

| Check | Result | Scope and limitation |
|---|---|---|
| Execution-environment network | **DNS restriction confirmed; provider connectivity recovered through official elevated execution** | Sandboxed `dns.lookup` returned `ENOTFOUND` for Neon, Cloudflare, and the configured R2 endpoint. The same read-only lookup with `require_escalated` resolved the R2, Turnstile, Neon, and Cloudflare hosts to IPv4. Authenticated Neon TLS connections and signed R2 requests then succeeded. This is runner restriction evidence; it is not evidence of an owner-host DNS problem. No request to change owner DNS/network is warranted. |
| Recovery R2 provider check | **PASS, 14/14 checks** | On `haftafisio-disaster-recovery`, signed LIST and synthetic `_system-checks/` PUT/HEAD/GET/SHA-256/DELETE all succeeded and the test objects were removed. The unauthenticated probe returned HTTP 400, which alone is inconclusive about privacy; private access remains supported by the owner dashboard evidence. No existing recovery object was written or deleted. |
| Restored document references | **PASS, 5/5** | Read-only target DB lookup found five active documents; all five target-bucket GETs matched stored size and SHA-256. No keys, bytes, or patient identifiers were emitted. This proves data-plane retrieval/integrity, not authenticated patient-browser authorization. |
| Source R2 reader | **PASS (LIST only)** | The current `emergency-source-reader.env` credential listed the synthetic source bucket. No object content or write/delete operation was attempted. |
| Source R2 writer credentials | **CONTAINMENT INCOMPLETE** | `emergency-source-r2-v2.env`, which previously LISTed successfully, now receives HTTP 401. A R2-only read of the archived `emergency-sandbox.env` credential still LISTs the source bucket. The old profile was not loaded as an application environment. The owner-created rollback token is not staged in this runner, so its current scope/expiry and rollback usability are not independently verified. |
| Source Neon old credential | **CONTAINMENT INCOMPLETE — CRITICAL** | A connection using only the archived `DATABASE_URL` from the mode-0600 historical `emergency-sandbox.env` authenticated as `neondb_owner` to `hafta-emergency-source`. The connection ran only `current_database()/current_user`, then closed; no write or other query was executed. The profile predates the reported reset and is marked `NON_EXECUTABLE`, so this credential must not be reused. Its continued acceptance means the reset's effect on the exact source branch, or the identity of the credential considered “old,” needs reconciliation before claiming revocation. This result does not prove the new owner credential is unsafe if the archived value was intentionally retained as the replacement; it does prove that this known archived value is currently accepted. |
| Source-reader ACL remediation | **NOT APPLIED** | Live catalog checks still show `hafta_source_reader` has CONNECT/TEMP through PUBLIC on all five branch databases and SELECT on `postgres.public.pg_stat_statements` and `pg_stat_statements_info`. The previously authorized branch-local SQL plan was not run because the only local administrator URL that authenticated was the explicitly non-executable historical profile. No ACL/role/data mutation occurred. |
| Local source clients | **No matching repository process/listener observed** | Read-only process inventory found no matching repository Next app, backup worker, or scheduler; ports 3000/3001 had no listener. Vercel CLI is unavailable. This does not establish the state of deployed Vercel Cron Jobs or external CI/Cloudflare schedulers. |
| Turnstile/authenticated recovery UI | **NOT ACCEPTED** | An isolated target-bound Next runtime reported ready on loopback port 3016, but Chrome navigation and an elevated health probe timed out before the page responded. No login request, Better Auth session, MFA submission, recovery UI action, or release request was made. Actual widget challenge/hostname/action/expiry/replay and authenticated document authorization therefore remain untested. The temporary runtime was stopped. |

### Target state and discrepancy attribution

Read-only TLS connections identified the exact synthetic source as `hafta-emergency-source` / `hafta_source_reader` and the restore target as `hafta-disaster-recovery` / `hafta_recovery_owner`. The target's persisted and external quarantine records both currently read **ACTIVE / RECONCILED, generation 3**, bound to restore `a1bd5ef0-5663-45ca-b871-7209d5b30dff` and backup `BKP-20261218-M6K8DY`. The separate recovery-point binding remains `PLANNED_CUTOVER`, captured at `2026-12-18T09:11:20.928Z`, with its original activation generation 1. The application-readiness marker `recovery_application_readiness` is absent; no readiness verification or quarantine mutation was attempted.

At the live RPO observation `2026-12-18T11:47:59Z`, the recovery point was 2.611 hours old against the six-hour limit. It remains fresh at this addendum's timestamp, but freshness must be recalculated immediately before any release. Because the point is `PLANNED_CUTOVER`, it cannot be converted to an emergency RPO exception under the official release contract. If it becomes stale, do not release; obtain a new authentic recovery point and repeat the required isolated recovery path.

The four target-only `app_settings` rows are now semantically attributed without printing stored values:

| Key | Attribution |
|---|---|
| `recovery_application_restore` | Application-ready restore marker for this backup/restore/operation, with database/R2 identities, snapshot fingerprint, and five-document inventory fingerprint. |
| `recovery_quarantine_state` | Active quarantine marker, phase `RECONCILED`, generation 3, bound to the same operation, restore, backup, and target identities. |
| `recovery_reconciliation_state` | Completed post-restore reconciliation marker at generation 3; it records interrupted backup lifecycle, expired requests/verifications, schedule changes, and session invalidation. |
| `recovery_side_effects_suppressed` | Active suppression marker tied to this restore and operation, preventing post-restore external side effects while quarantined. |

These marker rows account for the four target-only settings; they are expected recovery-lifecycle state, not unexplained settings drift. Existing seven-table attribution, including the two post-point backup notifications, remains as previously recorded. No source/target rows were normalized and no cross-store atomicity is claimed.

### Remaining gates and execution decision

- **Writer/scheduler containment: NO-GO.** Reconcile the still-accepted archived Neon credential; apply the already-authorized ACL plan with the current authorized source administrator; retire the still-authenticating legacy source R2 writer token after confirming its exact dashboard identity; verify the already-created rollback token from its private source; identify and drain only source-bound deployments/schedules. Then prove zero sessions, transactions, jobs, invocations, and two stable source/restore DB and document fingerprints across a quiet interval. Provider-managed Neon roles remain untouched.
- **Browser/MFA/Turnstile and authenticated document access: OPEN.** The target's five document objects pass direct GET/checksum, but actual browser authorization and a valid live Turnstile response are not proven.
- **Provider timeout/retry: OPEN.** R2 success and cleanup are proven; a real provider timeout and bounded retry/failure behavior were not injected or accepted. Existing abort-signal propagation tests are client-side evidence only.
- **Brevo: OPEN.** No actual message was sent because no synthetic recipient has been authorized.
- **Stale emergency exception: NOT APPLICABLE TO THIS POINT.** The point is still fresh at observation time and is marked `PLANNED_CUTOVER`; do not issue an emergency exception for it.
- **Release, cutover, rollback: NO-GO.** The missing application readiness, incomplete source-writer fence, unknown external scheduler state, untested authenticated browser/security flow, and unresolved historical Neon credential keep Phase 7.3 open. Do not release or cut over even while RPO is fresh. Preserve the active generation-3 quarantine, backup, restore, source/target objects, and all historical evidence.
- **Phase 8/9 plan:** prepare the single integrated Neon ownership migration, Git reconciliation, migration 0040, four-bucket consolidation, evidence preservation, test-resource decommission, deployment, and smoke plan only after Phase 7.3 gates pass. No production deployment or operational migration occurred.

#### Owner actions required (consolidated)

1. **Turnstile recovery widget secret** — A diagnostic command accidentally displayed the secret value from the private `disaster-recovery-browser.env` file in tool output. The value is not repeated or retained in repository evidence. In Cloudflare Dashboard → Turnstile → select the widget used by the local recovery profile → Settings → Rotate Secret Key. First verify the widget is dedicated to the synthetic recovery hostname(s); do not rotate a widget shared with an operational deployment until its consumers can be updated. For the dedicated recovery widget, invalidate the old secret immediately. Cloudflare's rotation API supports immediate invalidation; otherwise the old secret can remain valid for two hours. [Cloudflare rotation API](https://developers.cloudflare.com/api/turnstile/widgets/methods/rotate-secret/).

   Stage the new secret only in the isolated profile overlay (do not change an active `.env` or production deployment):

   ```zsh
   umask 077
   mkdir -p "$HOME/.config/hafta"
   chmod 700 "$HOME/.config/hafta"
   read -rs 'TURNSTILE_SECRET_KEY?Rotated recovery-widget secret: '
   print -r -- "TURNSTILE_SECRET_KEY=$TURNSTILE_SECRET_KEY" > "$HOME/.config/hafta/disaster-recovery-browser-turnstile.env"
   chmod 600 "$HOME/.config/hafta/disaster-recovery-browser-turnstile.env"
   unset TURNSTILE_SECRET_KEY
   ```

   Expected: the old secret is rejected, the new secret is used only by the isolated recovery browser profile, and Siteverify accepts a fresh token from the allowed synthetic hostname.
2. **Neon source identity and ACL** — In Neon Console, open project `hafta-restore-test` → branch `emergency-source` → database `hafta-emergency-source` → role `neondb_owner`. Confirm the replacement password was applied to this exact role/branch; a credential in archived `~/.config/hafta/emergency-sandbox.env` still authenticates, so do not assume its rejection and do not reset again blindly. Keep the current direct URL private and stage it in `~/.config/hafta/emergency-source-admin.env` (directory `0700`, file `0600`, key `SOURCE_ADMIN_DATABASE_URL`) without sending it in chat. From the owner's zsh terminal, enter the current URL at the hidden prompt:

   ```zsh
   umask 077
   mkdir -p "$HOME/.config/hafta"
   chmod 700 "$HOME/.config/hafta"
   read -rs 'SOURCE_ADMIN_DATABASE_URL?Current direct Neon URL: '
   print -r -- "SOURCE_ADMIN_DATABASE_URL=$SOURCE_ADMIN_DATABASE_URL" > "$HOME/.config/hafta/emergency-source-admin.env"
   chmod 600 "$HOME/.config/hafta/emergency-source-admin.env"
   unset SOURCE_ADMIN_DATABASE_URL
   ```

   Expected: the known archived URL rejects with SQLSTATE `28P01`; the staged current URL connects with verified TLS. Once staged, I will execute the already-approved ACL transaction only on this synthetic branch and recheck the five-database and two-view privilege matrix. If Neon denies an approved ACL statement on `postgres` or `template1`, use its owner control plane for only those ACL statements; do not change managed roles or memberships.
3. **Cloudflare R2 source writers and rollback** — In Cloudflare Dashboard → R2 → Manage R2 API Tokens, verify the already-created `hafta-emergency-source-rollback` token is Object Read & Write for only `haftafisio-emergency-source` and record expiry privately. Stage that existing secret at `~/.config/hafta/emergency-source-rollback-r2.env` (mode `0600`, standard `R2_*` keys) from the owner's terminal using hidden prompts:

   ```zsh
   umask 077
   mkdir -p "$HOME/.config/hafta"
   chmod 700 "$HOME/.config/hafta"
   read -rs 'R2_ACCOUNT_ID?Cloudflare account ID: '
   read -rs 'R2_ACCESS_KEY_ID?Rollback access key ID: '
   read -rs 'R2_SECRET_ACCESS_KEY?Rollback secret: '
   read -rs 'R2_BUCKET_NAME?Rollback bucket name: '
   read -rs 'R2_ENDPOINT?Rollback endpoint: '
   print -r -- "R2_ACCOUNT_ID=$R2_ACCOUNT_ID
   R2_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID
   R2_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY
   R2_BUCKET_NAME=$R2_BUCKET_NAME
   R2_ENDPOINT=$R2_ENDPOINT" > "$HOME/.config/hafta/emergency-source-rollback-r2.env"
   chmod 600 "$HOME/.config/hafta/emergency-source-rollback-r2.env"
   unset R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET_NAME R2_ENDPOINT
   ```

   Then revoke the legacy source writer matching the archived credential only after confirming its token ID/name and preserving the rollback token; v2 already returns 401. Expected: legacy/v2 writers return 401/403, the separate reader continues LIST/GET, and the offline rollback credential authenticates only to the source bucket. Do not create another token unless the existing token secret is unrecoverable.
4. **Vercel/external scheduler evidence** — In Vercel Dashboard, inspect the exact project/deployments whose private database identity matches `hafta-restore-test` / `emergency-source`; review Project Settings → Cron Jobs and deployments, then inspect external CI/cron/Cloudflare invokers for `/api/cron/appointment-reminders`, `/api/cron/backup-scheduler`, and `/api/backup/worker`. Pause only matched source-bound clients, drain them, and provide timestamped zero-active invocation evidence. Expected: no source-bound deployment, cron, worker, transaction, or in-flight request remains; unrelated/operational deployments are unchanged.
5. **Brevo recipient authorization** — Provide one owner-controlled synthetic recipient address and explicitly authorize a single test delivery. Keep the address out of repository/evidence. Expected: after other independent gates, record Brevo API acceptance and separately confirm receipt in that test inbox. No live email will be sent before this authorization.

No owner action is requested to change host DNS/network: elevated runner checks resolved providers and actual TLS/SigV4 requests succeeded. No reset, token creation, ACL change, worker stop, email, restore, release, cutover, rollback, production access, or historical-evidence deletion was performed in this continuation.

### Control-plane access follow-up — 2026-12-19

- Owner enabled Screen Recording. A previously captured, authenticated Cloudflare R2 overview from the Hafta account visibly listed 10 buckets: `haftafisio-cutover-test` (5 objects, 12.23 kB), `haftafisio-db-backups` (28, 1.75 MB), `haftafisio-disaster-recovery` (5, 12.23 kB), `haftafisio-documents` (1, 27.59 kB), `haftafisio-emergency-backups` (45, 1.2 MB), `haftafisio-emergency-candidate` (5, 12.29 kB), `haftafisio-emergency-drill` (5, 12.29 kB), `haftafisio-emergency-source` (5, 12.23 kB), `haftafisio-offline-recovery` (5, 12.29 kB), and `haftafisio-restore-test` (3, 82.78 kB). This resolves the earlier unknown candidate-bucket count: it is non-empty. Counts/rounded sizes are UI evidence only; no object-level candidate inventory or token-consumer mapping was obtained. No bucket or token was changed.
- Official browser/Computer Use tooling is not exposed in this execution session. Native macOS capture authorization was granted, but current capture of the Cloudflare window failed; Chrome's accessibility tree exposes browser chrome/tabs only, not dashboard controls. The installed Apple Swift compiler is incompatible with the selected macOS SDK, so the native accessibility helper could not run. No browser cookie, session token, password, profile, or Chrome remote-debugging endpoint was accessed. A Neon CLI login attempt was stopped before authorization because it requested project/organization create, update, and delete scopes; no provider credential was persisted and no provider mutation occurred.
- Consequently, there is **no newly verified provider deletion set**. Keep the four content-duplicate R2 candidates pending until live external-consumer and token-ID/scope/last-use checks are available; historical ETag/SHA evidence does not by itself prove current consumer absence. Keep `haftafisio-emergency-backups` (45 current UI-listed objects; eight unique references preserved by earlier evidence) and the non-empty `haftafisio-emergency-candidate` (5 objects) pending object/evidence dependency mapping. The four historical Neon project IDs/names remain historical identifiers, not a current provider inventory; none is newly cleared for deletion. Do not revoke tokens or delete resources. The only owner action still needed for cleanup is a specific approval after a verified exact deletion list exists; no manual inventory request is being made here.
- The 13 UI/UX items remain **DEFERRED — BACKUP & RESTORE COMPLETION REQUIRED**. Existing operational backup/restore PASS results and all local changes, stash, credentials, keyring, and evidence remain untouched. Cloud worker remains the separate deployment/runtime blocker; no deployment, commit, push, or cleanup of provider resources occurred.

### Finalization and commit-readiness — 2026-12-19

- **Backup & Restore:** completed acceptance remains preserved: manual backup `BKP-20261218-387C7U`, scheduled backup `BKP-20261218-KQVDJ2`, restore `RST-T-20261218-72191C`, migration 0040, Linux PostgreSQL implementation, strict-empty guard, same-origin dispatch, and focused/integration results previously recorded as PASS. Remaining provider recovery acceptance is **PARTIAL**; do not infer auth/MFA, cross-role document access, provider storage fault/retry, emergency eligibility, writer containment, session invalidation, or cutover/rollback acceptance where no current evidence exists. Keep valid restore target, all provider resources, eight unique historical backups, encryption keyring, evidence, and recovery stash.
- **Cloud worker: BLOCKED.** No verified cloud runtime execution/deployment is recorded. Do not represent local invocation or source compatibility as cloud acceptance.
- **Provider cleanup: BLOCKED.** Control-plane access did not provide sufficient current object/token-consumer or Neon-project dependency evidence. Retain all provider resources and credentials; perform no deletion or revocation. Neon and Cloudflare ownership remains recorded as Hafta-owned. GitHub ownership transfer remains the next agreed phase after authorized commit/push; Vercel ownership remains deferred.
- **Worktree and history:** `develop` is 15 commits ahead of `origin/develop`; the worktree has 123 tracked modifications and 57 untracked entries. No files are staged. `git diff --check` passes. The stash `codex-preserve-before-develop-reconciliation-20261219` is retained. The change set spans backup/recovery, shared components, 2FA, documentation, evidence, and unrelated application surfaces; it is not yet a single clean, reviewed commit set. Suggested later separation: (1) backup/recovery implementation, migration, and relevant regression tests; (2) worker/scheduler/runtime configuration; (3) independent 2FA correction; (4) documentation and only explicitly approved evidence. Keep unrelated application changes intact and out of a narrowly scoped Backup & Restore commit unless separately reviewed.
- **Public-repository exposure review:** no changed private `.env` path, private key file, or plaintext database dump path was found. The outgoing local commit history does contain 36 paths under `artifacts/`, 5 PDF paths, and 9 JSON paths; these include internal recovery/QA evidence and must not be pushed to the public repository without explicit content review. Current untracked `artifacts/` entries and modified PDFs were preserved, not staged or deleted. A credential-pattern scan also found credential-shaped PostgreSQL URI fixtures in the outgoing history (including a test URL using a clearly synthetic `ep-prod-123` host) and documentation examples; the scan did not establish these as live credentials. Before any public push, confirm/redact these fixtures and ensure sensitive evidence is excluded from the pushed history, not merely removed from the final tree. No history rewrite or commit was performed.
- **Automatic deployment risk:** project configuration previously confirmed `develop` is Vercel's development branch. Pushing `develop` can trigger Preview deployment. Preview protection and environment binding were not revalidated in this finalization pass; keep push blocked until the Preview effect is reviewed and proven not to receive operational credentials or run operational bootstrap/migrations. Do not change `master`, production, domain, or Coming Soon.
- All 13 UI/UX items remain **DEFERRED — BACKUP & RESTORE COMPLETION REQUIRED**. No provider access, permission, credential, test, deployment, commit, push, or resource cleanup was performed in this finalization pass.

### GitHub Actions worker preparation — 2026-12-19

- The existing Linux CLI worker now has an opt-in `--schedule` path that calls the persisted backup scheduler without HTTP dispatch, plus `--drain` to process queued jobs in the same run. `.github/workflows/backup-worker.yml` is prepared for the existing `develop` default branch and invokes the existing PostgreSQL 18.7.1 Linux package and backup engine on an ephemeral Ubuntu runner every 15 minutes. It maps only operational database, documents R2, backup R2, and existing encryption keyring secrets; no recovery-target credentials, `CRON_SECRET`, worker bearer, build/deploy credential, or new provider is used.
- This is **SOURCE PREPARED / CLOUD ACCEPTANCE BLOCKED**. Workflow was not pushed or run. The current local GitHub CLI authentication is invalid and `api.github.com` could not resolve in this execution; no GitHub settings or secrets were accessed. The repo remains owned by 9Alpha9 and is public. Before activation after Hafta ownership transfer: ensure default branch is `develop`, protect it from unreviewed workflow changes, add the listed minimum-scope secrets privately, and explicitly set GitHub Actions variables `RECOVERY_QUARANTINE_REQUIRED=false` and `RECOVERY_WRITE_FREEZE=false` only if those values match the current operational runtime. If the external quarantine-file gate is required, this runner fails closed and must not be enabled until that existing gate can be represented safely. Disable the existing Vercel worker dispatch (`BACKUP_WORKER_URL`) for the operational deployment before cloud acceptance so the Vercel function cannot claim jobs first; its scheduler can still enqueue, with persisted idempotency preventing duplicate jobs. Database leases remain the execution fence, but duplicate scheduler invocation alone is not evidence that GitHub processed a job.
- The workflow is not evidence of a completed cloud backup. Acceptance still requires an actual scheduled job completed and verified by the Actions worker, operational provenance, verified R2 artifact, and execution history. GitHub scheduled events can be delayed or disabled after prolonged repository inactivity; keep this as a no-cost best-effort worker, not an SLA-backed scheduler.

### GitHub repository ownership transfer — 2026-12-19

- Owner completed the transfer and confirmed the personal account is the intended Hafta owner. The GitHub connector confirms `haftafisioterapi/cln-haftateraphys`, default branch `develop`, public visibility, owner type **User** (personal account).
- Local `origin` now points to `https://github.com/haftafisioterapi/cln-haftateraphys.git`; this changed only `.git/config`. No fetch, commit, push, deployment, or workflow run occurred. Existing local changes, stash, artifacts, and history remain untouched. Before any push, complete the pending public-repository content review and Preview deployment safety review.

### Backup worker continuation — 2026-12-19

- **Current repository identity:** the GitHub Actions worker workflow is now prepared in the local `develop` worktree for `haftafisioterapi/cln-haftateraphys` (personal account, public repository). This supersedes the earlier sentence in “GitHub Actions worker preparation” saying the repository still belonged to 9Alpha9. The transfer did not move or publish this worktree's 15 local commits or 181 unstaged path changes.
- **Worker status remains BLOCKED:** `.github/workflows/backup-worker.yml` has not been pushed, run, or connected to repository secrets. Therefore there is no evidence yet of an Actions heartbeat, scheduled job execution, cloud worker completion, or cloud artifact verification. Existing manual/scheduled backup and restore PASS records remain preserved and are not repeated.
- Static review confirms the workflow calls the existing persisted scheduler and CLI worker, uses the existing PostgreSQL Linux package path, requests only `contents: read`, and does not pass recovery-target credentials or use `CRON_SECRET` as worker auth. The CLI invocation is now explicitly scoped to `BACKUP`, `VERIFY`, and `RETENTION`; it cannot claim `TEST_RESTORE` work. The same operation allowlist is checked in both candidate selection and the atomic claim update. The workflow intentionally fails closed unless `RECOVERY_QUARANTINE_REQUIRED` and `RECOVERY_WRITE_FREEZE` are explicitly set to `false`; persisted recovery quarantine/freeze records are still checked in the operational database by the application. Do not enable it until the repository's public-history/content review is complete, the `develop` workflow changes are protected, operational secrets are added through GitHub's private secret store, the scheduler/worker dispatch topology is reviewed so another worker cannot take the intended acceptance job first, and the active operational safety state is confirmed. No new secret value belongs in Git or Actions variables.
- **Local source validation:** `pnpm typecheck` and `git diff --check` passed after the CLI operation scope change. Regression cases were added to the existing queue test file for the allowlist and empty-list fail-closed behavior; tests were not run in this continuation. No build, provider call, backup, restore, migration, deployment, commit, or push was performed.
- **Next safe boundary:** source preparation can continue locally; cloud acceptance requires the owner's already-agreed commit/push authorization and private GitHub settings. The push would target `haftafisioterapi/cln-haftateraphys:develop` and may trigger the existing Vercel Preview deployment as well as GitHub workflows. Do not push until the documented public-repository and Preview-binding reviews are complete. The free Actions scheduled event is best-effort and is not an SLA.

### Public GitHub push review — 2026-12-19

- **Push is blocked by unpublished history.** The 15 local commits ahead of `origin/develop` include `scripts/tmp/auth.json` in commit `f8cafde`. A metadata-only inspection found a browser cookie value and a localStorage value in that historical file. It was deleted by a later local commit, but remains reachable in the outgoing commit history. No values were printed. The commit is currently local-only according to the local `origin/develop..develop` range; this finding does not establish that the credential was ever public. Do not push this history as-is. No session was revoked because the blob has not been published by this push and the actual credential validity is unknown.
- The same outgoing history includes temporary authentication/probe scripts, QA screenshots/PDFs, and internal implementation evidence. Current history also contains synthetic-looking credential-shaped database URLs in code/docs/tests. A value-pattern scan did not find a private-key PEM, common GitHub/AWS/Stripe token pattern, or changed `.env` file; this is not a full review of image/PDF contents or proof that all string fixtures are inert. Existing local artifacts/evidence were not deleted or modified.
- Current tree has 123 tracked modified paths and 58 untracked paths, none staged; the preserved stash remains. Publishing the present `develop` tip would send all 15 commits and their historical blobs even if current files are staged selectively. Preparing a clean publishable history therefore requires a separately approved Git-history reconciliation approach. Repository policy prohibits unapproved extra branches, force-pushes, and destructive history changes. No commit, branch, ref, push, or deployment was created in this review.
- A detached review worktree was created at `/private/tmp/hafta-public-review-20261219`, based directly on `origin/develop`. It contains the net source/config/test changes from local `develop` plus current untracked source and regression files, while keeping local-only artifacts, reports, `REMAINING-WORK.md` operational evidence, and the historical `scripts/tmp/auth.json` blob out of the candidate. The main `develop` tree and stash remained unchanged. Candidate `git diff --check` passed. At the initial review checkpoint the worktree had no commit and was detached; two approved local commits were added later as recorded below. The main worktree then had 123 tracked modifications and 58 untracked entries, with nothing staged.

### Local commit preparation — 2026-12-19

- Owner approved local commits only in the detached candidate. Two commits now exist on top of `origin/develop`: `78f61e0 fix(auth): strengthen Turnstile and MFA recovery flows` and `cd72897 feat(backup): add encrypted backup and guarded recovery`. They contain authentication/MFA and Backup & Recovery source respectively, including migrations and focused regression tests. They do not contain the unpublished `scripts/tmp/auth.json` history, local evidence additions, PDFs, screenshots, or operational `REMAINING-WORK.md` evidence. No remote branch was updated.
- Candidate history check: two outgoing commits; zero changed paths under local `artifacts/`, `docs/reports/`, `scripts/tmp/`, `auth.json`, or `docs/REMAINING-WORK.md`. Candidate `git diff --check` passes. The earlier `pnpm typecheck` passed on the same current source tree before committing; no test suite was rerun. The candidate still has 77 unstaged path entries outside the two commits, and the main worktree remains unchanged with 15 local commits ahead, 181 modified/untracked entries, and the recovery stash retained.
- A non-value-printing pattern scan of the 139 Backup & Recovery staged files found six credential-shaped URL matches: one error-redaction regex plus synthetic-looking test/local-runtime fixtures, no common private-key/GitHub/AWS/Stripe token patterns. These URLs contain no established live credential, but their fixture-only provenance should be confirmed before any public push. Therefore the commits are locally prepared, not cleared for publication. No commit was made to the main `develop` branch, and no push or deployment occurred.

### GitHub Actions secret scoping correction — 2026-12-19

- The backup worker job now references the GitHub Environment `hafta-backup-worker`; environment secrets can use the same existing `secrets.*` names as the workflow. No credential was added to GitHub and no cloud execution occurred. Configure the environment to allow only `develop`, with no manual reviewer gate so scheduled runs remain unattended; add minimum-scope operational secrets only after the workflow source is approved for publication. Do not use repository-wide secrets for this worker.

### Reviewed worker source published to develop — 2026-12-19

- Owner authorized publication. The reviewed commits were pushed fast-forward to `haftafisioterapi/cln-haftateraphys:develop`, initially ending at `5cc73f0709f7853caeeaccb605129921a2bb147b`; no force push, production ref update, secret upload, or manual deployment was performed. This includes the workflow's `hafta-backup-worker` environment binding.
- CI run `50439759827` failed during TypeScript validation because the candidate omitted five support files and had mismatched DatePicker props; tests/build were skipped. Added the backup skeleton variants, shared tooltip, backup validators, existing maintenance time helper, and changed backup history DatePicker calls to use its current `id` prop. Correction commit `3f09a23` was pushed fast-forward to `develop`. Detached worktree has no local `node_modules`, so local typecheck could not run; use the new CI run to validate the correction. No secrets, backup, migration, production deployment, or restore operation was run.
- CI run `50440399184` then passed typecheck but exposed two test defects: the worker test matched an obsolete Drizzle SQL projection, and the document-reference test mock omitted `neonConfig`. Corrected both; the two affected tests pass locally (20/20) using existing dependencies. Commit `56dfc56` was pushed fast-forward. Full CI run `50440725386` is currently in progress; cloud worker remains blocked until it completes, environment secrets are configured, and operational cloud execution is verified.
- Latest `develop` head is `56dfc56e7a0e86295648cf5c5ff8ed840300d6c6` (six fast-forward commits from the original remote head). GitHub CI run `50440725386` completed **SUCCESS**: typecheck, unit tests, production build, and lint all passed. Cloud worker acceptance remains **BLOCKED** until environment secrets and safe guard variables are configured, then one actual cloud scheduled job completes and verifies with operational provenance. No secret values are stored in the repository or GitHub yet.
- Read-only check of the configured source database returned `hafta-fisioterapi-db`, role `neondb_owner`, PostgreSQL `18.7 (fc890652)`; persisted recovery quarantine and write-freeze states were both `DISABLED` at check time. The workflow still fails closed until environment variables `RECOVERY_QUARANTINE_REQUIRED=false` and `RECOVERY_WRITE_FREEZE=false` are explicitly set. Database-side quarantine/freeze checks remain active; no operational data was modified. Owner can now add worker secrets and those two variables to the branch-restricted environment. Scheduled execution must still be observed and its resulting backup provenance/artifact verified before marking cloud worker PASS.
- GitHub scheduled runs `50443324237` and `50446528867` failed at `backup:verify-config` before scheduler dispatch. The latest available run showed `HAFTA_DATABASE_URL` and `HAFTA_DIRECT_DATABASE_URL` were present, while all documents R2, backup R2, and encryption keyring bindings were empty to the runner. PostgreSQL 18.7.1 binaries passed runtime verification. Owner subsequently reported entering all values; no subsequent scheduled invocation is available yet, so this does not establish whether the post-entry environment is correct. No backup job was dispatched or created by these failed runs. Wait for the next actual scheduled invocation; do not use manual workflow dispatch as schedule acceptance.
- Post-entry scheduled run `50450167281` confirmed both R2 configurations **PASS** for `haftafisio-documents` and `haftafisio-db-backups`, and all PostgreSQL 18.7 tools **PASS**. It stopped before dispatch because `HAFTA_DIRECT_DATABASE_URL` did not resolve to a valid unpooled TLS URL and the encryption keyring secret was invalid. Local private config was checked without printing values: `DIRECT_URL` is the populated, valid direct URL; `BACKUP_ENCRYPTION_KEY_ID=k1`; only `BACKUP_ENCRYPTION_KEY` is populated (no `BACKUP_ENCRYPTION_KEYS` JSON). Source database remains `hafta-fisioterapi-db`; no backup job was dispatched and no database/object data was changed. Correct only those two GitHub environment secrets and retry via the next scheduled run.
- Owner reports correcting `HAFTA_DIRECT_DATABASE_URL`, `HAFTA_BACKUP_ENCRYPTION_KEY_ID`, and `HAFTA_BACKUP_ENCRYPTION_KEYS`. As of 2026-12-19 06:01 UTC, no scheduled run after that correction is visible. Worker remains **BLOCKED / awaiting scheduled revalidation**; do not repeat configuration unless the next run identifies a new specific failure.
- Scheduled run `50452873827` (2026-12-19 06:11 UTC) still failed the same two validations. All relevant secret names are present to the runner; Documents R2, Backup R2, and PostgreSQL 18.7 tools pass. The direct URL secret value still fails the unpooled/TLS parser, and the encryption keyring still does not parse/match `k1`. The job stopped before scheduler dispatch; no backup was created. Correct only `HAFTA_DIRECT_DATABASE_URL` from the valid local `DIRECT_URL`, set key ID exactly `k1`, and encode `HAFTA_BACKUP_ENCRYPTION_KEYS` as a single-line JSON object with `k1` mapped to the existing base64 `BACKUP_ENCRYPTION_KEY` value. Latest run: https://github.com/haftafisioterapi/cln-haftateraphys/actions/runs/50452873827.
- Owner reports correcting the direct URL and `k1` keyring secrets again. As of 2026-12-19 06:23 UTC, no post-correction scheduled invocation is visible. Keep cloud acceptance pending; do not rerun manually or infer success from saved settings. Next nominal event is 13:30 WIB, subject to GitHub schedule delay.

### GitHub Actions backup worker — current blocker (2026-12-19)

- Verified failed run `50482689021` / job `155767985193` against the sanitized job log: 7/10 required checks passed. PostgreSQL 18.7 binaries and encryption keyring passed; `DIRECT_URL`, `BACKUP_BUCKET_ACCESS`, and `SOURCE_DOCUMENT_ACCESS` failed. The job exited before scheduling/queue processing, so this run created no backup.
- The existing `Hafta Backup Worker` workflow was paused with GitHub CLI after repeated failures. Its workflow file and database backup schedule were retained; the separate CI workflow remains active. Re-enable only after the configuration checks pass.
- A read-only run of `pnpm backup:verify-config` against the current private local environment confirmed both existing R2 credentials can list their intended buckets (`haftafisio-db-backups` and `haftafisio-documents`), and the PostgreSQL tools/keyring remain valid. It reports `DIRECT_URL` blocked. A sanitized environment-shape check found `DIRECT_URL` and `DATABASE_URL` are present but both point to a pooled endpoint; `DIRECT_DATABASE_URL` and `DATABASE_URL_UNPOOLED` are absent. This explains why the direct-connection check rejects the local fallback. Do not copy the pooled URL into the GitHub secret.
- GitHub logs confirm the expected secret names are present in the environment, and R2 bucket identity checks pass, but the two signed ListObjectsV2 requests fail. The verifier currently suppresses the provider HTTP status, so the log does not establish whether the GitHub values are stale/mismatched credentials, wrong key pairs, or insufficient token scope. Local R2 success shows the bucket endpoints and currently loaded local key pairs work; it does not prove GitHub's separately stored secret values match them.
- Required owner/provider step: in Neon Console, select Hafta → `hafta-db-documents` → branch `hafta-fisioterapi` → database `hafta-fisioterapi-db`, choose `neondb_owner`, disable pooled connection, and copy the TLS connection string. Save it privately as GitHub Environment secret `HAFTA_DIRECT_DATABASE_URL` for environment `hafta-backup-worker` (never paste it into chat/logs). In Cloudflare Dashboard → R2 → API Tokens, verify the existing `hafta-backup-worker` token is scoped to Object Read & Write on `haftafisio-db-backups`, and the existing `haftafisio-r2-production` token is scoped to Object Read & Write on `haftafisio-documents`; use each token's existing Access Key ID/Secret Access Key pair to replace only the corresponding GitHub environment secrets if those are the pairs used by the passing local config. Do not create tokens or rotate `k1`.
- After those values are saved, re-enable this one workflow and run a single directed verification. A configuration-only pass is not scheduler acceptance: acceptance still requires the due scheduled job to complete and verify from the operational database with no Mac worker. Cloud control-plane acceptance remains pending.

### GitHub Actions worker — controlled configuration runs (2026-12-19)

- The owner-provided update to `HAFTA_DIRECT_DATABASE_URL` is retained. Through GitHub CLI, four existing R2 key-pair secrets were replaced by STDIN from the mode-0600 local `.env`; no value was printed or passed as an argument. The configured bucket mapping was checked before writing. Both bucket access checks still failed on run `50492698661`.
- Diagnosis: both R2 configs use the same account ID. The local account ID matched the confirmed Cloudflare Hafta account, while GitHub’s account-ID values could not be read back. The two existing `HAFTA_*_R2_ACCOUNT_ID` environment secrets were synchronized to that verified account ID. The existing bucket-scoped token pairs were not created, rotated, or revoked.
- Controlled run `50492916265` then passed **10/10 mandatory config checks**, including TLS/unpooled URL format, both R2 ListObjectsV2 requests, keyring `k1`, and PostgreSQL 18.7 tools. It failed when the existing worker initialized its Neon serverless client: the GitHub `DATABASE_URL` secret is rejected as an invalid connection URL. The run logged `scheduler due=0 enqueued=0 skipped=0 missed=0`; therefore it did not process a scheduled backup or establish heartbeat/artifact acceptance. No backup was created.
- The existing local `.env` `DATABASE_URL` is accepted by the installed Neon client; the `DIRECT_URL` in the same file is pooled, which is why the owner’s separate direct GitHub secret is required. This does not prove the GitHub `HAFTA_DATABASE_URL` value matches the valid local operational URL. The worker workflow was paused again after the failed run; CI remains active. The backup schedule and recovery target were not modified.
- Environment variables `RECOVERY_QUARANTINE_REQUIRED=false` and `RECOVERY_WRITE_FREEZE=false` were set only on environment `hafta-backup-worker` after a read-only operational database query returned persisted quarantine and write-freeze `DISABLED`. Runtime still reads persisted guards and the workflow remains restricted to `BACKUP`, `VERIFY`, and `RETENTION` operations; no restore/cutover capability was enabled.
- **Remaining owner authorization required:** authorize synchronizing `HAFTA_DATABASE_URL` from the existing local operational `DATABASE_URL` through GitHub CLI STDIN, or provide/confirm the correct existing GitHub secret value privately. Do not alter `HAFTA_DIRECT_DATABASE_URL` or encryption keyring. Once authorized and updated, run the focused worker once; then wait for a genuinely due scheduled job and verify its completed artifact before calling cloud automation accepted. Current worker state: **BLOCKED / disabled**.

### GitHub Actions worker — owner-authorized database secret sync and cloud proof (2026-12-19)

- Owner authorized `HAFTA_DATABASE_URL` synchronization. Before updating it, a local read-only Neon client query verified strict URL formatting (no surrounding whitespace/quotes/newlines), PostgreSQL URL protocol, Neon hostname, `sslmode=require`, and exact identity `hafta-fisioterapi-db` / `neondb_owner`. The value was written only via GitHub CLI STDIN to environment `hafta-backup-worker`; no credential was printed. Existing `HAFTA_DIRECT_DATABASE_URL`, four R2 key-pair secrets, account IDs, and `k1` were retained.
- Controlled cloud workflow run `50494156754` succeeded. Its remote verifier reported **10/10 mandatory checks PASS**, including both R2 bucket LIST operations, direct URL format, keyring `k1`, and PostgreSQL 18.7 tools. The existing Neon worker initialized and queried the operational database, then scheduler returned `due=0 enqueued=0 skipped=0 missed=0`. The run made no backup and is not scheduled-backup acceptance.
- A read-only query confirmed cloud worker heartbeat recorded at `2026-12-19T13:40:16.266Z` (20:40 WIB). The enabled database schedule remains exactly one active `FULL_SYSTEM` / `DAILY` schedule, timezone `Asia/Jakarta`, hour `02`; `nextRunAt=2026-12-19T19:00:00Z` (20 Dec 2026, 02:00 WIB), with previous run unchanged. GitHub workflow remains active to process that real due event; workflow concurrency is the existing `cancel-in-progress: false` group. No schedule was created or adjusted.
- The local verifier now performs a bounded 8-second, read-only Neon client query of `current_database()` / `current_user` and passes the DATABASE_URL check only for the operational database and role. It rejects whitespace/quote/newline contamination and requires Neon TLS. Verification: local `pnpm backup:verify-config` reports database connection PASS, both R2 access PASS, and only local `DIRECT_URL` BLOCKED because local environment lacks an unpooled endpoint; `pnpm exec tsc --noEmit` passed. The verifier change is local and has not been pushed; the cloud run used the already-published workflow source. No GitHub Actions artifact or backup was produced in the successful run.
- Cloud worker acceptance remains **PARTIAL / awaiting scheduled backup**. At the next due event, verify a `SCHEDULED` job reaches `COMPLETED` / `VERIFIED`, heartbeat freshness, operational database provenance, manifest signature/checksum, and database artifact in `haftafisio-db-backups`. Do not claim PASS from the successful empty-queue run.

### Master completion status reconciliation — 2026-12-19 21:59 WIB

- No cloud configuration changed during this continuation. The successful empty-queue cloud run and database heartbeat remain the latest cloud evidence; the natural `FULL_SYSTEM` due event remains 20 Dec 2026 at 02:00 WIB. Cloud Backup Worker stays **PARTIAL** until its scheduled job and artifact are verified.
- Read-only Git snapshot: branch `develop`, `HEAD=097700f`, `origin/develop=56dfc56`, 15 local commits ahead and 6 behind; 123 tracked paths modified and 185 untracked paths; stash `codex-preserve-before-develop-reconciliation-20261219` remains. This current count supersedes earlier worktree counts in this log. No staging, deletion, history rewrite, commit, push, or deployment was performed. Existing evidence/artifacts were preserved.
- Recovery provider acceptance remains **PARTIAL/BLOCKED** for the already-recorded MFA snapshot mismatch, authenticated cross-role/document access, external writer/scheduler containment, provider fault injection, and actual cutover/rollback. Existing restore and guard-test PASS evidence is preserved; no restore or destructive test was repeated.
- Provider cleanup remains **BLOCKED** pending exact live dependency/token-consumer mapping and specific owner approval. No provider resource or credential was changed. Vercel CLI is unavailable in this execution; Vercel/Brevo/domain ownership statuses remain pending, with no dashboard reauthentication attempted.
- UI/UX backlog remains **DEFERRED** pending Backup & Restore acceptance and owner decisions. Final QA/Security Testing remains pending implementation and those decisions; no PDF or broad rerun was created.

### Recovery acceptance and Git reconciliation — 2026-12-19 21:11 WIB

- **MFA temporary target approval recorded, condition not yet met.** Owner permits only database `hafta-recovery-mfa` inside existing Hafta project `hafta-db-documents`, branch `hafta-recovery`; keep the populated `hafta-restore-db`. Do not create or restore into the temporary DB until the next natural scheduled backup is `COMPLETED` / `VERIFIED` and its encrypted snapshot is independently proven to contain the currently enrolled operational MFA factor. Then verify target DB strict emptiness, role/ACL isolation, session state, storage scope and absence of any write path to operational database/document bucket before restore. Reuse existing roles/tokens; if any extra credential/resource is needed, stop and request specific authorization. No MFA reset, DB creation, restore, or account mutation occurred in this check.
- **Natural backup due time unchanged:** 20 Dec 2026 02:00 WIB (`2026-12-19T19:00:00Z`). At 21:11 WIB on 19 Dec, the due event had not occurred. The last cloud run remains the successful empty-queue controlled run and is not scheduled-backup acceptance. No new run or backup was started.
- **Read-only Git fetch/reconciliation facts:** `develop=097700f098c780f3ba4129244d1f1df819c5d612`, `origin/develop=56dfc56e7a0e86295648cf5c5ff8ed840300d6c6`, common ancestor `79dd91d7ff4d200f258439d6cf328d751be7c058`; local side 15 commits, remote side 6. `git cherry` reports no patch-equivalent commits in either direction. The two sides change 263 vs 172 paths from the base, with 101 path overlaps; this is an overlap risk count, not a content-level conflict simulation. High-risk shared paths include backup/auth routes and components, `db/schema/backup.ts`, migration journal/snapshots, `lib/auth`, `lib/backup`, `lib/storage/r2.ts`, `package.json`/lockfile, and security/database docs.
- The six remote commits add/modify: auth/Turnstile/MFA (27 paths); encrypted backup/recovery and migration work (139); GitHub worker environment scoping (1); backup validation/UI dependencies (5); date-picker/tooltip API fixes (2); and worker-scope/database-mock tests (2). The 15 local-side commits span broad application/UI/auth changes, backup/recovery, migrations/tests/docs, and temporary QA probes; all patch IDs differ from the remote-side commits. Do not cherry-pick or merge by subject alone.
- **Worker workflow protection:** remote `origin/develop` contains `.github/workflows/backup-worker.yml`; local `develop` HEAD does not. A same-named untracked working-tree copy is byte-for-byte identical to the remote file. Preserve the remote workflow/environment mappings; do not publish a local tree that deletes or replaces it.
- **Public-history block verified:** the outgoing local history adds `scripts/tmp/auth.json` in `f8cafde` and deletes it in `2fda5cd`; prior protected review identified session-cookie and local-storage credential material in that historical blob. Its deletion from the final tree does not sanitize outgoing history. The local range also includes 40 `artifacts/`/PDF paths, while the remote-side range includes none. Because the repository is public, do not publish the 15-commit local ancestry or rewrite it without an approved recovery point and explicit strategy approval. No sensitive values were read or emitted in this analysis.
- **Safe reconciliation strategy (not executed):** build a reviewed candidate from current remote `develop`, then port only reviewed source changes from the local worktree in logical groups; retain the remote worker workflow verbatim, omit internal evidence/temporary probes/credential-bearing history, resolve the 101 overlapping paths with a 3-way content review, and run relevant quality/security checks. Before any history mutation, create and verify a private recovery bundle for local refs, stash and working-tree changes, then obtain approval for any temporary branch/worktree if required by repository policy. This is not approval to rewrite, merge, push, or deploy.
- Current local state and stash remain preserved; no index, branch, commit, ref, history, file, provider resource, or credential was changed by reconciliation analysis. Cleanup/provider status stays **BLOCKED**, the 13 UI/UX items stay **DEFERRED**, and final QA remains pending.

### Safe Git reconciliation candidate — 2026-12-19

- Created and verified a mode-0700 private recovery point at `/private/tmp/hafta-recovery-point-20261219`: all Git refs and stash in a verified bundle, initial and refreshed tracked-worktree patches, all 185 untracked files, the existing candidate patch/archive, candidate verifier patch, and SHA-256 manifest. Bundle verification, patch applicability checks, archive counts, and hashes passed. Main worktree, index, refs, and stash were not changed.
- Reused the existing detached candidate `/private/tmp/hafta-public-review-20261219` based exactly on `origin/develop` (`56dfc56e…`); no extra repository copy or branch was created. Six remote commits remain its base. The remote GitHub Backup Worker workflow is byte-identical to `origin/develop` (SHA-256 verified) and is preserved.
- Resolved the 101 overlapping paths by content comparison: candidate equals remote HEAD on all 101, and equals the current local worktree on 92. The nine local/candidate differences were reviewed: retained the remote versions for deferred UI/timeline work and the worker-scope regression test; no remote implementation was replaced. Ported only the local read-only operational `DATABASE_URL` verifier into the isolated candidate. It validates TLS and exact operational database/role using a bounded read-only query and emits no URL or provider error details. Candidate whitespace validation (`git diff --check`) passed.
- Scanned all candidate changed paths (90 before the verifier port) for high-confidence secret formats, private-key material, sensitive environment files, and internal evidence artifacts. No high-confidence secret, private auth file, or internal evidence artifact was present. Credential-shaped values are confined to the R2 test fixture and dummy-clinic seed data. `scripts/tmp/auth.json` is absent from candidate HEAD and the public remote ancestry; its session-cookie/local-storage credential material exists only in unpublished local history. Treat those historical session values as potentially sensitive and revoke the corresponding session if still active; do not publish local ancestry or the private recovery bundle. No credential values were emitted.
- The candidate remains **NOT READY TO COMMIT**: it currently has 57 tracked modifications (including the verifier port) and 34 untracked files that still need final scope/group review, generated/report/dummy-seed inclusion decisions, and relevant quality gates. Current enumeration of the untouched main worktree is 130 tracked modified paths and 185 untracked files; this supersedes the earlier 123-path count. The named stash remains preserved. No stage, commit, history rewrite, push, or deployment occurred.
- Cloud state was not touched. The natural Full System schedule remains 20 Dec 2026 02:00 WIB; the conditional `hafta-recovery-mfa` approval remains gated on that scheduled backup completing and proving the current MFA factor is present. No backup or restore was started. Provider cleanup remains **BLOCKED**; all 13 UI/UX backlog items remain **DEFERRED**.
