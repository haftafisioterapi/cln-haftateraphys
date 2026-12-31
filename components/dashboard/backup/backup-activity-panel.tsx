'use client';

import { useTransition } from 'react';
import { Download, ScrollText } from 'lucide-react';
import { useToast } from '@/components/ui/toast';
import { Button } from '@/components/ui/button';
import { exportBackupHistoryAction } from '@/server/actions/backup';
import { formatDateTime } from './backup-format';
import type { BackupAuditView, BackupPermissions } from './types';

function actionTone(action: string) {
  if (action.includes('failed') || action.includes('rejected') || action.includes('deleted')) {
    return 'border-[var(--hafta-red-200)] bg-[var(--hafta-red-50)] text-[var(--hafta-red-800)]';
  }
  if (action.includes('completed') || action.includes('verified') || action.includes('approved')) {
    return 'border-[var(--hafta-grn-200)] bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-800)]';
  }
  if (action.includes('requested') || action.includes('created') || action.includes('retried')) {
    return 'border-[var(--hafta-ble-200)] bg-[var(--hafta-ble-50)] text-[var(--hafta-ble-800)]';
  }
  return 'border-border bg-[var(--hafta-surface-soft)] text-muted-foreground';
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
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Hanya event backup/recovery. Tidak menyimpan password, kunci enkripsi, signed URL, atau data klinis.
          </p>
        </div>
        {permissions.auditView ? (
          <Button type="button" variant="outline" onClick={exportCsv} disabled={pending}>
            <Download aria-hidden="true" /> Ekspor riwayat backup (CSV)
          </Button>
        ) : null}
      </div>

      {!permissions.auditView ? (
        <div className="rounded-2xl border border-border bg-card p-4 text-xs text-muted-foreground">
          Anda tidak memiliki izin melihat audit log backup.
        </div>
      ) : auditLogs.length === 0 ? (
        <div className="flex min-h-48 flex-col items-center justify-center rounded-3xl border border-dashed border-border bg-card p-5 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--hafta-surface-soft)] text-muted-foreground">
            <ScrollText className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-bold text-[var(--hafta-ink)]">Belum ada aktivitas backup</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            Setiap permintaan, kegagalan, verifikasi, unduhan, dan penghapusan akan tercatat di sini.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-3xl border border-border bg-card">
          <div className="hafta-scrollbar-inset overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--hafta-line)] bg-[var(--hafta-surface-soft)]/80 text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Waktu</th>
                  <th className="px-3 py-2.5 font-semibold">Aksi</th>
                  <th className="px-3 py-2.5 font-semibold">Aktor</th>
                  <th className="px-3 py-2.5 font-semibold">Target</th>
                  <th className="px-3 py-2.5 font-semibold">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--hafta-line)]">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="align-top hover:bg-[var(--hafta-surface-soft)]">
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex rounded-md border px-2 py-1 text-[10px] font-semibold ${actionTone(log.action)}`}
                      >
                        {log.action}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      <p className="font-medium">{log.actorName ?? 'Sistem'}</p>
                      <p className="text-[10px] text-muted-foreground">{log.actorEmail ?? 'background worker'}</p>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                      {log.targetType ?? '—'}
                      {log.targetId ? <span className="text-muted-foreground">#{log.targetId.slice(0, 8)}</span> : null}
                    </td>
                    <td className="px-3 py-2.5 max-w-md">
                      {log.meta ? (
                        <details className="text-muted-foreground">
                          <summary className="w-fit cursor-pointer text-[11px] font-semibold text-[var(--hafta-400)]">Lihat rincian</summary>
                          <pre className="mt-2 max-w-md whitespace-pre-wrap break-words rounded-xl bg-[var(--hafta-surface-soft)] p-2 font-mono text-[10px] leading-relaxed">{safeMeta(log.meta)}</pre>
                        </details>
                      ) : <span className="text-[11px] text-muted-foreground">—</span>}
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
