# Beranda Superadmin — System Control Center

**Implementation report**

- Repository: `cln-haftateraphys`
- Branch: `develop` (no additional branches, no push, no deployment)
- Scope: Beranda `SUPER_ADMIN` only (`/dashboard` for role `SUPER_ADMIN`)
- Date: 12 December 2026
- Environment: local development database (Neon) + production build measured locally

---

## 1. Executive summary

### Current issue

Beranda Superadmin previously rendered the same composition as ADMIN/THERAPIST:
"Sesi berikutnya", "Rekam medis draft", "Sesi hari ini", "Pasien aktif", a
full-size therapy calendar, "Buat Appointment" and "Tinjau Intake". The page told
a system owner nothing about system health, integrations, security, backup
readiness or administrative activity, and the calendar consumed most of the
viewport while the trend chart could render a large empty area.

Evidence: `evidence/before/superadmin-dashboard-1440-before.png`.

### Root cause (verified in code)

| Finding | Root cause |
|---|---|
| Role misalignment | `app/dashboard/page.tsx` branched only on `role === 'USER'`. `SUPER_ADMIN`, `ADMIN`, `THERAPIST` and `STAFF` shared one clinical composition (`TherapistMonthCalendar`, clinical KPI cards, `NewAppointmentButton`, `Tinjau Intake`). There was no role-specific composition layer. |
| No system visibility | No aggregation layer existed for integration health, user distribution, security signals or audit trends. Existing queries served clinical pages only. |
| Wrong hierarchy | The main 8-column area was occupied by `TherapistMonthCalendar`; system information had no place in the grid. |
| Empty chart area | `TherapistAnalyticsBento` renders a fixed-height chart container regardless of whether the data set contains any event. |
| Login noise in activity | `getRecentActivities()` returned the last N `audit_logs` rows unchanged, including every `user.login`, with no grouping or relevance filter. |

### Implementation summary

1. **Role-specific composition.** `app/dashboard/page.tsx` now returns
   `SuperadminDashboardHome` for `SUPER_ADMIN`. The ADMIN/THERAPIST/STAFF path is
   untouched (only the now-unreachable `SUPER_ADMIN` term was removed from a
   local boolean so TypeScript narrowing stays correct).
2. **Centralized aggregation.** `server/queries/superadmin-dashboard.ts` owns
   authorization, all queries, section-level error isolation, and typed
   contracts. One entry point: `getSuperadminDashboard()`.
3. **Shared observability policy.** New `lib/observability/*` modules define the
   canonical status taxonomy, alert severity policy + thresholds, audit-event
   labels/classification, and Indonesian formatting. No duplicate taxonomy in
   components.
4. **New composition UI** under `components/dashboard/superadmin/` reusing global
   `Card`, `Button`, `Tabs`, `Dialog`, Recharts wrapper and the existing
   `CreateBackupDialog`.
5. **Backup integration** reuses `getBackupOverview()` and
   `requestBackupAction` — no second backup orchestration.
6. **Skeletons** gained a `superadmin-dashboard` variant and a role-scoped CSS
   switch, so loading matches the new anatomy.
7. **Tests** — 37 new unit tests (status taxonomy, alert policy, audit
   classification, access guard) and 8 Playwright scenarios (responsive matrix,
   accessible names/focus, chart text alternatives, quick actions, period switch,
   cross-role regression).

### Major improvements

- Superadmin now sees system health, integration status, actionable findings,
  user distribution, administrative/security activity, backup readiness and RPO
  status before any clinical aggregate.
- Clinical information is reduced to four aggregate counters at the bottom; no
  patient identity, no calendar, no appointment CTA.
- Status and numbers are derived from real checks. Configuration presence is
  never reported as operational health; `0` is never used for unknown data.

### Readiness

`IMPLEMENTED — PENDING INFRASTRUCTURE VERIFICATION`.

The dashboard is functionally complete on the code and UI level. Data surfaces
two real environment gaps that are outside this change: the transactional email
provider rejects the configured API key, and the backup bucket/worker/scheduler
are not configured. The dashboard reports both honestly instead of masking them.
Production readiness additionally depends on the open items in §9.

---

## 2. Architecture

### 2.1 Composition

```text
app/dashboard/layout.tsx                 (unchanged shared shell + role gate)
└─ app/dashboard/page.tsx
   ├─ role USER        -> PatientDashboard                (unchanged)
   ├─ role SUPER_ADMIN -> SuperadminDashboardHome         (new)
   │                      └─ getSuperadminDashboard()
   │                         └─ SuperadminControlCenter (server composition)
   └─ ADMIN/THERAPIST/STAFF -> existing operational dashboard (unchanged)
```

`DashboardShellRouter`, `PatientDashboardShell`, sidebar, top navigation,
notification bell and `ProductTourProvider` are shared and untouched. No provider
remount was introduced: the superadmin branch returns content inside the same
shell, exactly like the existing role branches.

### 2.2 Data flow

```text
SuperadminDashboardHome (server)
  -> requireSuperadminControlCenterAccess()   role + permission guard (default deny)
  -> Promise.all([...])                        independent sections in parallel
       getBackupOverview()                     existing backup module
       loadUserDistribution()                  single GROUP BY
       loadActivityTrend()                     single GROUP BY (day, action)
       loadRecentSystemActivity()              one bounded SELECT (40 rows)
       loadSecuritySignals()                   one bounded SELECT (100 rows)
       loadClinicalSummary()                   getDashboardStats() + today count
       checkDocumentStorage()                   bounded R2 metadata, 60s cache
       checkEmailIntegration()                  bounded Resend read-only, 60s cache
  -> buildIntegrations()                        normalized rows + criticality
  -> aggregateIntegrationStatus()               weighted overall status
  -> buildAttentionAlerts()                     documented rules only
  -> typed SuperadminDashboardData
```

Every loader is wrapped in `safeSection()`: a failure becomes a typed section
state (`unavailable`) with a safe message, and the rest of the dashboard still
renders. Provider/database error text never reaches the client.

### 2.3 Files

New:

```text
lib/observability/status.ts                  status taxonomy, tone, freshness, weighted aggregation
lib/observability/alert-policy.ts            severity policy, thresholds, ordering, dedupe
lib/observability/audit-events.ts            labels, categories, sensitivity, trend buckets
lib/observability/format.ts                  Asia/Jakarta date/number formatting
server/queries/superadmin-dashboard.ts       authorization + aggregation + alert evaluation
components/dashboard/superadmin/*.tsx         12 presentational/client components
tests/observability/*.test.ts                4 suites, 37 tests
tests/e2e/superadmin-control-center.spec.ts  6 browser scenarios + evidence capture
```

Changed:

```text
app/dashboard/page.tsx                       SUPER_ADMIN branch; narrowed showCharts
app/dashboard/loading.tsx                    role-scoped skeleton selection
app/globals.css                              .skeleton-dashboard-{staff,superadmin}
components/dashboard/skeletons/route-skeletons.tsx   superadmin-dashboard variant
components/dashboard/backup/create-backup-dialog.tsx narrowed config prop (fewer infra fields to client)
server/queries/recent-activities.ts          delegates labels to the shared audit dictionary
server/queries/backup.ts                     database health uses two bounded samples (warm latency)
```

### 2.4 Integration inventory (actual, not aspirational)

Only services present in this repository are listed. Turnstile, Brevo, Google
Analytics and Vercel-specific APIs are **not** implemented here and are therefore
not shown.

| Integration | Evidence used | Criticality |
|---|---|---|
| Neon PostgreSQL | two `select 1` samples, latency | critical |
| Cloudflare R2 · Dokumen (`haftafisio-documents`) | bounded list (1 object) ×2 | critical |
| Cloudflare R2 · Backup (`haftafisio-backups`) | `getBackupOverview().storage` | critical |
| Worker Backup | `app_settings.backup_worker_heartbeat_at` | important |
| Scheduler Backup | `app_settings.backup_scheduler_heartbeat_at` + next run | important |
| Email transaksional (Resend) | config + read-only `GET /domains` | optional |
| Monitoring error (Sentry) | DSN configuration only → `UNKNOWN` | optional |
| Aplikasi Hafta (runtime) | the process serving this page | important |

### 2.5 Alert rules and thresholds

Centralized in `lib/observability/alert-policy.ts`:

| Rule id | Severity | Trigger |
|---|---|---|
| `database.outage` | P0 | DB health check fails |
| `backup.rpo-exceeded` | P1 / P0 (>2× RPO) | verified recovery point older than RPO |
| `backup.integrity-failed` | P1 | latest completed backup `verification_status = FAILED` |
| `storage.backups-unavailable` | P1 | backup bucket unreachable |
| `storage.documents-unavailable` | P1 | document bucket unreachable |
| `config.backup-incomplete` | P1 | backup bucket or encryption key missing |
| `recovery.test-restore-failed` | P1 | last test restore failed |
| `backup.none-completed` | P1/P2 | no `COMPLETED` backup |
| `backup.failed-recent` | P2 | failed jobs exist |
| `backup.worker-unavailable` | P2 | worker heartbeat older than 15 min |
| `backup.scheduler-unavailable` | P2 | scheduler heartbeat older than 180 min |
| `backup.schedule-missed` | P2 | `next_run_at` past tolerance (60 min) |
| `recovery.test-restore-missing` | P2 | no completed test restore |
| `security.privileged-role-change` | P2 | `role.assign` in last 7 days |
| `security.account-suspension-burst` | P2 | ≥3 `user.suspend` in 24 h |
| `config.email-outage` | P2 | provider rejects credentials / unreachable |
| `security.session-revocation` | P3 | `user.session.revoke*` in last 7 days |
| `config.email-not-configured` | P3 | email env missing |
| `maintenance.active` | P3 | maintenance mode active |

Ordering: severity rank → newest detection → canonical id. Deduplication by
canonical id keeps the highest severity. No acknowledgment store exists, so
opening the page never resolves an alert.

### 2.6 Activity trend definition

- Single query: `count(*)` grouped by (Jakarta date, action) over 30 days.
- Buckets are **exclusive**, classified in application code by
  `classifyAuditActivity()`:
  `login` = `user.login`; `security` = privileged/session/config events;
  `admin` = remaining administrative/backup events; `other` = clinical events
  (excluded from the chart series, counted in `totals.other`).
- A unit test asserts the security and admin lists are disjoint, so one audit row
  cannot be counted twice.
- Days without events are emitted as zero buckets because the telemetry source is
  complete. Successful-login telemetry is complete; **failed-login telemetry does
  not exist**, so no "failed login" series is rendered at all.

---

## 3. UI/UX

### 3.1 Header and quick actions

- Greeting: `Halo, {firstName}` from the authenticated session (no hardcoded name).
- Description changes with real state: critical outage, P0 finding, degraded/P1,
  not configured, otherwise the default sentence.
- Primary action `Buat Backup` (Lucide `DatabaseBackup`) opens the existing
  `CreateBackupDialog`; submission still passes through
  `requestBackupAction` (permission, rate limit, idempotency, audit).
- Secondary action `Lihat Log Audit` links to `/dashboard/audit-logs`.
- Both use the global `Button`/link patterns with the Hafta orange focus ring.

### 3.2 Summary cards

| Card | Headline | Supporting evidence | CTA |
|---|---|---|---|
| Status Sistem | overall status label | operational/total integrations, attention count, last check time, semantic chip | Lihat Kesehatan Sistem |
| Total Pengguna | total accounts | role count, active/suspended, unverified email | Kelola Pengguna |
| Keamanan Sistem | open signals | highest severity, source limitation chips | Tinjau Keamanan |
| Backup Terakhir | relative time of last success | recovery point, integrity, RPO state | Kelola Backup |

Card accent is semantic: outage → red, degraded → amber, configured/healthy →
orange (card 1) or neutral. Branding orange never hides a critical state.

### 3.3 Layout verification

- Desktop ≥1280px: four cards in one row; 8:4 two-column masonry; clinical
  summary full width at the bottom.
- Tablet 768/1024: two card columns, stacked content columns.
- Mobile 320/375/430: one column with priority ordering (findings first).
- No horizontal overflow measured at any of the eight tested viewports.

---

## 4. Design system audit

| Aspect | Result |
|---|---|
| Typography | Reuses existing scale (`text-2xl/3xl` H1, `text-base` section titles, `text-[10–11px]` supporting copy). Section titles are real `<h2>` elements. |
| Spacing | Card `--card-spacing` (3.5/5), `gap-3`/`gap-4` rhythm; consistent with the existing dashboard. |
| Radius | Global `Card` radius (rounded-3xl) and pill buttons; no new radius values. |
| Colors | Hafta tokens (`--hafta-50…950`, `--hafta-red-*`, `--hafta-grn-*`, ink) plus existing amber/stone status usage. No new hex palette; the only literal colors are the existing Recharts tooltip/series conventions copied from `TherapistAnalyticsBento`. |
| Component anatomy | Global `Card`, `Button`, `Tabs`, `Dialog`, `Textarea`, `Badge`-style chips, Recharts. No new global primitive was added. |
| Iconography | Lucide only. |
| Focus | Global orange focus ring (`focus-visible:ring-[var(--hafta-300)]/35`) on every new interactive element. |
| Status communication | Text label always present next to color; severity tokens include the `P0–P3` text. |
| Charts | Existing chart styling, integer axes, legend with totals, tooltip, `isAnimationActive={false}`. |
| Duplicates removed | Audit action labels now come from one dictionary (`lib/observability/audit-events.ts`) instead of a second copy in the dashboard layer. |

---

## 5. Security

- Server-side guard on every aggregation call:
  `requireSuperadminControlCenterAccess()` → `assertSuperadminControlCenterRole()`
  requires `SUPER_ADMIN`, then requires `user:list` and `audit:read`; otherwise
  `ForbiddenError`. Unit-tested for all five roles plus unknown strings.
- Backup data is additionally gated by `backup:view`; without it the section
  reports "not configured/unavailable" and no backup fields are queried.
- No new API route or server action was added, so no new direct-access surface.
- Client payloads contain no connection strings, API keys, access key ids,
  encryption material or presigned URLs. `CreateBackupDialog` now receives only
  three configuration fields instead of the full backup config object.
- The dashboard page stays dynamic (`force-dynamic` layout) and is not cached in a
  shared/public cache.
- Provider error bodies/status text are not forwarded; only sanitized messages.
- No analytics provider receives dashboard data (none is configured in this app).
- Playwright evidence blurs emails and actor names
  (`data-evidence-mask="actor"`); no patient data appears on this dashboard at all.

---

## 6. Performance

Measured on a production build (`next build` + `next start`), Chrome, 1440×900,
loopback network, synthetic SUPER_ADMIN account with TOTP (production enforces
MFA for SUPER_ADMIN, so a non-enrolled account cannot reach the page).

| Metric | Sample (n=5) | Result |
|---|---|---|
| Server response (request → first byte) | 10 navigations | p50 422 ms · p95 796 ms (target ≤1500 ms) |
| Largest Contentful Paint | 10 navigations | p75 1292 ms · max 1804 ms (target ≤2500 ms) |
| Cumulative Layout Shift | 10 navigations | 0.00 (target ≤0.1) |
| Interaction (period switch) | event entry durations 104 ms | < 200 ms |
| Network requests | 10 navigations | 59–60, no duplicate dashboard requests |
| Accessibility (axe-core, WCAG 2.2 AA tags) | full page | 0 violations · 30 passes |

Raw data: `evidence/performance/production-measurements.json` and
`interaction-measurements.json`.

Design choices supporting these numbers: parallel section loading, one bounded
query per domain, 60 s health cache, 15 s failure cache, no browser polling, no
N+1 (aggregation in SQL), no client-side data fetching.

Caveat: this is a laboratory measurement on one machine, not field RUM data.

---

## 7. Testing

| Level | Scope | Result |
|---|---|---|
| Unit (new) | status taxonomy/aggregation/freshness, alert policy/ordering/dedupe, audit classification disjointness, access guard | 37/37 PASS |
| Unit (regression) | full existing suite | 274/274 PASS (32 files) |
| E2E (new) | 8 viewports, overflow = 0, accessible names, focus visibility, chart text alternatives, quick actions, period switch, 3 cross-role dashboards | 8/8 PASS |
| Type checking | `tsc --noEmit` | exit 0 |
| Linting | `eslint .` | exit 0 |
| Production build | `next build` | exit 0 |
| Secret scan (manual) | diff review + `git ls-files` check | no `.env`, no key material |

Baseline note: before the change the same suite had no failing tests; nothing was
hidden or skipped to make this pass.

---

## 8. Functional and failure behaviour

| Scenario | Behaviour |
|---|---|
| Database reachable | status `OPERATIONAL`, latency shown |
| Database slow (>1.5 s warm) | `DEGRADED`, semantic chip, alert rule evaluated |
| Database unreachable | `OUTAGE`, P0 alert (page itself depends on DB, so this state is primarily visible from logs/other instances) |
| R2 documents unreachable | `OUTAGE` row, P1 alert, other sections unaffected |
| R2 check timeout | `DEGRADED` with "status belum dapat dipastikan" (timeout is not an outage claim) |
| Email key rejected | `OUTAGE` on the email row + P2 alert, overall status unaffected (optional) |
| Email/worker/scheduler unconfigured | `NOT_CONFIGURED` rows + P1/P3 alerts depending on data-protection impact |
| Backup section unavailable | Card and panel show "Belum tersedia" with a safe reason; users, trend, activity, clinical still render |
| No users in scope | "Belum ada data pengguna yang tersedia." (no fake donut) |
| No activity | "Belum ada aktivitas sistem pada periode ini." (no empty 190 px box) |
| Audit query fails | Trend/activity panels show "tidak dapat dimuat" while the rest renders |
| No findings with monitoring active | "Tidak ada temuan yang memerlukan perhatian saat ini." |
| Monitoring unavailable | "Pemantauan sistem belum dikonfigurasi sepenuhnya." — never "safe" |
| Stale data | Freshness thresholds per domain; stale chip when exceeded |

---

## 9. Outstanding findings

| ID | Priority | Category | Title | Impact | Status |
|---|---|---|---|---|---|
| F-01 | P1 | Infrastructure dependency | Transactional email credentials rejected (`400 API key is invalid`) | Account verification / email notifications cannot be trusted; dashboard shows P2 and `OUTAGE` on the email row | OPEN — requires a valid provider key |
| F-02 | P1 | Infrastructure dependency | Backup bucket, worker and scheduler not configured in this environment | No recovery point exists; RPO cannot be met; readiness shows reasons | OPEN — configuration work |
| F-03 | P2 | Missing feature | No security-incident store and no failed-login telemetry | The security card can only show audit-derived signals; it explicitly labels this limitation | OPEN — product decision |
| F-04 | P2 | Missing feature | Alert acknowledgment/dismiss not persisted | Alerts stay `OPEN`; "resolved" cannot be recorded | OPEN |
| F-05 | P3 | Technical debt | Health caches are per-process | Multi-instance deployments may show different status until TTL expiry | OPEN |
| F-06 | P3 | Technical debt | RTO is a target only; no drill measurement | RTO row states "Belum ada drill pemulihan" | OPEN |
| F-07 | P3 | Bug (pre-existing) | `/favicon.ico` returns 404 and logs one console error on first public page load | Cosmetic; unrelated to this change; dashboard E2E asserts zero console errors after navigation | OPEN |
| F-08 | P3 | Design inconsistency (out of scope) | ADMIN/THERAPIST "Tren Aktivitas Operasional" still renders a large empty chart area when there is no data | Affects non-superadmin dashboards; not changed to respect scope protection | OPEN |
| F-09 | P4 | Test environment | Cross-browser (Safari/Firefox/Edge) not executed | Only Chrome was available in this environment | BLOCKED |
| F-10 | P4 | Test environment | No field/RUM Core Web Vitals | Only laboratory measurement exists | BLOCKED |
| F-11 | P3 | Test coverage gap | Empty/unavailable/degraded section visuals were verified by code review, not with synthetic fixtures | Visual regressions in rarely-hit states could go unnoticed | OPEN |
| F-12 | P3 | Bug (pre-existing, out of scope) | `/dashboard/backup-recovery` logged a hydration mismatch for relative time (`BackupOverviewPanel`) during an earlier run | Text mismatch on that page only; not part of this change | OPEN |

Environment note: during production-build measurement, 2FA was enrolled (real
TOTP flow) on the synthetic account `superadmin@dummy.hafta.test` because
production enforces MFA for SUPER_ADMIN. No real account's security settings were
changed.

---

## 10. Definition-of-done status

| Requirement | Status |
|---|---|
| Approved sections present | DONE |
| Role-specific composition | DONE |
| No duplicate shell/sidebar/nav | DONE |
| No fake metrics/health/charts | DONE |
| Authorization server-side | DONE |
| Loading/empty/error/degraded/unknown states | DONE |
| Responsive verification | DONE (8 viewports, overflow 0) |
| Accessibility verification | DONE (no unnamed controls, focus visible, chart text alternatives) |
| Cross-role regression | DONE (ADMIN, THERAPIST, PATIENT rendered) |
| Quality gates | DONE (lint, typecheck, 274 unit tests, build) |
| Data source inventory | DONE (`data-source-inventory.md`) |
| Markdown + PDF report | DONE |
| Screenshots before/after | DONE (`evidence/`) |
| Fully PASS acceptance criteria | NOT REACHED — see `acceptance-criteria.md` (blocked items are environmental, not hidden) |

Final status: **IMPLEMENTED — PENDING INFRASTRUCTURE VERIFICATION**.
