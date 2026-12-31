# Architecture Report — Role-Specific Dashboard

## 1. Previous architecture

```text
app/dashboard/page.tsx
├─ role USER        -> PatientDashboard
└─ role ADMIN | THERAPIST | STAFF | SUPER_ADMIN
     -> clinical composition:
        - TherapistMonthCalendar (main 8-column area)
        - TherapistAnalyticsBento (trend + status)
        - KPI cards: next session, draft records, today sessions, active patients
        - actions: NewAppointmentButton, Tinjau Intake
        - recent activities (raw audit rows, logins included)
```

Consequences:

- `SUPER_ADMIN` received a therapist/admin dashboard (role misalignment).
- No system, security, integration, user or backup information existed.
- The calendar dominated the viewport.
- `TherapistAnalyticsBento` rendered a fixed-height chart even with zero events.
- Repeated `user.login` rows crowded out administrative/security activity.

## 2. New architecture

```text
app/dashboard/layout.tsx  (unchanged)
└─ app/dashboard/page.tsx
   ├─ USER        -> PatientDashboard
   ├─ SUPER_ADMIN -> SuperadminDashboardHome
   │                  └─ getSuperadminDashboard()        [server/queries/superadmin-dashboard.ts]
   │                     ├─ assertSuperadminControlCenterRole()
   │                     ├─ Promise.all(section loaders)  (isolated failures)
   │                     ├─ buildIntegrations()           (8 real services)
   │                     ├─ aggregateIntegrationStatus()  (weighted)
   │                     └─ buildAttentionAlerts()        (centralized policy)
   │                  └─ SuperadminControlCenter           [components/dashboard/superadmin]
   └─ ADMIN | THERAPIST | STAFF -> existing composition (unchanged)
```

Shared with all roles: `DashboardShellRouter`, `PatientDashboardShell`, sidebar,
top navigation, notification bell, product tour provider, design tokens, global
UI primitives.

### Why a page-level branch instead of a new route

- `/dashboard` is already the canonical home for every role.
- A new route would require navigation changes, a second entry in route rules, and
  would break the "Beranda" link contract.
- The branch keeps the existing shell and provider lifecycle (no remount), which
  is the requirement (AC-R10).

### Why a single aggregation module

- One authorization boundary instead of per-component checks.
- Section-level `safeSection()` isolation: one failing provider cannot blank the
  page.
- Typed response contract shared by cards, panels and charts.
- Easier to test the policy pieces (taxonomy, alerts, guard) in isolation.

## 3. Observability library

| Module | Responsibility |
|---|---|
| `lib/observability/status.ts` | Canonical status list, labels/tones, freshness resolution, weighted aggregation by criticality |
| `lib/observability/alert-policy.ts` | Severity definitions (P0–P3), thresholds, ordering, dedupe, action targets |
| `lib/observability/audit-events.ts` | Audit label dictionary, category, security sensitivity, exclusive trend buckets |
| `lib/observability/format.ts` | Asia/Jakarta date/time, relative time, numbers, bytes, duration |

These modules are pure (no I/O) so they are unit-testable and reusable by future
monitoring pages without duplicating definitions.

## 4. Integration health architecture

```text
config readiness  ─┐
connectivity      ─┼─> evidence → status → criticality → aggregate
latency           ─┤
heartbeat         ─┤
last operation    ─┘
```

Explicit separation:

- **Configuration ready** is a separate boolean. It never implies `OPERATIONAL`.
- **Timeout** is `DEGRADED` ("status belum dapat dipastikan"), not `OUTAGE`.
- **Unconfigured** is `NOT_CONFIGURED`, never `UNKNOWN` and never `OPERATIONAL`.
- **External provider status APIs** are not used; only what the app can verify.

Cost control:

- Two bounded samples for DB and R2 to avoid reporting cold-start latency.
- 60 s success / 15 s failure cache.
- No write operations, no email send, no backup creation during health checks.
- One listing request with `maxKeys=1` for document storage.

## 5. Alert architecture

```text
backup overview ─┐
integration rows ─┼─> rule evaluation (documented thresholds)
security signals ─┤        │
maintenance state ┘        ▼
                    dedupe(canonical id)
                           ▼
                    sort(severity → recency)
                           ▼
                      AttentionQueue
```

- One rule = one canonical id.
- Severity comes only from `ALERT_SEVERITY_POLICY`.
- No acknowledgment persistence: state is `OPEN`; opening the page never resolves
  anything.
- Coverage flags tell the UI which sources were actually evaluated; if none are
  available the empty state says "Pemantauan sistem belum dikonfigurasi
  sepenuhnya", never "no findings / safe".

## 6. Trend aggregation

- One SQL aggregation: `count(*)` grouped by (Jakarta date, action).
- Bucket assignment happens in application code using the same dictionary used by
  the activity list, guaranteeing consistency.
- Buckets are exclusive (`login`, `security`, `admin`, `other`), tested to be
  disjoint.
- 30 days are fetched once; the 7-day view slices the same array client-side, so
  switching period triggers no network request.
- Zero-event days are explicit zero buckets (telemetry is complete for these
  actions); they are distinguishable from the absence of a telemetry source
  because a missing source produces `state: 'unavailable'`, not zeros.

## 7. Backup integration

- Read: `getBackupOverview()` (existing single source of truth).
- Write: `requestBackupAction()` via the existing `CreateBackupDialog`.
- No new tables, no new worker, no orchestration in the dashboard.
- The dashboard distinguishes: archive created, archive integrity verified, test
  restore passed, recovery readiness. `checksum VERIFIED` is never shown as
  "recovery ready".

## 8. Role matrix (current)

| Role | Dashboard identity | Implementation |
|---|---|---|
| SUPER_ADMIN | System Control Center | New composition |
| ADMIN | Operational Control Center | Existing clinical/operational composition (unchanged) |
| THERAPIST | Clinical Workspace | Existing composition (unchanged) |
| STAFF | Operational (read-oriented) | Existing composition (unchanged) |
| USER | Personal Health Dashboard | Existing patient composition (unchanged) |

## 9. Performance strategy

| Concern | Decision |
|---|---|
| Parallelism | Independent sections fetched with `Promise.all` |
| N+1 | Single aggregate query per domain; no per-row queries |
| Duplicate queries | One `getBackupOverview()` call reused by card, panel and alerts |
| Caching | In-process TTL for external checks; React `cache()` already dedupes session lookups |
| Polling | None. The page is server-rendered per navigation; no background timers |
| Payload | Aggregate objects only; no patient rows, no raw audit payloads, no secrets |
| Rendering | Server components for all text panels; two small client islands (charts, backup dialog) |

Known trade-off: health caches are per-process. A multi-instance deployment may
show different health status for up to the TTL window. Centralizing this requires
shared cache/queue infrastructure (listed as F-05).
