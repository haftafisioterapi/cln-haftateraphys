# Hafta — Backup & Disaster Recovery Implementation Report

| Field | Value |
| --- | --- |
| Date | 2026-12-12 |
| Branch | `develop` |
| Status | **IMPLEMENTED — PENDING PRODUCTION VERIFICATION** |
| Production ready | **No** — worker, backup bucket, encryption key, PostgreSQL client tools, and isolated restore target are not provisioned in this environment |
| Migration | `db/migrations/0039_mighty_slapstick.sql` (applied to configured Neon development database) |

## 1. Executive summary

### Objective

Integrasikan pengelolaan backup database, dokumen, jadwal, integritas, retensi, dan
pemulihan ke dashboard Superadmin Hafta tanpa membuka dashboard Neon/R2 untuk
operasi harian.

### Implemented

- Halaman **Backup & Recovery** (`/dashboard/backup-recovery`) dengan 5 tab:
  Overview, Riwayat Backup, Jadwal Backup, Pemulihan, Log Aktivitas.
- Persistent backup job queue di PostgreSQL dengan state machine, idempotency,
  lease/heartbeat, stale-job recovery, retry/backoff, cancellation, dan cleanup.
- Worker CLI + HTTP worker endpoint + cron scheduler endpoint.
- Database logical backup (`pg_dump` custom format), document object backup,
  full-system manifest, AES-256-GCM envelope encryption, SHA-256 checksums,
  HMAC-SHA256 manifest signature.
- Backup history, details, filters, verification, short-lived encrypted download,
  guarded deletion, retention policy, isolated test-restore workflow, production
  recovery request/approval (no automatic cutover).
- RBAC `backup:*` (SUPER_ADMIN only), server-side authorization on every action,
  rate limiting, session-age gate, audit events, in-app notifications, sanitized
  errors.
- Emergency offline scripts: `backup:catalog`, `backup:restore`.

### Not verified / blocked

- No actual `pg_dump`/`pg_restore` execution in this environment: PostgreSQL
  client tools are not installed and `DIRECT_URL` is not configured.
- No backup bucket credentials (`BACKUP_R2_*`) and no encryption key are set.
- No worker deployment (dedicated host) or scheduler cron configured.
- No isolated Neon branch URL (`BACKUP_TEST_DATABASE_URL`) for a real restore drill.
- Neon Point-in-Time Recovery is not integrated; plan/API capability was not
  available for audit in this environment.
- Therefore RPO/RTO are **targets**, not measured results.

## 2. Architecture

```text
Superadmin browser
   │ server action (RBAC + Zod + rate limit)
   ▼
Next.js app ──► backup_jobs / events / restores / schedules (Neon PostgreSQL)
   │                    │
   │ dispatch (bearer)  │ lease + idempotency
   ▼                    ▼
Dedicated worker (pg_dump/pg_restore, Node crypto)
   │
   ├── PostgreSQL direct connection (PGPASSFILE, no argv secret)
   ├── document source bucket (read-only credential, separate)
   └── haftafisio-backups (dedicated credential)
         ├── database/YYYY/MM/DD/backup-{ref}.dump.enc
         ├── documents/YYYY/MM/DD/{ref}/objects/{sha256(sourceKey)}.enc
         ├── full-system/...
         └── manifests/YYYY/MM/DD/manifest-{ref}.json.enc
```

### Backup flow

1. Superadmin submit → idempotent `backup_jobs` row (`QUEUED`) → 202-style response
   with job id; browser may close.
2. Worker atomically claims job (`PROCESSING`), owns a 300-second lease, heartbeats.
3. Database: `pg_dump --format=custom --compress=9 --no-password` to temp file.
4. Encrypt temp file to `.enc` (AES-256-GCM, random nonce, header as AAD).
5. Upload encrypted archive (single PUT ≤8 MiB, multipart above 8 MiB).
6. Documents: list source objects, stream each to temp, SHA-256, encrypt, upload,
   build inventory. Keys are opaque SHA-256 of the source key.
7. Full-system: after both, check every active `patient_documents.storage_key`
   exists in the inventory.
8. Encrypt + upload signed manifest.
9. Verify: download encrypted archive, verify checksum, decrypt, SHA-256, run
   `pg_restore --list`, verify every document object by decrypt + checksum.
10. Only after all checks pass: `VERIFYING → COMPLETED`, `verification_status =
    VERIFIED`. Any failure is `FAILED` (or bounded retry) and is surfaced.

### Encryption

- Master key: `BACKUP_ENCRYPTION_KEY` (base64 32 bytes) + key id.
- Rotation: `BACKUP_ENCRYPTION_KEYS` JSON keyring; old keys must remain until old
  archives expire.
- Subkeys derived with HKDF-SHA256 (`aes-256-gcm`, `manifest-hmac-sha256`).
- Envelope: magic `HFBK0001` | header length | JSON header | ciphertext | 16-byte
  GCM tag. Header authenticated as AAD. No custom cipher.

### Scheduler

- Schedule persisted in `backup_schedules`, timezone `Asia/Jakarta`, next run in UTC.
- Idempotency key `schedule:{scheduleId}:{scheduledFor}` prevents duplicate jobs.
- Active backup for the same type skips enqueueing (concurrency protection).
- Missed schedule >1 hour emits an operator notification and enqueues one job.
- Stale worker leases are released/failed.
- Default schedules are seeded **disabled**; activation requires explicit
  acknowledgement in the UI.

## 3. Files

### Created

- `db/schema/backup.ts`
- `db/migrations/0039_mighty_slapstick.sql` (+ snapshot/journal)
- `lib/backup/config.ts`, `crypto.ts`, `manifest.ts`, `state.ts`, `jobs.ts`,
  `errors.ts`, `postgres.ts`, `storage.ts`, `documents.ts`, `worker.ts`,
  `scheduler.ts`, `retention.ts`, `readiness.ts`, `restore.ts`, `dispatch.ts`,
  `notifications.ts`, `audit.ts`
- `lib/validators/backup.ts`
- `server/queries/backup.ts`
- `server/actions/backup.ts`
- `app/dashboard/backup-recovery/page.tsx`, `loading.tsx`
- `app/api/backup/worker/route.ts`
- `app/api/cron/backup-scheduler/route.ts`
- `components/dashboard/backup/*` (console, overview, history, schedule, recovery,
  activity, create dialog, details dialog, badges, formatting, types)
- `scripts/backup/worker.ts`, `verify-config.ts`, `catalog.ts`, `restore.ts`
- `tests/backup/state.test.ts`, `crypto-manifest.test.ts`,
  `readiness-retention.test.ts`, `scheduler.test.ts`, `security.test.ts`
- `tests/e2e/backup-recovery-visual.spec.ts`
- `docs/reports/backup-disaster-recovery/*`

### Modified

- `db/schema/index.ts`
- `lib/permissions/constants.ts`, `roles.ts`, `dashboard-routes.ts`,
  `dashboard-navigation.ts`
- `lib/storage/r2.ts` (multipart file PUT + presigned GET; no duplicate service)
- `components/dashboard/skeletons/route-skeletons.tsx`
- `package.json` (backup scripts; no new runtime dependency)
- `.env.example`
- `docs/PERMISSIONS.md`, `docs/DATABASE.md`, `docs/SECURITY.md`,
  `docs/ROUTE-AND-NAVIGATION.md`, `docs/REMAINING-WORK.md`,
  `docs/pages/05-DASHBOARD-SUPER-ADMIN.md`

### Removed

- None.

## 4. Database

Migration adds `backup_jobs`, `backup_job_events`, `backup_verifications`,
`backup_schedules`, `backup_restores`, enums, indexes. Seed inserts three disabled
default schedules.

Safety:

- additive only; no existing table altered or deleted;
- applied to the configured development database;
- clinical records are never hard-deleted by backup retention.

## 5. Configuration added

`DIRECT_URL`, `BACKUP_R2_ACCOUNT_ID`, `BACKUP_R2_ACCESS_KEY_ID`,
`BACKUP_R2_SECRET_ACCESS_KEY`, `BACKUP_R2_BUCKET_NAME`, `BACKUP_R2_ENDPOINT`,
`BACKUP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY_ID`, `BACKUP_ENCRYPTION_KEYS`,
`BACKUP_WORKER_URL`, `BACKUP_WORKER_AUTH_SECRET`,
`BACKUP_TEST_RESTORE_ENABLED`, `BACKUP_TEST_DATABASE_URL`, `APP_VERSION`,
`BACKUP_MIGRATION_VERSION`.

No new npm dependency was added.

## 6. Verification executed

| Gate | Command | Result |
| --- | --- | --- |
| Type checking | `pnpm typecheck` | PASS (exit 0) |
| Linting | `pnpm lint` | PASS (exit 0) |
| Unit/integration tests | `pnpm test` | PASS — 28 files, 237 tests |
| Production build | `pnpm build` | PASS (exit 0) |
| Migration | `pnpm db:migrate` | Applied successfully |
| Schema smoke query | `pnpm exec tsx ...` | 5 backup tables + 3 disabled schedules |
| Worker failure path | synthetic job processed | FAILED / `CONFIG_MISSING` (no fake success), then cleaned |
| Browser visual/overflow | Playwright superadmin spec | PASS — 2 passed, 1 skipped; 7 viewport widths |
| Infrastructure readiness | `pnpm backup:verify-config` | 2/8 PASS; backup infra BLOCKED (expected) |
| Console/hydration errors | not captured as a gate | NOT TESTED |
| Axe/WCAG automated scan | not run | NOT TESTED |

Evidence: `evidence/test-results/`, `evidence/screenshots/`.

## 7. Decisions

1. **Route** uses `/dashboard/backup-recovery`, not `/dashboard/superadmin/...`,
   because this repository has no `/dashboard/superadmin` layout and the existing
   convention is flat SUPER_ADMIN governance routes.
2. **PostgreSQL queue**, not a second queue service. Leases + CAS updates provide
   concurrency safety without new infrastructure.
3. **No in-process long backup** in Next.js. Vercel/serverless functions are not
   suitable for hour-long dumps; a dedicated worker is required.
4. **No automatic production recovery.** Only request/approval readiness is
   implemented; cutover remains a human runbook operation.
5. **Documents-only backup is many encrypted objects**, not a fake single archive.
   Download is offered only for a single database archive.
6. **Readiness is evidence-based.** Without a verified backup, storage, keys,
   worker/scheduler heartbeat, and recent successful test restore, the UI shows
   Unknown/Warning/Critical.

## 8. Working tree note

During the final verification window, unrelated untracked files under
`components/dashboard/superadmin/` (a parallel Superadmin dashboard change, not
part of this backup work) were mid-edit and caused a transient Turbopack parse
error. They were left untouched. The backup changeset itself built successfully
immediately before that (`evidence/test-results/build.txt`, exit 0); re-run
`pnpm build` after the parallel change is complete.

## 9. Outstanding blockers

See `acceptance-criteria.md` and `recovery-runbook.md`. Highest priority:

1. Provision `haftafisio-backups` + dedicated credentials and encryption keyring.
2. Provision unpooled `DIRECT_URL` and PostgreSQL client tools on worker.
3. Deploy worker + scheduler (external cron), verify heartbeat.
4. Provision isolated Neon branch and run a real restore drill; measure RPO/RTO.
5. Add off-site copy + bucket lock, audit immutability evidence, axe/keyboard test.

## 10. Phase 7.3 synthetic provider execution — 2026-12-18

The actual provider run completed a fresh signed/encrypted Full System backup,
offline-reader verification, official application-ready restore, and recovery
state reconciliation into the owner-approved isolated Neon/R2 targets. The
backup reference is `BKP-20261218-M6K8DY`; restore ID is
`a1bd5ef0-5663-45ca-b871-7209d5b30dff`. The target remains in persistent
quarantine, generation 3. Restore-to-verified-marker took 18.568 seconds; full
RTO was not measured because release/cutover did not occur. Recovery point was
3.68 minutes old during independent readback and must be rechecked at release.

R2 v2 authentication, invalid-signature rejection, target-bucket scoping,
synthetic PUT/GET/HEAD/LIST, and probe cleanup passed. The offline-reader
credential independently verified the signed manifest, encrypted/decrypted
archive hashes, 31-table PostgreSQL archive, and five document artifacts.
Manifest provenance records migration `0040_revoke_approved_recovery`, package
identity `0.1.0`, unavailable commit, unknown source-tree state, and
`crossStoreAtomic=false`.

Provider acceptance remains **NO-GO**: direct SQL/external scheduler/runtime
containment is unproven; authenticated emergency browser/release, actual
cutover and rollback, stale emergency exception, Turnstile Siteverify, and
authorized Brevo delivery were not run. Quarantine and disabled restore flags
were preserved. See the Phase 7.3 execution addendum in `docs/REMAINING-WORK.md`
and sanitized evidence JSON for stage-level results. Owner accepted the residual
Neon ADMIN OPTION risk for this isolated synthetic run only; the membership
remains present and is not production-approved.
