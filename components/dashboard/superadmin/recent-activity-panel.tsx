import Link from 'next/link';
import { Activity, ArrowRight, DatabaseBackup, LogIn, RotateCcw, Settings, ShieldCheck, UserCog } from 'lucide-react';
import { formatDateTime, formatRelative } from '@/lib/observability/format';
import type { AuditEventCategory } from '@/lib/observability/audit-events';
import type { RecentSystemActivity } from '@/server/queries/superadmin-dashboard';
import { SectionEmptyState, SectionPanel } from './section-panel';
import { MetadataBadge } from './status-badge';

const CATEGORY_ICONS: Record<AuditEventCategory, React.ComponentType<{ className?: string }>> = {
  auth: LogIn,
  user: UserCog,
  permission: ShieldCheck,
  backup: DatabaseBackup,
  restore: RotateCcw,
  settings: Settings,
  clinical: Activity,
  system: Activity,
};

/**
 * Aktivitas Sistem Terbaru — ringkasan audit log.
 *
 * Login berulang oleh aktor yang sama dalam jendela 6 jam digabung agar
 * aktivitas administratif/keamanan tidak tenggelam. Event sensitif tidak pernah
 * digabung. Raw record tetap utuh pada halaman Log Audit.
 */
export function RecentActivityPanel({ activity }: { activity: RecentSystemActivity }) {
  return (
    <SectionPanel
      id="aktivitas-sistem-terbaru"
      eyebrow="Audit"
      title="Aktivitas Sistem Terbaru"
      description="Riwayat aktivitas administrasi dan keamanan sistem."
      action={
        <Link
          href="/dashboard/audit-logs"
          className="inline-flex h-8 items-center gap-1 rounded-full border border-border/70 bg-[var(--hafta-50)] px-2.5 text-[11px] font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35"
        >
          Lihat Semua
          <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      }
      footer={
        activity.groupedLoginEvents > 0 ? (
          <p className="text-[10px] leading-relaxed text-muted-foreground/80">
            {activity.groupedLoginEvents} login berulang digabung pada ringkasan ini. Seluruh record mentah tetap
            tersedia di Log Audit.
          </p>
        ) : null
      }
    >
      {activity.state === 'unavailable' ? (
        <SectionEmptyState
          tone="warning"
          title="Aktivitas sistem tidak dapat dimuat."
          description="Log audit tidak tersedia pada permintaan ini. Bagian dashboard lain tetap dapat digunakan."
        />
      ) : activity.items.length === 0 ? (
        <SectionEmptyState
          title="Belum ada aktivitas sistem tercatat."
          description="Event administrasi dan keamanan akan muncul setelah aktivitas pertama terjadi."
        />
      ) : (
        <ul className="space-y-1.5">
          {activity.items.map((item) => {
            const Icon = CATEGORY_ICONS[item.category];
            const grouped = item.count > 1;
            const primary = grouped ? `${item.actorName ?? 'Sistem'} ${item.phrase} ${item.count} kali` : item.title;
            return (
              <li key={item.id}>
                <Link
                  href={item.detailHref}
                  className="flex items-start gap-2.5 rounded-2xl bg-[var(--hafta-50)]/60 px-2.5 py-2 transition-colors hover:bg-[var(--hafta-100)]/60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35"
                >
                  <span
                    className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-card text-foreground"
                    aria-hidden="true"
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-[11px] font-semibold leading-snug text-foreground">{primary}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10px] text-muted-foreground">
                      {!grouped ? (
                        <span data-evidence-mask="actor" className="font-medium">
                          {item.actorName ?? 'Sistem'}
                        </span>
                      ) : null}
                      {!grouped ? <span aria-hidden="true">•</span> : null}
                      <span title={formatDateTime(item.lastAt)}>{formatRelative(item.lastAt)}</span>
                      {item.securitySensitive ? (
                        <MetadataBadge tone={item.severity === 'critical' ? 'critical' : 'warning'} className="ml-0.5">
                          Sensitif
                        </MetadataBadge>
                      ) : null}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </SectionPanel>
  );
}
