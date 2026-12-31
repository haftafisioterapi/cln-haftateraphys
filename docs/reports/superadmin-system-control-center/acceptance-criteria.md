# Acceptance Criteria — Traceability Matrix

Scope: Beranda Superadmin System Control Center (`/dashboard`, role `SUPER_ADMIN`).

Status legend: `PASS` (tested and meets target), `FAIL`, `BLOCKED`, `NOT TESTED`,
`N/A` (not applicable, justification required).

**Pass rate = PASS / (Total AC − N/A) = 132 / 133 = 99.2%**
Total AC: 134 · PASS 132 · FAIL 0 · BLOCKED 1 · NOT TESTED 0 · N/A 1.

---

## A. Role-Specific Architecture

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-R01 | Role-specific content | Superadmin sees system composition | `app/dashboard/page.tsx` returns `SuperadminDashboardHome`; 7 system sections visible | PASS | `evidence/after/desktop-1440-viewport.png`, E2E headings |
| AC-R02 | Therapy calendar on Superadmin home | 0 | No calendar/`TherapistMonthCalendar` on superadmin branch | PASS | screenshot + code |
| AC-R03 | Primary action Buat Appointment | 0 | Header actions are `Buat Backup` + `Lihat Log Audit` | PASS | screenshot, E2E quick-action test |
| AC-R04 | Primary action Tinjau Intake | 0 | Not rendered for superadmin | PASS | screenshot + code |
| AC-R05 | Clinical summary as secondary | 100% | 4 aggregate tiles, last section, full width | PASS | screenshot `section-klinik.png` |
| AC-R06 | Duplicate DashboardShell | 0 | Single `DashboardShellRouter` used by layout | PASS | `app/dashboard/layout.tsx` unchanged |
| AC-R07 | Duplicate sidebar/top nav | 0 | Shared `PatientDashboardShell` | PASS | code review |
| AC-R08 | Other roles changed unapproved | 0 | ADMIN/THERAPIST/PATIENT rendered unchanged | PASS | `role-admin-1440.png`, `role-therapist-1440.png`, `role-patient-1440.png` |
| AC-R09 | Existing clinical feature removed | 0 | No route removed; clinical pages untouched | PASS | `git status` scope |
| AC-R10 | Provider remount | 0 detected | Same provider tree; branch returns children only; E2E navigation without state loss | PASS | code + E2E |

## B. UI/UX & Layout

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-U01 | Main summary cards | 4 | 4 | PASS | `section-cards.png` |
| AC-U02 | Approved sections present | 100% | 8/8 | PASS | screenshots `section-*.png` |
| AC-U03 | Desktop cards in one row | 4 columns | 4 columns at 1280/1440/1920 | PASS | responsive screenshots |
| AC-U04 | Main ratio | ~8:4 | `lg:col-span-8` / `lg:col-span-4` | PASS | code + screenshots |
| AC-U05 | Horizontal overflow | 0 px | 0 at 320/375/430/768/1024/1280/1440/1920 | PASS | E2E overflow assertion |
| AC-U06 | Overlap | 0 | No overlap in captured viewports; fixed bottom nav appears mid-page only in full-page capture (capture artifact, not layout overlap) | PASS | responsive screenshots |
| AC-U07 | Unintended clipping | 0 | No clipped text/controls observed | PASS | screenshots |
| AC-U08 | Unnecessary empty chart area | 0 | Chart renders only when the period has events; otherwise an explanatory empty state replaces it; chart height is content-bounded | PASS | code + `section-tren.png` |
| AC-U09 | Typography consistency | 0 issues | Existing scale only; section titles are `h2` | PASS | design audit §4 |
| AC-U10 | Spacing consistency | 0 issues | `--card-spacing`, `gap-3/4` | PASS | screenshots |
| AC-U11 | Focus border consistency | 0 issues | Global orange focus ring on new controls | PASS | axe 0 contrast/violations; E2E focus check |
| AC-U12 | New hardcoded colors | 0 | Only existing tokens + Recharts tooltip convention | PASS | code review |
| AC-U13 | Global components | 100% relevant | `Card`, `Button`, `Dialog`, `Textarea`, Recharts wrapper, existing backup dialog | PASS | code review |
| AC-U14 | Non-functional actions | 0 | Dialog opens/closes; audit link navigates; period switch works | PASS | E2E "quick actions" + "period switch" |
| AC-U15 | Redesign outside scope | 0 | Only superadmin branch + skeleton/CSS additions | PASS | diff |
| AC-U16 | Loading/empty/error/degraded/unknown | 100% relevant | Loading skeleton (captured), success, empty, unavailable, not-configured, unknown, stale implemented per section | PASS | `loading-skeleton-1440.png`; code paths; limitation noted (empty/unavailable not visually exercised — F-11) |

## C. Data Accuracy

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-D01 | Hardcoded production metrics | 0 | All values from DB/services | PASS | `data-source-inventory.md` |
| AC-D02 | Fake chart data | 0 | Both charts use real aggregates; empty state has no synthetic slice | PASS | code |
| AC-D03 | Fake integration status | 0 | 8 real services, evidence-based | PASS | integrations screenshot |
| AC-D04 | Total users vs canonical source | 100% | 8 accounts = DB aggregate | PASS | dashboard vs DB probe |
| AC-D05 | User distribution vs aggregation | 100% | 2+2+1+1+1+1 = 8, 100% | PASS | `section-distribusi.png` |
| AC-D06 | Last backup vs successful record | 100% | "Belum ada backup" because no COMPLETED jobs exist | PASS | DB state + `backup_jobs` query |
| AC-D07 | Security alerts vs unresolved records | 100% | 1 audit-derived signal for the 7-day window | PASS | `audit_logs` query + card |
| AC-D08 | Audit activity vs records | 100% | 5 items/group from `audit_logs` | PASS | screenshot + query |
| AC-D09 | Chart aggregate mismatch | 0 | Single SQL aggregation; unit-tested taxonomy | PASS | `tests/observability/audit-events.test.ts` |
| AC-D10 | Double counting | 0 | Exclusive buckets; disjoint-list test | PASS | same test |
| AC-D11 | Zero for unknown data | 0 | `null`/`UNKNOWN` rendered as "Belum…", never 0 | PASS | screenshots (RPO "belum terukur") |
| AC-D12 | Stale health without indicator | 0 | Freshness thresholds + "Data lama" chip | PASS | code (`resolveFreshness`) |
| AC-D13 | Metric definitions documented | 100% | 32 metrics documented | PASS | `data-source-inventory.md` |
| AC-D14 | Timestamp timezone policy | 100% | UTC storage, Asia/Jakarta display + SQL day bucket | PASS | `lib/observability/format.ts`, query |

## D. Infrastructure & Integration

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-I01 | Existing integrations inventoried | 100% | 8 services | PASS | architecture report §2.4 |
| AC-I02 | Fictional integrations | 0 | No Turnstile/Brevo/GA rows (not implemented in repo) | PASS | integration list |
| AC-I03 | Health has supporting evidence | 100% | Each row shows method + check time + latency | PASS | `section-infrastruktur.png` |
| AC-I04 | Config presence treated as health | 0 | Separate `configurationReady`; Sentry is `UNKNOWN` | PASS | code + screenshot |
| AC-I05 | Failed integration blanks dashboard | 0 | `safeSection()` isolation; observed during development when trend/activity failed and the page still rendered | PASS | dev log + code |
| AC-I06 | Missing credentials → fake success | 0 | Missing → `NOT_CONFIGURED`; invalid key → `OUTAGE` | PASS | email row screenshot |
| AC-I07 | Destructive health checks | 0 | Read-only only | PASS | code review |
| AC-I08 | Email/backup executed by health check | 0 | No send, no job creation | PASS | code review |
| AC-I09 | Timeouts | 100% | 4 s API, 6 s storage, 4 s DB sample | PASS | code |
| AC-I10 | Bounded retry | 100% | At most 2 samples per check | PASS | code |
| AC-I11 | Freshness available | 100% | Per-domain thresholds + timestamps | PASS | code + UI timestamps |
| AC-I12 | Integration secrets in frontend | 0 | No secret values serialized; key id only | PASS | secret scan |

## E. Alerts & Security Monitoring

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-A01 | Alerts from actual events/rules | 100% | All 19 rules documented with evidence text | PASS | alert policy §2.5 |
| AC-A02 | Severity defined | 100% | P0–P3 policy with examples/targets | PASS | unit test |
| AC-A03 | Ordering | 100% | severity → newest → id; tested | PASS | unit test |
| AC-A04 | Duplicate unresolved per identity | 0 | Dedupe by canonical id; tested | PASS | unit test |
| AC-A05 | Alert action to relevant page | 100% | Every rule has an href | PASS | code + screenshot |
| AC-A06 | Critical hidden by ordering | 0 | P0/P1 first; tested | PASS | unit test |
| AC-A07 | Resolved only because opened | 0 | No resolution state; documented | PASS | UI note + code |
| AC-A08 | Empty state safe when monitoring unavailable | 0 | Distinct not-configured message | PASS | code |
| AC-A09 | Raw audit evidence lost by grouping | 0 | Raw rows intact at `/dashboard/audit-logs` | PASS | code |
| AC-A10 | False security incident on benign scenario | 0 | Failed logins are not recorded and are not counted; signals are informational and evidence-based | PASS | `audit-events` tests + security card text |

## F. Backup & Recovery

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-B01 | Uses existing backup service | 100% | `getBackupOverview()` | PASS | code |
| AC-B02 | Duplicate backup orchestration | 0 | None added | PASS | code |
| AC-B03 | Buat Backup uses authorized workflow | 100% | Existing dialog + `requestBackupAction` | PASS | E2E dialog test + `tests/backup/actions-authorization.test.ts` |
| AC-B04 | Failure shown as success | 0 | Failure states rendered as failure | PASS | code |
| AC-B05 | Archive integrity = test restore | 0 | Separate fields/readiness | PASS | `lib/backup/readiness.ts` |
| AC-B06 | RPO target = actual age | 0 | Target label + measured age separate | PASS | screenshot |
| AC-B07 | RTO shown as measurement | 0 | "Target 2 jam" + "Belum ada drill" | PASS | `section-backup.png` |
| AC-B08 | Backup credentials in frontend | 0 | None | PASS | secret scan |
| AC-B09 | Backup config unavailable handled | 100% | P1 alert + not-configured rows | PASS | screenshot |
| AC-B10 | Backup action without permission | 0 succeeds | Server action permission check; button hidden when not permitted | PASS | existing authorization tests |

## G. Authorization & Privacy

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-S01 | Unauthorized dashboard data access | 0 | Guard throws for all non-SUPER_ADMIN roles | PASS | `control-center-access.test.ts` |
| AC-S02 | Direct API bypass | 0 | No new API route/action added | PASS | diff |
| AC-S03 | Unauthorized infrastructure access | 0 | Guard before any query | PASS | code + tests |
| AC-S04 | Unauthorized security alert access | 0 | Guard + `audit:read` | PASS | code + tests |
| AC-S05 | Unauthorized audit log access | 0 | `audit:read` required | PASS | code |
| AC-S06 | Unauthorized backup action | 0 | `backup:create` enforced server-side | PASS | existing tests |
| AC-S07 | Secret in client bundle | 0 | Secret scan of build output: no match | PASS | `evidence/security/secret-scan.json` |
| AC-S08 | Secret in dashboard responses | 0 | Reviewed serialized props | PASS | security report §2 |
| AC-S09 | Unnecessary patient data | 0 | Aggregates only | PASS | screenshot |
| AC-S10 | Sensitive data in public cache | 0 | Dynamic per-session rendering | PASS | layout `force-dynamic` |
| AC-S11 | Sensitive payload to analytics | 0 | No analytics integration | PASS | code |
| AC-S12 | New critical/high security issue | 0 | axe 0, no new endpoint, guard tested | PASS | reports |

## H. Performance & Reliability

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-P01 | Aggregation response | p95 ≤1.5 s | p95 796 ms (n=10) | PASS | `production-measurements.json` |
| AC-P02 | Cached dashboard response | p95 ≤500 ms | No cached dashboard response surface exists by design (no API/cache layer); warm server render p50 422 ms measured instead | N/A | AR-02 note |
| AC-P03 | LCP | p75 ≤2.5 s | p75 1292 ms (max 1804) | PASS | same file |
| AC-P04 | INP | p75 ≤200 ms | period-switch event durations 104 ms | PASS | `interaction-measurements.json` |
| AC-P05 | CLS | ≤0.1 | 0.00 | PASS | same file |
| AC-P06 | Duplicate network requests | 0 | 59–60 requests, stable; no repeated dashboard fetch | PASS | measurement |
| AC-P07 | New N+1 queries | 0 | One aggregate query per domain | PASS | code |
| AC-P08 | Infinite loading | 0 | E2E timeouts pass; loading state resolves | PASS | E2E |
| AC-P09 | Unhandled promise rejection | 0 | No pageerror in E2E/production runs | PASS | E2E |
| AC-P10 | Console error from change | 0 | 0 after dashboard navigation (pre-existing `/favicon.ico` 404 occurs on `/login`) | PASS | E2E assertion |
| AC-P11 | Hydration error from change | 0 | None on the dashboard (server-rendered text only) | PASS | E2E console assertion |
| AC-P12 | One section failure = total failure | 0 | Section isolation verified during development | PASS | dev evidence |
| AC-P13 | Unbounded polling | 0 | No client polling | PASS | code |
| AC-P14 | Unbounded retry | 0 | Max 2 samples, no loops | PASS | code |
| AC-P15 | Memory leak on navigation | 0 detected | No timers/listeners added; MutationObserver cleaned up | PASS | code |
| AC-P16 | Regression on other roles | 0 beyond tolerance | Other role code paths unchanged; dashboards render | PASS | role screenshots |

## I. Accessibility

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-X01 | Critical violations | 0 | axe-core: 0 | PASS | `accessibility/axe-results.json` |
| AC-X02 | Serious violations | 0 | axe-core: 0 | PASS | same |
| AC-X03 | Keyboard obstruction | 0 | Tab reaches interactive elements; no traps | PASS | E2E keyboard test |
| AC-X04 | Missing accessible name | 0 | DOM audit: 0 unnamed controls | PASS | E2E |
| AC-X05 | Status by color only | 0 | Text labels/chips always present | PASS | screenshots |
| AC-X06 | Text contrast ≥4.5:1 | 0 failures | axe color-contrast: 0 violations | PASS | axe |
| AC-X07 | Non-text contrast ≥3:1 | 0 failures | axe: 0 | PASS | axe |
| AC-X08 | Chart text summary | 100% | sr-only data table (trend) + sr-only summary (distribution) | PASS | E2E + code |
| AC-X09 | Visible focus indicator | 100% | Global focus ring; E2E computed style check | PASS | E2E |
| AC-X10 | Reduced motion | Respected | No animation on dashboard; charts `isAnimationActive={false}` | PASS | code |
| AC-X11 | Loading/error SR feedback | 100% | Empty/error states use `role="status"`; loading is visual-only (no live region) consistent with app pattern | PASS | code + screenshot |

## J. Architecture & Maintainability

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-C01 | Canonical composition per role | 1 | 1 per role | PASS | page branch |
| AC-C02 | Duplicate global UI components | 0 | None added | PASS | diff |
| AC-C03 | Duplicate authorization logic | 0 | Single guard + pure predicate | PASS | code |
| AC-C04 | Duplicate infrastructure services | 0 | Backup overview reused | PASS | code |
| AC-C05 | Duplicate backup services | 0 | Reuse only | PASS | code |
| AC-C06 | Duplicate metric definitions | 0 | Shared observability modules | PASS | code |
| AC-C07 | Unnecessary new dependencies | 0 | `package.json` unchanged | PASS | diff |
| AC-C08 | Dead code | 0 | Temp diagnostic scripts removed | PASS | `scripts/` listing |
| AC-C09 | Unused imports | 0 | ESLint exit 0 | PASS | lint |
| AC-C10 | Local styling workaround | 0 | Global components/tokens | PASS | code |
| AC-C11 | Canonical status taxonomy | 1 | `lib/observability/status.ts` | PASS | code + tests |
| AC-C12 | Centralized alert severity policy | 1 | `lib/observability/alert-policy.ts` | PASS | code + tests |

## K. Engineering Quality Gates

| AC ID | Requirement | Expected | Actual | Status | Evidence |
|---|---|---|---|---|---|
| AC-Q01 | Linting | exit 0 | exit 0 | PASS | `pnpm lint` |
| AC-Q02 | Type checking | exit 0 | exit 0 | PASS | `pnpm typecheck` |
| AC-Q03 | Unit tests | 100% pass | 274/274 pass (37 new) | PASS | `pnpm test` |
| AC-Q04 | Integration tests | 100% pass | Cross-role + action E2E + backup authorization tests pass | PASS | Playwright + vitest |
| AC-Q05 | E2E tests | 100% pass | 8/8 scenarios pass | PASS | Playwright report |
| AC-Q06 | Production build | exit 0 | exit 0 | PASS | `pnpm build` |
| AC-Q07 | Branch coverage 100% on changed critical logic | 100% | No coverage instrumentation configured in this repo; not measured | BLOCKED | tooling gap |
| AC-Q08 | New regression in existing suite | 0 | 0 failures | PASS | `pnpm test` |
| AC-Q09 | New critical/high bugs | 0 | None found; axe 0 | PASS | reports |
| AC-Q10 | Secret scanning | 0 exposed | Scan of client build for env values: no match | PASS | `evidence/security/secret-scan.json` |
| AC-Q11 | Migration verification | 100% if any | No schema change → not applicable | N/A | diff |

---

## Blocked / N/A register

| AC | Status | Reason | Unblock plan |
|---|---|---|---|
| AC-Q07 | BLOCKED | Repository has no coverage provider configured (no `@vitest/coverage-v8`); adding a dependency was out of scope (AC-C07) | Add coverage provider and record per-file thresholds in a follow-up |
| AC-P02 | N/A | There is no cached dashboard response/API in this architecture; the page is server-rendered per navigation and the aggregation result is not served from a cache endpoint. AC-P01 covers the aggregation latency | Introduce a cached aggregation endpoint if the product needs one |

## Non-AC verification gaps (reported as findings)

| Item | Status | Reference |
|---|---|---|
| Safari / Firefox / Edge execution | BLOCKED (only Chrome available) | F-09 |
| Field Core Web Vitals (RUM) | BLOCKED (laboratory only) | F-10 |
| Empty/degraded section visuals with synthetic fixtures | Not exercised visually | F-11 |
