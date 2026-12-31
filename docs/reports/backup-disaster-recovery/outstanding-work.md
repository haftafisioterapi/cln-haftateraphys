# Backup & Disaster Recovery — Outstanding Work

Urgency classification: `P0` production blocker, `P1` high, `P2` medium,
`P3` low, `P4` nice to have.

| ID | Priority | Title | Root cause | Impact | Recommended solution | Dependencies | Unmet AC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BDR-001 | P0 | Backup infrastructure not provisioned | No `BACKUP_R2_*`, encryption key, or dedicated bucket in this environment | No real backup can run; UI correctly shows Unknown/config warning | Provision private bucket, dedicated token, keyring in secret manager; run `pnpm backup:verify-config` | Cloudflare account owner; secret manager | B01–B03, S07, S16, S20 |
| BDR-002 | P0 | Worker not deployed | No long-running worker host for pg_dump/R2 | Jobs remain QUEUED or fail config check | Deploy worker on Fly/Railway/Render/VPS; set `BACKUP_WORKER_URL/SECRET`; monitor heartbeat | Hosting decision, secrets, pg client tools | A01, B06, B15, G10, G11 |
| BDR-003 | P0 | PostgreSQL client tools unavailable | `pg_dump`/`pg_restore` not installed locally | Logical backup/test restore cannot execute | Install compatible PostgreSQL client on worker; add to image/healthcheck | Worker host | B01–B03, C01–C06, R01, R09 |
| BDR-004 | P0 | No direct/unpooled DB URL | `.env` only has pooled Neon URL | pg_dump blocked even if tools exist | Add `DIRECT_URL` (unpooled) in worker secret store | Neon console access | B01–B03 |
| BDR-005 | P0 | No isolated restore target | No `BACKUP_TEST_DATABASE_URL`, flag off | No real test restore or RPO/RTO measurement | Create isolated Neon branch; enable flag only on worker; run drill | Neon project admin | R01, R09, P11, P12 |
| BDR-006 | P0 | Scheduler not deployed | No external cron hitting `/api/cron/backup-scheduler` | Automatic backups never run | Configure cron every 15–60 min; verify scheduler heartbeat | Hosting/platform cron | A01, A09 |
| BDR-007 | P1 | No off-site copy / account-failure protection | Only one Cloudflare account/bucket designed | Account compromise/deletion loses all backups | Add encrypted secondary copy in another provider/account; test restore from it | Budget, provider decision | S07, S20, R10 |
| BDR-008 | P1 | No bucket lock / immutable storage | Not configured | Ransomware or privileged deletion can remove backups | Enable R2 Bucket Lock/Object Lock for verified manifests/backups; test lifecycle | Cloudflare plan | A10–A12 |
| BDR-009 | P1 | Audit log immutability not proven | Audit is a normal PostgreSQL table | Privileged DB actor could alter/delete audit rows | Add append-only trigger or ship audit events to append-only external store; test | DB migration, logging provider | L01–L08 |
| BDR-010 | P1 | No true MFA step-up challenge | Only 30-min session-age gate + Better Auth MFA enrollment | Compromised long-lived session could download/delete | Add fresh MFA/re-auth challenge for download/delete/retention/recovery | Auth integration | S14 |
| BDR-011 | P1 | Documents-only restore not implemented | Backup is many encrypted objects; no bulk restore CLI | Recovery of document bucket is manual/fragile | Build bulk document restore CLI (manifest → decrypt → isolated prefix → verify) | Worker/storage | R01, R03 |
| BDR-012 | P1 | No generated impact assessment | Request form captures reason only | Approver lacks affected-period analysis | Compute affected data period/window from recovery point and display approval summary | Product decision | R07 |
| BDR-013 | P1 | Cross-store consistency is not transactional | DB dump and document copy occur sequentially | Writes during copy can create drift; verification detects missing references only | Quiesce writes/maintenance window for full-system; or snapshot-coordinated copy; document limitation | Operational window | C10, B03 |
| BDR-014 | P1 | No real recovery drill evidence | No infra | RTO/RPO/runbook unproven | Execute runbook on isolated branch; record timings and result | BDR-001–006 | R01–R14, P11–P12 |
| BDR-015 | P2 | No axe/keyboard audit | Only visual + overflow Playwright | Possible a11y regression undetected | Run axe + manual keyboard test on all tabs/dialogs at 5 breakpoints | QA time | U14, U15 |
| BDR-016 | P2 | No console/hydration assertions | E2E does not fail on console errors | Silent client errors possible | Add Playwright console/pageerror fail hooks | QA time | P05–P07 |
| BDR-017 | P2 | Performance targets unmeasured | No benchmark harness | p95/RPO/RTO claims unproven | Measure submit/history latency, backup duration, DB impact with dataset | Staging env | P01, P02, P10, P13, P14 |
| BDR-018 | P2 | No coverage report | Branch coverage not measured | Critical state/auth coverage unknown | Add coverage config and thresholds for `lib/backup` | Tooling | Q07 |
| BDR-019 | P2 | Cost monitoring/analytics not implemented | Phase 6 scope | No storage cost trend | Add R2 usage/cost estimates and dashboards using actual metrics | Provider API | — |
| BDR-020 | P2 | Retention schedule uses global policy | `backup_schedules.retention_days` stored but policy is global | Per-schedule retention not enforced | Either remove column or implement per-schedule policy with tiering | Product decision | A10–A12 |
| BDR-021 | P3 | Documents manifest can be large | JSON inventory held in memory | Very large document sets may exhaust worker memory | Stream/chunk manifest inventory or store object index separately | Worker redesign | C06 |
| BDR-022 | P3 | No notification email/channel | In-app notifications only | Operator may miss failures when not logged in | Integrate existing email/ops alert channel with dedupe | Email provider | L05 |
| BDR-023 | P3 | No UI retention dry-run detail list | Action returns only counts | Operator can't inspect would-delete list | Return job references/reasons in dry-run result and show table | UI work | A10 |
| BDR-024 | P3 | Signed URL not single-use | R2 presigned semantics | URL replay within 60s | Add one-time download proxy/token if required | Architecture decision | S13 |
| BDR-025 | P4 | Backup history CSV only | No PDF export | Reporting limited | Add PDF report export using existing PDF stack | Product decision | — |
| BDR-026 | P1 | Neon PITR not integrated | Plan/API availability not audited; feature not implemented | Native point-in-time recovery not exposed in dashboard | Audit Neon plan; integrate official Neon API with scoped credential; display actual window/eligibility | Neon plan/API access | — |
| BDR-027 | P2 | No automated axe/keyboard regression | QA scope | A11y regression risk | Add axe + keyboard E2E to CI | Tooling | U14–U15 |

## Release recommendation

Do **not** declare production ready. The code path is implemented and gated, but
no real backup, worker run, restore drill, or off-site copy has been executed.
Production readiness requires closing BDR-001 through BDR-006, BDR-014, and the
P1 security items, then repeating this acceptance matrix with evidence.
# Phase 7.3 run update — 2026-12-18

The owner-approved synthetic provider run passed actual scoped R2 operations,
fresh encrypted Full System backup, offline-reader integrity checks,
application-ready restore, and reconciliation. Target `hafta-disaster-recovery`
now contains the restored data and remains quarantined; it is not an empty
target. See `docs/REMAINING-WORK.md` for evidence IDs and detailed status.

Release-blocking OPEN items:

1. Neon/provider-side containment for direct SQL writers, scheduler/cron,
   stale runtime, and in-flight operations; requires control-plane evidence.
2. Authenticated provider emergency/release browser lifecycle and document
   route accessibility; no provider application runtime/session was exercised.
3. Actual controlled release/cutover and source rollback, with RPO recheck and
   full RTO measurement.
4. Stale emergency exception against an authentic stale recovery point on a
   separate empty target; current target must not be reset or overwritten.
5. Actual Turnstile Siteverify and Brevo test delivery to an owner-authorized
   synthetic recipient.

The target remains in quarantine generation 3. Do not disable quarantine
manually. Residual Neon ADMIN OPTION is owner-accepted for this synthetic run
only and remains a production blocker until separately reviewed.
