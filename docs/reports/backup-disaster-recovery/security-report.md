# Backup & Disaster Recovery — Security Report

## 1. Threat model (scope)

| Threat | Impact | Control |
| --- | --- | --- |
| Non-Superadmin accesses backup UI/API | Data exfiltration | Route rule + `backup:*` permissions + server-side checks on every action |
| Direct API/action bypass | Unauthorized job/download/delete | Authorization inside server actions; API worker/scheduler require bearer secret |
| Backup bucket public / cross-bucket token | Mass sensitive data exposure | Dedicated private bucket, dedicated token, no public URL, separate document token |
| Credential leakage in logs/UI | Full storage/DB compromise | `PGPASSFILE` only, sanitized errors, no secrets in audit/UI, presigned URL not stored |
| Tampered archive/manifest | Restore attacker data or undetected corruption | AES-256-GCM auth tag + HMAC-SHA256 manifest + SHA-256 archive/object checksums |
| Ransomware/deletion of backups | No recovery | Retention guards, verification minimum, recommended bucket lock + off-site copy |
| One-click destructive restore | Outage/data loss | No production execution path; request + second-approver workflow; isolated test restore only |
| Weak/duplicate jobs | Queue flooding/duplicate artifacts | Idempotency unique key, rate limiting, concurrency skip, bounded retries |
| Stale/crashed worker | Job stuck forever | Lease expiry, heartbeat, stale release/fail, attempt cap |
| Signed URL replay | Temporary artifact access | 60-second expiry, permission + fresh-session gate, audit, no permanent URL |

## 2. Authorization audit

- `backup:*` permissions exist only on `SUPER_ADMIN` in `lib/permissions/roles.ts`.
- `ADMIN`, `THERAPIST`, `STAFF`, `USER` have zero backup permissions (unit-tested).
- `/dashboard/backup-recovery` is restricted to `SUPER_ADMIN` in route rules
  (unit-tested) and the page calls `requirePermission(BACKUP_VIEW)`.
- Every server action re-checks permission:

| Action | Permission |
| --- | --- |
| create backup | `backup:create` |
| cancel | `backup:cancel` |
| retry | `backup:retry` |
| verify | `backup:verify` |
| download | `backup:download` + session age ≤30 min |
| delete | `backup:delete` + session age ≤30 min + reference confirmation |
| schedule | `backup:schedule:manage` + activation acknowledgement |
| retention | `backup:retention:manage` + typed confirmation |
| test restore | `backup:restore:test` |
| production request | `backup:restore:request` |
| approve/reject | `backup:restore:approve` + requester ≠ approver |
| audit log | `backup:audit:view` |

- Worker and scheduler endpoints reject missing/wrong bearer secret.
- Authenticated wrong-role attempts against backup actions write
  `backup.unauthorized` audit events.
- No role or permission is stored in `localStorage`.

## 3. Encryption and integrity

- AES-256-GCM via Node `crypto`; random 96-bit nonce; header authenticated as AAD.
- HKDF-SHA256 separates archive encryption and manifest signing keys.
- Manifest signature is HMAC-SHA256 over canonical JSON; verified on every read.
- Verified flow downloads the encrypted artifact, validates encrypted checksum,
  decrypts, validates plaintext checksum, and runs `pg_restore --list`.
- Document objects are decrypted and hashed individually during verification.
- Key rotation supported by key id + keyring; old keys required for old archives.
- Unit tests cover round-trip, tamper detection, missing key, manifest tamper, and
  signature-key mismatch.

## 4. Secret management

- No secret is hardcoded in the changeset.
- All new secrets are server-only (no `NEXT_PUBLIC_`).
- `PGPASSWORD` is explicitly emptied; auth is read from a temporary 0600
  `PGPASSFILE`, removed in `finally`.
- Connection URLs are never passed as CLI arguments with passwords.
- Errors redact DB passwords, R2 credentials/endpoints, signed-URL signatures,
  tokens, encryption key, and long hashes (unit-tested).
- Audit metadata never includes archive contents, credentials, or signed URLs.

Residual: encryption key storage/rotation is operational; this repo cannot verify
the external secret manager configuration.

## 5. Storage privacy

- Two buckets, separate credentials and purpose.
- Object keys contain no patient names/emails/NIK; document backup keys are opaque
  SHA-256 of the source key (mapping only inside encrypted manifest).
- Backup bucket must have no public development URL/custom domain.
- Presigned GET is short-lived and generated only after authorization; it is not
  single-use (R2 presigned semantics), documented and mitigated by 60s TTL.
- No server-side response caching for download action.

## 6. Test results

| Test | Result |
| --- | --- |
| Permission matrix for all roles | PASS (`tests/backup/security.test.ts`) |
| Route protection | PASS |
| Encryption round-trip | PASS |
| Tampered ciphertext rejected | PASS |
| Manifest tamper/signature mismatch rejected | PASS |
| Error redaction | PASS |
| Isolated restore target guard | PASS |
| Worker failure does not fake success | PASS (synthetic `CONFIG_MISSING`) |
| IDOR/direct object access | PASS by permission scoping (no per-user backup objects) |
| Rate limit | Implemented; not load-tested |
| CSRF | Next server actions origin checks; not independently pentested |
| Axe/WCAG automated | NOT TESTED |
| Dependency audit | Not run in this task |

## 7. Residual risks

1. Production infrastructure not provisioned; runtime security of bucket/worker
   is unverified.
2. No append-only/immutable audit store. DB privileges + policy only.
3. No real MFA step-up challenge; session-age gate + existing production MFA
   enrollment is the current control.
4. No off-site provider copy or bucket lock configured.
5. Documents-only restore has no bulk CLI yet.
6. Full-system consistency checks references at copy time; writes during the copy
   window can still cause drift. Verification fails if a referenced document is
   missing, but it is not a transactional snapshot across DB and R2.
7. No load/pentest evidence; no measured RPO/RTO.

## 8. Phase 7.3 provider security execution — 2026-12-18

- Actual R2 SigV4 accepted the valid scoped token, rejected an invalid signature,
  and returned 403 when the recovery-target token attempted LIST on the named
  source and backup buckets. A unique synthetic object passed PUT/GET/HEAD/LIST,
  then only that run-created probe was deleted. HEAD did not include a usable
  content length; GET byte count/hash and MIME were verified. Client abort
  propagation passed, but provider-side timeout behavior remains unverified.
- The fresh Full System backup was independently read using the offline-reader
  token. Manifest signature, encrypted and plaintext archive hashes, key ID,
  PostgreSQL archive listing, and five document artifact hashes were verified.
  No atomic cross-store snapshot is claimed.
- Application-ready restore and reconciliation completed; quarantine is ACTIVE
  and persisted after a fresh process. Historical sessions were invalidated.
  No release, cutover, or rollback was performed.
- Direct SQL, provider scheduler, older-runtime, and in-flight writer
  containment remain **BLOCKED** pending control-plane evidence. Application
  quarantine is not provider/database containment.
- Owner explicitly accepted the residual Neon ADMIN OPTION risk only for this
  isolated synthetic exercise. The membership remains and is not accepted for
  production. A recovery-role password was rotated after accidental disclosure
  in tool output; the former password now fails authentication, private configs
  were updated, and no credential is in sanitized evidence.
- Actual Turnstile and Brevo delivery remain unverified. No email was sent.

Overall provider security acceptance is **NO-GO** until containment and the
remaining authenticated provider gates are completed.
