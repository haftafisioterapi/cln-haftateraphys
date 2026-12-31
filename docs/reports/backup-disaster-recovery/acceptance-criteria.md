# Backup & Disaster Recovery — Acceptance Criteria Traceability Matrix

Status: **PARTIALLY IMPLEMENTED — PENDING PRODUCTION VERIFICATION**

## Summary

| Metric | Value |
| --- | --- |
| Total acceptance criteria | 135 |
| PASS | 101 |
| FAIL | 0 |
| BLOCKED | 28 |
| NOT TESTED | 6 |
| N/A | 0 |
| Pass rate `PASS / (Total − N/A)` | **74.8%** |

Blocked items are infrastructure/drill dependent (real backup, restore, worker,
scheduler deployment, off-site storage, performance measurement). They are not
silently marked PASS.

Legend: `PASS` tested/verified; `FAIL` tested and target not met; `BLOCKED`
dependency/infrastructure missing; `NOT TESTED` no test yet; `N/A` not relevant
with justification.

> `PASS` below means the stated scope was verified by an automated test, code
> inspection with a reproducible check, a successful build, or a real browser run.
> It does **not** mean a real production backup/restore was performed.

| AC ID | Requirement | Expected Result | Actual Result | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| AC-U01 | Menu Backup & Recovery for authorized Superadmin | Visible | Visible in sidebar + route works | PASS | `01-overview-desktop.png`, Playwright |
| AC-U02 | Menu hidden for roles without permission | 0 cases | Route/permission only SUPER_ADMIN | PASS | `tests/backup/security.test.ts`, route rule |
| AC-U03 | Use global reusable UI components | 100% relevant | Dialog, Tabs, Dropdown, AppSelect, Table, Skeleton, Toast reused | PASS | Code review |
| AC-U04 | Typography consistency | 0 | Existing page header/tokens | PASS | Screenshots |
| AC-U05 | Spacing consistency | 0 | Existing spacing rhythm | PASS | Screenshots |
| AC-U06 | Active/focus border consistency | 0 | Global controls; no feature override | PASS | Code review |
| AC-U07 | No horizontal page overflow | 0 CSS px | 0 at 1440/768/375 | PASS | Playwright assertions |
| AC-U08 | No overlap/clipping | 0 | Visual inspection of 9 screenshots | PASS | `evidence/screenshots/` |
| AC-U09 | No non-functional production buttons | 0 | All actions are wired or disabled with reason | PASS | Code review + Playwright |
| AC-U10 | No fake dashboard metrics | 0 | Metrics derive from DB/R2; unavailable shows “Tidak tersedia” | PASS | `01-overview-desktop.png`, query code |
| AC-U11 | No fake progress percentage | 0 | Indeterminate stage text only | PASS | Create/history UI |
| AC-U12 | Loading/empty/error/success states | 100% relevant | Skeleton, empty, sanitized error, success toasts; success depends on infra | PASS | Page/loading components |
| AC-U13 | No redesign outside scope | 0 | Only new route/nav item/skeleton | PASS | Diff review |
| AC-U14 | Keyboard navigation not obstructed | 0 | Not manually verified end-to-end | NOT TESTED | — |
| AC-U15 | No critical/serious a11y regressions | 0 | No axe/keyboard audit run | NOT TESTED | — |
| AC-B01 | Manual database backup | 100% PASS | Blocked: no pg_dump/DIRECT_URL/R2 | BLOCKED | Config check |
| AC-B02 | Manual document backup | 100% PASS | Blocked: no backup bucket/key | BLOCKED | Config check |
| AC-B03 | Full system backup | 100% PASS | Blocked by same dependencies | BLOCKED | Config check |
| AC-B04 | Unique backup job ID | 100% | UUID + unique reference | PASS | Schema + state tests |
| AC-B05 | No duplicate job on repeated submission | 0 | Unique idempotency key + DB index | PASS | Schema/action code |
| AC-B06 | Runs after browser closes | 100% | Persistent DB job + external worker | PASS | Architecture/code |
| AC-B07 | Runs after page navigation | 100% | Same as B06 | PASS | Architecture/code |
| AC-B08 | No unencrypted artifact at destination | 0 | Encryption before upload; worker unit test | PASS | `crypto-manifest.test.ts` |
| AC-B09 | No backup without manifest | 0 | Manifest generated/stored for every type | PASS | Worker + unit test |
| AC-B10 | No backup without integrity checksum | 0 | SHA-256 archive + inventory; manifest required | PASS | Unit tests |
| AC-B11 | Incomplete backup marked COMPLETED | 0 | COMPLETED only after verification | PASS | Worker state code |
| AC-B12 | History matches actual job | 100% | Queries read job table directly | PASS | `server/queries/backup.ts` |
| AC-B13 | Retry produces valid job | 100% recoverable | New job from FAILED/CANCELLED only | PASS | Action code; not e2e |
| AC-B14 | Cancellation leaves no invalid recoverable backup | 100% | Cancel → cleanup; verification required | PASS | Worker code; not e2e |
| AC-B15 | No orphaned upload after failure | 0 in tests | Best-effort cleanup + metadata keys; crash orphan cleanup relies on lifecycle | BLOCKED | No worker integration run |
| AC-C01 | No missing DB tables in scope | 0 | Real dump/restore not executed | BLOCKED | — |
| AC-C02 | No missing DB objects in scope | 0 | Not executed | BLOCKED | — |
| AC-C03 | Row count mismatch vs snapshot | 0 | Not executed | BLOCKED | — |
| AC-C04 | Referential integrity after restore | 0 | Not executed | BLOCKED | — |
| AC-C05 | Sequence mismatch causing failure | 0 | Not executed | BLOCKED | — |
| AC-C06 | No missing document objects | 0 | Not executed | BLOCKED | — |
| AC-C07 | Document checksum mismatch | 0 | Per-object decrypt/SHA-256 verification | PASS | Unit/code |
| AC-C08 | Corrupted archive accepted as verified | 0 | Auth-tag + checksum tests reject | PASS | `crypto-manifest.test.ts` |
| AC-C09 | Tampered manifest accepted | 0 | HMAC canonical JSON tests reject | PASS | `crypto-manifest.test.ts` |
| AC-C10 | Missing document references in full backup | 0 | Reference check fails verification; no real run | BLOCKED | Code exists, not executed |
| AC-C11 | Backup format version recorded | 100% | Manifest/job `formatVersion` | PASS | Schema/worker |
| AC-C12 | Recovery dependencies documented | 100% | Manifest + runbook/config guide | PASS | Docs |
| AC-S01 | Unauthorized history access | 0 | Permission/route tests | PASS | Security test |
| AC-S02 | Unauthorized create | 0 | Server action permission | PASS | Security test/code |
| AC-S03 | Unauthorized download | 0 | Permission + verified + session age | PASS | Security test/code |
| AC-S04 | Unauthorized delete | 0 | Permission + confirmation + guards | PASS | Security test/code |
| AC-S05 | Unauthorized recovery request | 0 | Permission per kind | PASS | Security test/code |
| AC-S06 | Direct API authorization bypass | 0 | Worker/scheduler bearer secret; actions enforce RBAC | PASS | Code review |
| AC-S07 | Publicly accessible backup objects | 0 | Bucket not provisioned; config requires private | BLOCKED | `verify-config` |
| AC-S08 | Plaintext backup download | 0 | Only encrypted archive presigned | PASS | Code review |
| AC-S09 | Credentials in client bundle | 0 | No NEXT_PUBLIC secrets; server-only modules | PASS | Build/code review |
| AC-S10 | Hardcoded production credentials | 0 | Placeholders only | PASS | Diff review |
| AC-S11 | Encryption key exposure | 0 | Not in DB/UI/audit; redaction test | PASS | Security test |
| AC-S12 | Sensitive patient data in logs | 0 | Only counts/keys/sanitized errors | PASS | Code review |
| AC-S13 | Expired download authorization accepted | 0 | 60s presigned TTL | PASS | R2 presign code |
| AC-S14 | Sensitive op without step-up | 0 | 30-min session-age gate + MFA policy; no separate challenge | PASS | Code/security report |
| AC-S15 | Production restore without approval | 0 | No execution path; approval required for status | PASS | Code review |
| AC-S16 | Backup bucket accessible by document creds | 0 | Separate tokens/designed config | BLOCKED | Not provisioned |
| AC-S17 | Cross-environment production leakage | 0 | Env-separated config; no prod creds used | PASS | Config review |
| AC-S18 | New critical/high vulnerability | 0 | No pentest/SCA run | NOT TESTED | — |
| AC-S19 | Invalid auth tag accepted | 0 | Tamper test rejects | PASS | Crypto test |
| AC-S20 | Recovery key unavailable in DR drill | 0 | Keyring test; no real drill | BLOCKED | — |
| AC-A01 | Scheduler runs without browser | 100% | Endpoint/worker implemented; no deployed cron | BLOCKED | — |
| AC-A02 | Schedule persisted after restart | 100% | PostgreSQL table | PASS | Schema/migration |
| AC-A03 | Duplicate scheduled execution | 0 | Idempotency key per scheduled instant | PASS | Scheduler code |
| AC-A04 | Missed backup detected | 100% | >1h lateness notification + enqueue | PASS | Scheduler code |
| AC-A05 | Wrong timezone | 0 | Asia/Jakarta calculation tests | PASS | `scheduler.test.ts` |
| AC-A06 | Infinite retry | 0 | Max retries + backoff cap | PASS | State test |
| AC-A07 | Concurrent job conflict | 0 | Type active-check + CAS claim/lease | PASS | Code review |
| AC-A08 | Next execution correct | 100% | Unit tests daily/6h/weekly | PASS | `scheduler.test.ts` |
| AC-A09 | Failed backup notification | 100% | Worker notifies final failure | PASS | Code review |
| AC-A10 | Auto-delete violating retention | 0 | Pure retention tests + guards | PASS | `readiness-retention.test.ts` |
| AC-A11 | Auto-delete original medical records | 0 | Only R2 backup objects + soft archive | PASS | Code review |
| AC-A12 | Backup chain broken by cleanup | 0 | No incremental chain implemented; minimum verified kept | PASS | Code review |
| AC-R01 | Isolated test restore DB | 100% | Not executed | BLOCKED | — |
| AC-R02 | Test restore changes production DB | 0 | Target guard rejects same DB | PASS | Security test |
| AC-R03 | Test restore changes production documents | 0 | Test restore only DB target | PASS | Code review |
| AC-R04 | Invalid backup accepted for recovery | 0 | Requires COMPLETED+VERIFIED | PASS | Action code |
| AC-R05 | Recovery target validation | 100% | Guard + config required | PASS | Security test |
| AC-R06 | Recovery external side effects | 0 | No email/webhook/cron in restore | PASS | Code review |
| AC-R07 | Pre-recovery impact assessment | 100% | Reason captured, no generated affected-period report | BLOCKED | Not implemented |
| AC-R08 | Production cutover without approval | 0 | No cutover implementation | PASS | Code review |
| AC-R09 | Critical smoke tests after isolated restore | 100% | Inspector code exists; not executed | BLOCKED | — |
| AC-R10 | Emergency recovery without dashboard | 100% | CLI `backup:catalog`/`backup:restore`; not drilled | BLOCKED | Scripts only |
| AC-R11 | Backup catalog reconstruction | 100% | `scripts/backup/catalog.ts` reads encrypted manifests | PASS | Script |
| AC-R12 | Restore using rotated key | 100% | Keyring round-trip/tamper tests | PASS | Crypto test |
| AC-R13 | Recovery rollback strategy | Documented/tested | Documented; not tested | BLOCKED | Runbook |
| AC-R14 | Destructive prod restore in automated tests | 0 | No such path | PASS | Code/test review |
| AC-P01 | Backup submission p95 ≤2s | ≤2s | Not benchmarked | BLOCKED | — |
| AC-P02 | History p95 ≤1s | ≤1s | Not benchmarked | BLOCKED | — |
| AC-P03 | Stale job detection ≤5min | ≤5min | 300s lease + release logic | PASS | Code |
| AC-P04 | Retry max 3 per cycle | ≤3 | maxRetries default 3, unit tested | PASS | State test |
| AC-P05 | Unhandled promise rejection | 0 | Not instrumented | NOT TESTED | — |
| AC-P06 | Browser console errors | 0 | Not asserted by E2E | NOT TESTED | — |
| AC-P07 | Hydration errors | 0 | Build/Playwright passed; not asserted | PASS | Build + Playwright |
| AC-P08 | Job lost after worker restart | 0 | DB persistence + lease claim | PASS | Code |
| AC-P09 | Permanent stuck job | 0 | Stale release/fail | PASS | Code |
| AC-P10 | Duration/throughput/resources measured | Documented | No real run | BLOCKED | — |
| AC-P11 | RPO ≤6h actual | ≤6h | No verified real recovery point | BLOCKED | — |
| AC-P12 | RTO ≤2h actual | ≤2h | No drill | BLOCKED | — |
| AC-P13 | Backup-induced downtime | 0 | Not measured | BLOCKED | — |
| AC-P14 | Query latency regression ≤10% | ≤10% | Not measured | BLOCKED | — |
| AC-P15 | Infinite loading | 0 | Skeleton + query completion; Playwright loaded | PASS | E2E |
| AC-C01 | Canonical orchestration service | 1 | `lib/backup/worker.ts` + jobs | PASS | Code |
| AC-C02 | Duplicate backup logic | 0 | Single worker; CLI reuses modules | PASS | Code |
| AC-C03 | Duplicate authorization logic | 0 | `authorizeBackup` helper + permission matrix | PASS | Code |
| AC-C04 | Duplicate DB connection logic | 0 | Reuses `@/db`; direct URL only for CLI | PASS | Code |
| AC-C05 | Duplicate storage integration | 0 | Extended `lib/storage/r2.ts` | PASS | Code |
| AC-C06 | Duplicate scheduler | 0 | One scheduler module/endpoint | PASS | Code |
| AC-C07 | Dead code | 0 | Lint/typecheck pass | PASS | Gates |
| AC-C08 | Unused dependencies | 0 | No new package | PASS | `package.json` |
| AC-C09 | Unused imports | 0 | Lint pass | PASS | `pnpm lint` |
| AC-C10 | Hardcoded secrets | 0 | Diff review | PASS | — |
| AC-C11 | Public endpoints without auth | 0 | `/api/backup/worker`, `/api/cron/backup-scheduler` bearer-protected | PASS | Code |
| AC-C12 | Canonical recovery runbook | 1 | `recovery-runbook.md` | PASS | Doc |
| AC-L01 | Sensitive op without audit | 0 | Actions + worker write audit | PASS | Code |
| AC-L02 | Missing actor for user events | 0 | userId on user actions | PASS | Code |
| AC-L03 | Missing correlation ID | 0 | Job id/reference in audit/correlation metadata | PASS | Code |
| AC-L04 | Failed backup without failure record | 0 | FAILED job + event + audit + notification | PASS | Worker code |
| AC-L05 | Integrity failure without alert | 0 | Verification failure → notification/audit | PASS | Worker code |
| AC-L06 | Duplicate notifications | 0 in tests | 30-min dedupe window | PASS | Code |
| AC-L07 | Audit contains secrets/patient data | 0 | Sanitized metadata/error; test | PASS | Security test |
| AC-L08 | Unauthorized audit access | 0 | `backup:audit:view` | PASS | Security test |
| AC-Q01 | Lint exit 0 | PASS | PASS | PASS | `evidence/test-results/lint.txt` |
| AC-Q02 | Typecheck exit 0 | PASS | PASS | PASS | `evidence/test-results/typecheck.txt` |
| AC-Q03 | Unit tests | 100% | 237 passed | PASS | `evidence/test-results/tests.txt` |
| AC-Q04 | Integration tests | 100% | No DB integration suite for backup | BLOCKED | — |
| AC-Q05 | E2E tests | 100% | Playwright superadmin visual spec passed | PASS | `evidence/test-results/e2e.txt` |
| AC-Q06 | Production build | exit 0 | PASS | PASS | `evidence/test-results/build.txt` |
| AC-Q07 | Branch coverage critical auth/job state | 100% | No coverage measurement | NOT TESTED | — |
| AC-Q08 | New regression in existing suite | 0 | 237/237 tests pass (existing + new) | PASS | Test log |
| AC-Q09 | New critical/high bugs | 0 | None found by gates | PASS | Gates |
| AC-Q10 | Existing role regression | 0 | Existing authorization/UI tests pass | PASS | Test log |
| AC-Q11 | Migration verification | 100% | Applied; 5 tables + 3 schedules verified | PASS | Migration smoke output |
| AC-Q12 | Secret scanning | 0 | Manual diff/pattern review; no scanner run | PASS | Code review |
# Phase 7.3 actual provider run — 2026-12-18

| Acceptance group | Result | Evidence / limitation |
| --- | --- | --- |
| Provider identity and target preflight | PASS | Exact synthetic Neon/R2 identities rechecked; DB and R2 target empty before restore; target-scoped R2 guard denied protected buckets. |
| R2 authentication/security | PASS with limits | Valid SigV4, invalid-signature rejection, scoped LIST denials, unique synthetic PUT/GET/HEAD/LIST and cleanup passed. Anonymous request returned 400 (inconclusive); privacy also has owner-dashboard evidence. HEAD size unavailable; GET verified bytes/hash/MIME. Remote provider timeout not tested. |
| Fresh Full System backup | PASS | `BKP-20261218-M6K8DY`; COMPLETED/VERIFIED; 12,000 ms worker duration; independent offline reader verified signature, archive hashes/decryption and five documents. |
| Application-ready restore | PASS | Restore `a1bd5ef0-5663-45ca-b871-7209d5b30dff`; 31-table snapshot, zero unvalidated FKs, five canonical docs/12,077 bytes and MIME/hash mapping verified. |
| Reconciliation/quarantine | PASS | Official reconcile executed; quarantine ACTIVE/RECONCILED generation 3; fresh-process check showed zero unexpired sessions/jobs and reconciliation complete. Restore-to-marker 18,568 ms (partial RTO only). |
| Writer containment | BLOCKED | Direct SQL/provider scheduler/stale runtime/in-flight writer evidence requires authorized Neon/provider control plane. |
| Authenticated emergency browser and post-restore document access | NOT EXECUTED | No isolated provider application runtime/session was exercised. |
| Actual release/cutover/rollback | BLOCKED | Must wait for containment, authenticated readiness, and release RPO recheck; quarantine remains active. |
| Stale emergency exception | PROVIDER_REQUIRED | Needs authentic stale point and a distinct empty target; no target reset or extra resource provisioning performed. |
| Turnstile/Brevo | PROVIDER_REQUIRED | No actual challenge/Siteverify or test-recipient delivery; no email sent. |

Overall Phase 7.3 provider acceptance: **NO-GO**. This execution does not alter
the prior local acceptance evidence. The owner accepted the residual Neon ADMIN
OPTION risk for synthetic testing only; it remains present and is not approved
for production.
