import { NextResponse } from 'next/server';
import { runBackupScheduler } from '@/lib/backup/scheduler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim() ?? process.env.BACKUP_WORKER_AUTH_SECRET?.trim();
  if (!secret) return { ok: false as const, status: 503, error: 'Scheduler secret belum dikonfigurasi.' };
  const header = request.headers.get('authorization');
  if (header !== `Bearer ${secret}`) return { ok: false as const, status: 401, error: 'Unauthorized' };
  return { ok: true as const };
}

async function handle(request: Request) {
  const auth = authorized(request);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const result = await runBackupScheduler();
    return NextResponse.json({
      ok: true,
      due: result.due,
      enqueued: result.enqueued.length,
      skipped: result.skipped.length,
      missed: result.missed.length,
      staleReleased: result.staleReleased,
      staleFailed: result.staleFailed,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'Scheduler gagal.' },
      { status: 500 },
    );
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
