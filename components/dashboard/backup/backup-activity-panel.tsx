'use client';

import { useTransition } from 'react';
import { Download, ScrollText } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { exportBackupHistoryAction } from '@/server/actions/backup';
import { formatDateTime } from './backup-format';
import type { BackupAuditView, BackupPermissions } from './types';

function actionTone(action: string) {
  if (action.includes('failed') || action.includes('rejected') || action.includes('deleted')) {
    return 'border-red-200 bg-red-50 text-red-800';
  }
  if (action.includes('completed') || action.includes('verified') || action.includes('approved')) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  }
  if (action.includes('requested') || action.includes('created') || action.includes('retried')) {
    return 'border-sky-200 bg-sky-50 text-sky-800';
  }
  return 'border-stone-200 bg-stone-50 text-stone-700';
}

function safeMeta(meta: Record<string, unknown> | null): string {
  if (!meta) return '—';
  try {
    return JSON.stringify(meta).slice(0, 220);
  } catch {
    return '—';
  }
}

export function BackupActivityPanel({
  auditLogs,
  permissions,
}: {
  auditLogs: BackupAuditView[];
  permissions: BackupPermissions;
}) {
  const { showToast } = useToast();
  const [pending, startTransition] = useTransition();

  function exportCsv() {
    startTransition(async () => {
      const result = await exportBackupHistoryAction({ limit: 200 });
      if (!result.ok) {
        showToast('error', result.error);
        return;
      }
      const blob = new Blob([result.data.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = result.data.filename;
      anchor.click();
      URL.revokeObjectURL(url);
      showToast('success', 'Riwayat backup diekspor ke CSV.');
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--hafta-ink)]">
            <ScrollText className="h-4 w-4" aria-hidden="true" /> Log aktivitas backup
          </h2>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Hanya event backup/recovery. Tidak menyimpan password, kunci enkripsi, signed URL, atau data klinis.
          </p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          disabled={pending}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 text-[11px] font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-60"
        >
          <Download className="h-3.5 w-3.5" /> Ekspor CSV (200)
        </button>
      </div>

      {!permissions.auditView ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-4 text-xs text-stone-500">
          Anda tidak memiliki izin melihat audit log backup.
        </div>
      ) : auditLogs.length === 0 ? (
        <div className="flex min-h-48 flex-col items-center justify-center rounded-3xl border border-dashed border-stone-200 bg-white p-5 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
            <ScrollText className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-bold text-[var(--hafta-ink)]">Belum ada aktivitas backup</p>
          <p className="mt-1 max-w-sm text-xs text-stone-500">
            Setiap permintaan, kegagalan, verifikasi, unduhan, dan penghapusan akan tercatat di sini.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-3xl border border-stone-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-stone-200 bg-stone-50/80 text-[11px] uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Waktu</th>
                  <th className="px-3 py-2.5 font-semibold">Aksi</th>
                  <th className="px-3 py-2.5 font-semibold">Aktor</th>
                  <th className="px-3 py-2.5 font-semibold">Target</th>
                  <th className="px-3 py-2.5 font-semibold">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="align-top hover:bg-stone-50/70">
                    <td className="px-3 py-2.5 whitespace-nowrap text-stone-600">{formatDateTime(log.createdAt)}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex rounded-md border px-2 py-1 text-[10px] font-semibold ${actionTone(log.action)}`}
                      >
                        {log.action}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-stone-600">
                      <p className="font-medium">{log.actorName ?? 'Sistem'}</p>
                      <p className="text-[10px] text-stone-400">{log.actorEmail ?? 'background worker'}</p>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-stone-600">
                      {log.targetType ?? '—'}
                      {log.targetId ? <span className="text-stone-400">#{log.targetId.slice(0, 8)}</span> : null}
                    </td>
                    <td className="px-3 py-2.5 max-w-md">
                      <p className="truncate font-mono text-[10px] text-stone-500" title={safeMeta(log.meta)}>
                        {safeMeta(log.meta)}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
