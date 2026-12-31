import { Terminal, AlertCircle, Info, CheckCircle, XCircle } from 'lucide-react';
import { DashboardPageHeader } from '@/components/dashboard/dashboard-page-header';
import { Card, CardContent } from '@/components/ui/card';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { ScrollArea } from '@/components/ui/scroll-area';
import { PaginationBar } from '@/components/ui/pagination-bar';
import { PERMISSIONS, requirePermission } from '@/lib/permissions';
import { getAuditLogs } from '@/server/queries/audit-logs';

function getActionIcon(action: string) {
  if (action.includes('ERROR') || action.includes('FAIL') || action.includes('REJECT')) {
    return <XCircle className="h-4 w-4 text-[var(--hafta-red-500)]" aria-hidden="true" />;
  }
  if (action.includes('CREATE') || action.includes('SUBMIT') || action.includes('ACCEPT')) {
    return <CheckCircle className="h-4 w-4 text-[var(--hafta-grn-600)]" aria-hidden="true" />;
  }
  if (action.includes('UPDATE') || action.includes('EDIT') || action.includes('ASSIGN')) {
    return <Info className="h-4 w-4 text-[var(--hafta-ble-500)]" aria-hidden="true" />;
  }
  if (
    action.includes('DELETE') ||
    action.includes('CANCEL') ||
    action.includes('SUSPEND') ||
    action.includes('ARCHIVE')
  ) {
    return <AlertCircle className="h-4 w-4 text-[var(--hafta-org-500)]" aria-hidden="true" />;
  }
  return <Terminal className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
}

function getActionColor(action: string) {
  if (action.includes('ERROR') || action.includes('FAIL') || action.includes('REJECT')) {
    return 'text-[var(--hafta-red-700)] bg-[var(--hafta-red-50)] border-[var(--hafta-red-200)]';
  }
  if (action.includes('CREATE') || action.includes('SUBMIT') || action.includes('ACCEPT')) {
    return 'text-[var(--hafta-grn-800)] bg-[var(--hafta-grn-50)] border-[var(--hafta-grn-200)]';
  }
  if (action.includes('UPDATE') || action.includes('EDIT') || action.includes('ASSIGN')) {
    return 'text-[var(--hafta-ble-800)] bg-[var(--hafta-ble-50)] border-[var(--hafta-ble-200)]';
  }
  if (
    action.includes('DELETE') ||
    action.includes('CANCEL') ||
    action.includes('SUSPEND') ||
    action.includes('ARCHIVE')
  ) {
    return 'text-[var(--hafta-700)] bg-[var(--hafta-50)] border-[var(--hafta-200)]';
  }
  if (action.includes('LOGIN') || action.includes('LOGOUT')) {
    return 'text-[var(--hafta-ble-800)] bg-[var(--hafta-ble-50)] border-[var(--hafta-ble-200)]';
  }
  return 'text-muted-foreground bg-[var(--hafta-surface-soft)] border-border';
}

function formatMeta(meta: Record<string, unknown> | null): string {
  if (!meta) return '';
  const entries = Object.entries(meta);
  if (entries.length === 0) return '';
  return entries
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ');
}

export default async function AuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; perPage?: string }>;
}) {
  await requirePermission(PERMISSIONS.AUDIT_READ);
  const params = await searchParams;
  const perPageParam = Number(params.perPage);
  const perPage = [10, 25, 50, 100].includes(perPageParam) ? perPageParam : 10;
  const result = await getAuditLogs(Number(params.page) || 1, perPage);

  return (
    <div className="space-y-4 sm:space-y-5">
      <DashboardPageHeader
        title="Log Audit"
        description="Pantau aktivitas dan perubahan data sistem."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Log Audit' }]}
        icon={<Terminal className="h-7 w-7 text-white" />}
      />
      <Card className="border-border/60 bg-card overflow-hidden">
        <CardContent className="p-0">
          {result.items.length === 0 ? (
            <div className="flex min-h-64 flex-col items-center justify-center p-3.5 text-center sm:p-5">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--hafta-org-50)] text-[var(--hafta-ink)]">
                <Terminal className="h-6 w-6" />
              </span>
              <p className="mt-3 text-sm font-bold text-[var(--hafta-ink)]">Belum ada log audit</p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">Aktivitas sistem akan tercatat di sini.</p>
            </div>
          ) : (
            <>
              <p className="border-b border-border/50 px-4 py-2 text-[11px] text-muted-foreground sm:hidden">
                Geser tabel ke samping untuk melihat kolom Target, Detail, dan Aksi.
              </p>
              <ScrollArea className="max-h-[900px]" viewportProps={{ 'aria-label': 'Tabel log audit', role: 'region' }}>
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 border-b border-border/60 bg-card">
                    <tr>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Waktu</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          Aksi
                          <InfoTooltip
                            label="Penjelasan kolom aksi"
                            content="Nama event audit. Detail teknis perubahan ada pada kolom Detail."
                          />
                        </span>
                      </th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Oleh</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          Target
                          <InfoTooltip
                            label="Penjelasan kolom target"
                            content="Tipe dan ID internal objek yang terdampak. ID dipotong untuk keterbacaan."
                          />
                        </span>
                      </th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {result.items.map((log) => (
                      <tr key={log.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="text-xs text-muted-foreground">
                            {log.createdAt.toLocaleDateString('id-ID', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </div>
                          <div className="text-xs text-muted-foreground/70">
                            {log.createdAt.toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${getActionColor(log.action)}`}
                          >
                            {getActionIcon(log.action)}
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{log.actorName ?? 'System'}</div>
                          {log.actorEmail && <div className="text-xs text-muted-foreground">{log.actorEmail}</div>}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {log.targetType ? (
                            <span>
                              {log.targetType}
                              {log.targetId && (
                                <span className="text-muted-foreground/60">#{log.targetId.slice(0, 8)}</span>
                              )}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {log.meta && Object.keys(log.meta).length > 0 ? (
                            <div
                              className="max-w-xs truncate text-xs text-muted-foreground"
                              title={formatMeta(log.meta)}
                            >
                              {formatMeta(log.meta)}
                            </div>
                          ) : log.ipAddress ? (
                            <div className="text-xs text-muted-foreground/70">IP: {log.ipAddress}</div>
                          ) : (
                            '-'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollArea>
            </>
          )}
        </CardContent>
      </Card>
      <PaginationBar
        page={result.page}
        pageCount={result.totalPages}
        hrefTemplate={`/dashboard/audit-logs?page={page}&perPage=${perPage}`}
        pageSize={perPage}
        pageSizeOptions={[10, 25, 50, 100]}
        pageSizeHrefTemplate="/dashboard/audit-logs?page=1&perPage={size}"
      />
    </div>
  );
}
