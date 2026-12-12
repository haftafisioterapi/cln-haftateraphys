import { NextResponse } from 'next/server';
import { processNextBackupJob } from '@/lib/backup/worker';
import { recordWorkerHeartbeat } from '@/lib/backup/dispatch';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 800;

function authorized(request: Request) {
  const secret = process.env.BACKUP_WORKER_AUTH_SECRET?.trim();
  if (!secret) return { ok: false as const, status: 503, error: 'Worker auth secret belum dikonfigurasi.' };
  const header = request.headers.get('authorization');
  if (header !== `Bearer ${secret}`) return { ok: false as const, status: 401, error: 'Unauthorized' };
  return { ok: true as const };
}

export async function POST(request: Request) {
  const auth = authorized(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const workerId = `http-${process.env.VERCEL_REGION ?? 'local'}-${crypto.randomUUID()}`;
  await recordWorkerHeartbeat(workerId);
  try {
    const result = await processNextBackupJob(workerId);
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
