import { desc, eq, inArray, notInArray } from 'drizzle-orm';
import { getDb } from '@/db';
import { auditLogs, users } from '@/db/schema';
import { requireSession } from '@/lib/auth/require-session';
import { getAuditEventPresentation } from '@/lib/observability/audit-events';

export type ActivityView = {
  id: string;
  actorName: string | null;
  action: string;
  targetType: string | null;
  description: string;
  createdAt: Date;
};

/**
 * Label aktivitas berasal dari kamus tunggal
 * (`lib/observability/audit-events.ts`) agar dashboard staff dan System Control
 * Center Superadmin tidak mendefinisikan ulang teks/klasifikasi event.
 */
function getActionDescription(action: string, targetType: string | null): string {
  void targetType;
  return getAuditEventPresentation(action).description;
}

export async function getRecentActivities({
  limit = 10,
  userId,
}: {
  limit?: number;
  userId?: string;
}): Promise<ActivityView[]> {
  const { session, role } = await requireSession({ redirectToLogin: true });
  const db = getDb();

  const effectiveUserId = userId ?? session.user.id;

  let query = db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      createdAt: auditLogs.createdAt,
      actorName: users.name,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorUserId, users.id));

  // Admin dan Super Admin melihat seluruh aktivitas (tanpa filter aktor)
  if (role === 'SUPER_ADMIN' || role === 'ADMIN') {
    // tidak ada filter actorUserId
  } else if (role === 'THERAPIST') {
    // Terapis hanya melihat aktivitas klinis yang dia sendiri lakukan
    query = query.where(
      inArray(auditLogs.action, [
        'appointment.create',
        'appointment.update',
        'appointment.cancel',
        'appointment.complete',
        'intake.submit',
        'intake.review',
        'intake.accept',
        'intake.request-revision',
        'assessment.create',
        'assessment.update',
        'assessment.finalize',
        'progress.create',
        'progress.update',
        'progress.finalize',
        'session.create',
        'session.update',
        'session.finalize',
        'patient.create',
        'patient.update',
        'patient.program.complete',
      ])
    ) as any;
  } else {
    // Role lain (USER, dll.): hanya aktivitas non-admin yang dia sendiri lakukan
    query = query.where(
      notInArray(auditLogs.action, [
        'user.create',
        'user.update',
        'user.suspend',
        'user.reactivate',
        'user.delete',
        'role.assign',
        'settings.update',
      ])
    ) as any;
  }

  // Filter berdasarkan user ID aktif untuk semua non-admin
  if (role !== 'SUPER_ADMIN' && role !== 'ADMIN') {
    query = query.where(eq(auditLogs.actorUserId, effectiveUserId)) as any;
  }

  const items = await query.orderBy(desc(auditLogs.createdAt)).limit(limit);

  return items.map((item) => ({
    id: item.id,
    actorName: item.actorName,
    action: item.action,
    targetType: item.targetType,
    description: getActionDescription(item.action, item.targetType),
    createdAt: new Date(item.createdAt),
  }));
}
