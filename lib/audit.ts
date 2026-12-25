'use server';

import { getDb } from '@/db';
import { auditLogs } from '@/db/schema';
import { getIpAddress } from '@/lib/ip';

type AuditLogInput = {
  action: string;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  userId?: string;
};

export async function createAuditLog(input: AuditLogInput): Promise<boolean> {
  try {
    const db = getDb();
    const ipAddress = await getIpAddress();

    await db.insert(auditLogs).values({
      actorUserId: input.userId ?? null,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      meta: input.meta ?? null,
      ipAddress,
    });
    return true;
  } catch {
    // Preserve existing best-effort semantics and report failure to callers.
    return false;
  }
}
