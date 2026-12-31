# Test Evidence

Generated on 2026-12-12 (local macOS, Node v24.20.0, Next.js 16.3.0).

| File | Command | Result |
| --- | --- | --- |
| `lint.txt` | `pnpm lint` | PASS, exit 0 |
| `typecheck.txt` | `pnpm typecheck` | PASS, exit 0 |
| `tests.txt` | `pnpm test` | PASS — 28 files / 237 tests |
| `build.txt` | `pnpm build` | PASS, exit 0 |
| `e2e.txt` | Playwright backup-recovery visual spec | PASS — 2 passed, 1 skipped (non-admin requires separate test account); 1440/768/375 + 320/430/1024/1280/1920 overflow checks |
| `migration-smoke.txt` | schema query after `pnpm db:migrate` | 5 backup tables, 3 disabled schedules |
| `performance/baseline.json` | 20 samples query timing | p95 history 69.1 ms, overview 65.8 ms on empty backup tables |
| `verify-config.txt` | `pnpm backup:verify-config` | 2/8 PASS; backup infra BLOCKED (honest) |
| `secret-scan.txt` | manual pattern review | no real secret; synthetic test URLs only |

Notes:

- E2E requires `E2E_SUPERADMIN_EMAIL` / `E2E_SUPERADMIN_PASSWORD`; it is skipped
  when absent. The run used `PLAYWRIGHT_SKIP_WEBSERVER=1`.
- Fixture screenshots used a synthetic FAILED job removed after capture.
- `tests.txt` includes all pre-existing tests; no regression.
- Performance numbers are not capacity tests. Real RPO/RTO and backup duration are
  BLOCKED until infrastructure exists.
