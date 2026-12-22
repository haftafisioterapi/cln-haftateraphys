import Link from 'next/link';
import { ArrowUpRight, Boxes, Clock3, Database, HardDrive, Mail, MonitorDot, Server, Timer } from 'lucide-react';
import { formatDateTime, formatDurationMs, formatRelative } from '@/lib/observability/format';
import type { IntegrationCategory, SystemHealthSummary } from '@/server/queries/superadmin-dashboard';
import { SectionEmptyState, SectionPanel } from './section-panel';
import { MetadataBadge, StatusBadge } from './status-badge';

const CATEGORY_ICONS: Record<IntegrationCategory, React.ComponentType<{ className?: string }>> = {
  database: Database,
  storage: HardDrive,
  worker: Boxes,
  scheduler: Timer,
  email: Mail,
  monitoring: MonitorDot,
  platform: Server,
};

/**
 * Infrastruktur & Integrasi — menggantikan kalender terapi pada Beranda
 * Superadmin. Setiap baris menampilkan bukti pemeriksaan terakhir, bukan klaim
 * bahwa integrasi aktif hanya karena environment variable terisi.
 */
export function IntegrationHealthPanel({ system }: { system: SystemHealthSummary }) {
  const checkedLabel = formatDateTime(system.checkedAt);

  return (
    <SectionPanel
      id="infrastruktur-integrasi"
      eyebrow="Infrastruktur"
      title="Infrastruktur & Integrasi"
      description="Pantau ketersediaan layanan dan integrasi pendukung Hafta."
      action={
        <Link
          href="/dashboard/maintenance"
          className="inline-flex h-8 items-center gap-1 rounded-full border border-border/70 bg-[var(--hafta-50)] px-2.5 text-[11px] font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
        >
          Kesehatan sistem
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </Link>
      }
      footer={
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock3 className="h-3 w-3" aria-hidden="true" /> Diperiksa {checkedLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {system.counts.operational} operasional · {system.counts.degraded} gangguan · {system.counts.outage} kritis
            · {system.counts.notConfigured} belum dikonfigurasi · {system.counts.unknown} belum diketahui
          </span>
        </p>
      }
    >
      {system.integrations.length === 0 ? (
        <SectionEmptyState
          title="Belum ada integrasi yang terdaftar"
          description="Inventaris integrasi dibangun dari konfigurasi environment aktif."
        />
      ) : (
        <ul className="divide-y divide-border/60">
          {system.integrations.map((entry) => {
            const Icon = CATEGORY_ICONS[entry.category];
            return (
              <li
                key={entry.id}
                className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-3"
              >
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--hafta-50)] text-foreground"
                  aria-hidden="true"
                >
                  <Icon className="h-4 w-4" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-xs font-bold text-foreground">{entry.name}</p>
                    <StatusBadge status={entry.status} label={entry.statusLabel} title={entry.detail} />
                    {entry.stale ? (
                      <MetadataBadge tone="warning" title="Pemeriksaan terakhir melewati ambang freshness.">
                        Data lama
                      </MetadataBadge>
                    ) : null}
                    {!entry.configurationReady && entry.status !== 'NOT_CONFIGURED' ? (
                      <MetadataBadge tone="unknown" title="Konfigurasi belum lengkap pada environment ini.">
                        Konfigurasi belum lengkap
                      </MetadataBadge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{entry.description}</p>
                  <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground/90">{entry.detail}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground/80">
                    <span>{entry.checkedAt ? `Diperiksa ${formatRelative(entry.checkedAt)}` : 'Belum diperiksa'}</span>
                    {entry.latencyMs !== null ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Latensi {formatDurationMs(entry.latencyMs)}</span>
                      </>
                    ) : null}
                  </p>
                </div>

                {entry.action ? (
                  <Link
                    href={entry.action.href}
                    className="inline-flex h-8 shrink-0 items-center gap-1 self-start rounded-full px-2 text-[11px] font-semibold text-[var(--hafta-org-700)] transition-colors hover:bg-[var(--hafta-50)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
                  >
                    {entry.action.label}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-3 rounded-xl bg-[var(--hafta-surface-soft)] px-2.5 py-2 text-[10px] leading-relaxed text-muted-foreground">
        Status diturunkan dari pemeriksaan terbatas (tanpa operasi tulis, pengiriman email, atau pembuatan backup).
        Konfigurasi yang lengkap tidak otomatis berarti integrasi beroperasi.
      </p>
    </SectionPanel>
  );
}
