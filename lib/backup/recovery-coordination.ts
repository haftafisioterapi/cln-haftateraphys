import { sql } from 'drizzle-orm';

/** Shared transaction lock used by freeze transitions, job creation, and worker claims. */
export const recoveryCoordinationLock = sql`select pg_advisory_xact_lock(119049324, 4)`;

/** Persistent freeze state is checked by the same SQL statement that creates/claims work. */
export const recoveryFreezeInactive = sql`not exists (
  select 1 from app_settings
  where key = 'recovery_write_freeze_state' and value::jsonb->>'active' = 'true'
)`;

export const recoveryQuarantineInactive = sql`not exists (
  select 1 from app_settings
  where key = 'recovery_quarantine_state' and value::jsonb->>'active' = 'true'
)`;
