# Security Report — Beranda Superadmin

Scope: the new Superadmin System Control Center and the small changes it required
in shared code. No other page was redesigned.

## 1. Authorization

| Control | Implementation | Evidence |
|---|---|---|
| Valid session | `requireSession({ redirectToLogin: false })` inside the aggregation guard | code + E2E redirect behaviour |
| Role verification | `assertSuperadminControlCenterRole(role)` requires exact `SUPER_ADMIN` | 3 unit tests, including unknown/empty/case-variant strings |
| Permission verification | `user:list` + `audit:read` required; `backup:view` conditional | guard code |
| Default deny | Any failure throws `ForbiddenError` before any query runs | unit test |
| Direct API protection | No new API route or server action was added | `git diff` review |
| Server action protection | Backup creation still goes through `requestBackupAction` (permission + rate limit + idempotency + audit) | existing module, unchanged |
| Resource-level authorization | Backup section queries only run when `backup:view` is present | code path |
| UI hiding is not security | All sections are server-rendered after authorization; hiding never grants data | architecture |

## 2. Data exposure audit

Checked what is serialized into client components:

| Data | Sent to client? |
|---|---|
| Database URL / password | No |
| R2 access key id / secret | No |
| Backup encryption key or key material | No (only the key *identifier*, consistent with the existing backup page) |
| Presigned URLs | No |
| Patient identity, diagnosis, notes | No — clinical section is four aggregate counters |
| Raw provider error text / stack traces | No — sanitized messages only |
| Audit metadata JSON | No — only label, actor display name, timestamp |
| Session token / cookie | Never rendered |

Change made to reduce exposure: `CreateBackupDialog` now accepts
`Pick<BackupConfigStatus, 'backupStorageConfigured' | 'encryptionConfigured' | 'currentEncryptionKeyId'>`
instead of the full config object, so the dashboard client bundle receives fewer
infrastructure fields.

## 3. Cache security

- `app/dashboard/layout.tsx` is `force-dynamic`; the dashboard is not statically
  generated.
- No `unstable_cache` / shared cache entry stores dashboard data.
- Health caches are in-process and contain no personal data.
- Responses are per-session and role-gated before rendering.

## 4. Secret scanning

- `git ls-files` check: `.env` is not tracked; only `.env.example` is.
- The changeset contains no keys, tokens, connection strings or credentials.
- Screenshots were generated from synthetic/test accounts; e-mails and actor names
  are blurred in evidence images.

## 5. Privacy

- No patient data is displayed: the clinical panel shows only active patient
  count, today's session count, draft record count and pending intake count.
- No patient names, no medical-record identifiers, no appointment listing.
- Audit activity shows the actor display name; evidence images blur it.
- Data is not sent to any analytics provider (none is configured in this app; the
  dashboard has no third-party tag).

## 6. Integration security

- Health checks are read-only: `select 1`, R2 list with `maxKeys=1`, Resend
  `GET /domains`. No email is sent, no object is written, no backup is executed.
- All external checks are bounded by timeouts (4 s API, 6 s storage) and have
  cached failure states to avoid hammering providers.
- Credentials are read server-side only (`lib/backup/config.ts` is server-only by
  convention and never imported for values into client components).

## 7. Authorization verification results

| Test | Result |
|---|---|
| SUPER_ADMIN allowed | PASS (`tests/observability/control-center-access.test.ts`) |
| ADMIN denied | PASS |
| THERAPIST denied | PASS |
| STAFF denied | PASS |
| USER denied | PASS |
| Empty/unknown/case-variant role denied | PASS |
| Unauthenticated `/dashboard` redirect | PASS (existing route behaviour, unchanged) |
| Non-superadmin role sees its own dashboard, not the control center | PASS (E2E cross-role matrix) |

## 8. Residual risks

| Risk | Severity | Note |
|---|---|---|
| Email provider credentials rejected by the provider | High (operational) | Surfaced as `OUTAGE` + P2 alert; needs a valid key |
| Backup infrastructure not configured | High (operational) | Surfaced as P1 alert; recovery readiness reports reasons |
| No security-incident store / failed-login telemetry | Medium | Security card explicitly labels the limitation instead of implying safety |
| Alert acknowledgment not persisted | Low | Alerts remain `OPEN`; no false "resolved" state |
| Per-process health cache | Low | Multi-instance deployments may temporarily disagree |

No new critical or high severity security defect was introduced by this change.
