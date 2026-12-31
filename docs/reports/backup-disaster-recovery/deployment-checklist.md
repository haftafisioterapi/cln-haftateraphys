# Deployment Checklist — Backup & Disaster Recovery

Do not deploy production backup scheduling until every item is checked with
evidence. This feature is implemented but **not production verified**.

## Infrastructure

- [ ] Migration `0039` applied to target environment.
- [ ] Backup bucket `haftafisio-backups` exists, private, no public URL/custom domain.
- [ ] Dedicated R2 token limited to backup bucket; document token cannot access it.
- [ ] `BACKUP_R2_*` validated with `pnpm backup:verify-config`.
- [ ] `R2_*` document storage still works (upload/download smoke test).
- [ ] Encryption key 32 bytes, stored in secret manager, offline recovery copy stored.
- [ ] Key id + old keyring documented; rotation drill planned.
- [ ] `DIRECT_URL` is unpooled and reachable from worker.
- [ ] `pg_dump` and `pg_restore` installed on worker with compatible version.
- [ ] Worker host has secure temp disk, outbound access to Neon + R2, log redaction.
- [ ] Worker deployed and heartbeat visible in Overview.
- [ ] External cron calls `/api/cron/backup-scheduler`; scheduler heartbeat visible.

## Functional

- [ ] Manual database backup → COMPLETED + VERIFIED.
- [ ] Manual documents backup → COMPLETED + VERIFIED.
- [ ] Full-system backup → COMPLETED + consistency VERIFIED.
- [ ] Artifact decrypts with recorded key id.
- [ ] Manifest signature verifies.
- [ ] History reflects the job and details show lifecycle.
- [ ] Download returns a 60-second URL and logs audit.
- [ ] Delete is blocked for the last verified backup.
- [ ] Retention dry-run reviewed; no original clinical data touched.
- [ ] Automatic schedule enabled after review; one scheduled run verified.
- [ ] Missed schedule notification tested.
- [ ] Worker restart/crash recovery tested (stale lease).
- [ ] Cancellation cleanup tested.

## Recovery

- [ ] Isolated Neon branch/database provisioned.
- [ ] `BACKUP_TEST_RESTORE_ENABLED=true` only on worker.
- [ ] Test restore passes table/FK/sequence/user checks.
- [ ] Application smoke test against restored copy (no external side effects).
- [ ] Document object restore verified against manifest.
- [ ] Emergency CLI (`backup:catalog`, `backup:restore`) executed without dashboard.
- [ ] RPO/RTO measured and documented with dataset size and timings.
- [ ] Rollback strategy tested.
- [ ] Production recovery request/approval tested with two Superadmins.

## Security

- [ ] No secret in client bundle/log/audit/screenshot.
- [ ] Non-Superadmin cannot open route or call actions (manual + automated).
- [ ] Worker/scheduler reject missing bearer secret.
- [ ] Presigned URL expires and cannot be reused after expiry.
- [ ] MFA policy active for Superadmin production.
- [ ] Rate limits verified.
- [ ] Bucket lock/off-site copy decision documented.
- [ ] Audit immutability control documented/accepted.
- [ ] Secret scan and dependency audit run.

## Approval

- [ ] Owner sign-off on retention and RPO/RTO.
- [ ] Security review sign-off.
- [ ] Production change approval.
- [ ] Incident owner and escalation path assigned.
