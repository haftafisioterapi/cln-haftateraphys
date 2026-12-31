import { NextResponse } from 'next/server';
import { matchesBackupBearer } from '@/lib/backup/config';
import { processNextBackupJob } from '@/lib/backup/worker';
import { recordWorkerHeartbeat } from '@/lib/backup/dispatch';
import { runWithBackupExecutionBudget } from '@/lib/backup/execution-budget';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Vercel Hobby with Fluid Compute is capped at 300 seconds. Keep the worker
// within that platform limit; its command/storage budget reserves time for
// terminal job state, artifact cleanup, audit, and notification.
export const maxDuration = 300;

function authorized(request: Request) {
  const secret = process.env.BACKUP_WORKER_AUTH_SECRET?.trim();
  if (!secret) return { ok: false as const, status: 503, error: 'Worker auth secret belum dikonfigurasi.' };
  const header = request.headers.get('authorization');
  if (!matchesBackupBearer(header, secret)) return { ok: false as const, status: 401, error: 'Unauthorized' };
  return { ok: true as const };
}

export async function POST(request: Request) {
  const auth = authorized(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const workerId = `http-${process.env.VERCEL_REGION ?? 'local'}-${crypto.randomUUID()}`;
  try {
    const result = await runWithBackupExecutionBudget(async () => {
      await recordWorkerHeartbeat(workerId);
      return processNextBackupJob(workerId);
    });
    if (!result) return NextResponse.json({ ok: true, processed: false });
    return NextResponse.json({
      ok: result.status !== 'FAILED',
      processed: true,
      jobId: result.jobId,
      reference: result.reference,
      status: result.status,
      message: result.message,
    });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: 'Worker backup gagal memproses antrean.',
      },
      { status: 500 },
    );
  }
}
