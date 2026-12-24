import { getDb } from '@/db';
import { auditLogs } from '@/db/schema';

/**
 * Audit writer for background workers (no request/session context).
 * Best-effort: a failed audit insert must not change job state.
 */
export async function writeBackupAudit(input: {
  action: string;
  actorUserId?: string | null;
  targetId?: string | null;
  meta?: Record<string, unknown> | null;
}) {
  try {
    await getDb()
      .insert(auditLogs)
      .values({
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        targetType: 'backup',
        targetId: input.targetId ?? null,
        meta: input.meta ?? null,
      });
  } catch {
    // Audit failure is logged by infrastructure; never break recovery.
  }
}
