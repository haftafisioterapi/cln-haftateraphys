# Screenshot Evidence Index

Environment: production build served locally (`next start`), Chrome (Playwright
channel `chrome`), Superadmin test account. Operator email is blurred; no patient
data, secrets, or active signed URL appears in any screenshot. Synthetic failed
job `BKP-20261212-SYNTH1` was inserted only for state coverage and deleted after
capture.

| File | Title | Route | Viewport | State | AC | Visual notes |
| --- | --- | --- | --- | --- | --- | --- |
| `01-overview-desktop.png` | Overview dashboard | `/dashboard/backup-recovery?tab=overview` | 1440×900 | No backup; config warnings; DB connected; storage unknown | U01, U07, U10 | Status cards, readiness Unknown, worker/scheduler heartbeat unknown. Honest empty state. |
| `02-create-dialog-desktop.png` | Create backup dialog | same | 1440×900 | Database type selected; actual 11 MB DB estimate | U03, U09, U12 | Encryption/destination, warning that worker will fail without config, notes field. |
| `03-history-desktop.png` | Backup history | `?tab=history` | 1440×900 | Empty | U12 | Filters rendered; empty-state explanation. |
| `04-schedule-desktop.png` | Backup schedule + retention | `?tab=schedule` | 1440×900 | Three seeded schedules disabled | U03, U06 | Toggle/edit, global retention policy, typed confirmation. |
| `05-recovery-desktop.png` | Recovery management | `?tab=recovery` | 1440×900 | Test restore disabled; no verified backup | U10, U12 | Readiness reasons, isolated test restore, production request warning, no destructive button. |
| `06-activity-desktop.png` | Backup activity log | `?tab=activity` | 1440×900 | Empty | U12 | Empty state + CSV export. |
| `07-overview-mobile.png` | Overview mobile | `?tab=overview` | 375×812 | No backup | U07, U13 | Single-column cards; tabs horizontally scroll; no overflow. |
| `08-schedule-mobile.png` | Schedule mobile | `?tab=schedule` | 375×812 | Disabled schedules | U07 | Stacked cards and retention form. |
| `09-overview-tablet.png` | Overview tablet | `?tab=overview` | 768×1024 | No backup | U07 | Two-column card grid. |
| `10-history-failed-desktop.png` | Failed job history (fixture) | `?tab=history&q=BKP-20261212-SYNTH1` | 1440×900 | FAILED / UNKNOWN | U09, U12 | Filtered row, status and integrity badges, action menu. |
| `11-details-failed-desktop.png` | Backup details (fixture) | history → detail dialog | 1440×900 | FAILED, sanitized error | U09, U10 | Error summary, metadata, no stack trace/secret. |

Evidence limitations:

- No screenshot of a real successful backup/restore because infrastructure is
  not provisioned. Do not interpret fixtures as a successful backup.
- Keyboard-only and axe screenshots were not produced (NOT TESTED).
- Horizontal overflow was additionally asserted (no screenshot) at 320×568,
  430×932, 1024×768, 1280×800, 1920×1080.
