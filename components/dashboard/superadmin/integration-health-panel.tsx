'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Boxes,
  ChevronDown,
  Clock3,
  Database,
  HardDrive,
  Mail,
  MonitorDot,
  Server,
  Timer,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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

type IntegrationFilter = 'all' | 'operational' | 'attention';

/** Status and evidence come from the existing server-side health summary. */
export function IntegrationHealthPanel({ system }: { system: SystemHealthSummary }) {
  const [filter, setFilter] = useState<IntegrationFilter>('all');
  const [relativeTimeReference, setRelativeTimeReference] = useState(() => system.checkedAt);
  const checkedLabel = formatDateTime(system.checkedAt);

  useEffect(() => {
    const updateReference = () => setRelativeTimeReference(new Date().toISOString());
    const timer = window.setInterval(updateReference, 30_000);
    return () => window.clearInterval(timer);
  }, [system.checkedAt]);

  const counts = useMemo(() => {
    const operational = system.integrations.filter((entry) => entry.status === 'OPERATIONAL').length;
    const outage = system.integrations.filter((entry) => entry.status === 'OUTAGE').length;
    return {
      operational,
      outage,
      attention: system.integrations.length - operational,
    };
  }, [system.integrations]);
  const visibleIntegrations = system.integrations.filter((entry) => {
    if (filter === 'operational') return entry.status === 'OPERATIONAL';
    if (filter === 'attention') return entry.status !== 'OPERATIONAL';
    return true;
  });

  return (
    <SectionPanel
      id="infrastruktur-integrasi"
      eyebrow="Infrastruktur"
      title="Infrastruktur & Integrasi"
      description="Ringkasan pemeriksaan layanan dan integrasi pendukung Hafta."
      action={
        <Link
          href="/dashboard/maintenance"
          className="inline-flex h-8 items-center gap-1 rounded-full border border-border/70 bg-[var(--hafta-100)] px-2.5 text-xs font-medium leading-4 text-foreground transition-colors hover:bg-[var(--hafta-org-100)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
        >
          Kesehatan sistem
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock3 className="h-3 w-3" aria-hidden="true" /> Diperiksa {checkedLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {counts.operational} operasional · {counts.attention} perlu perhatian · {counts.outage} gangguan kritis
            </span>
          </p>
          <span className="text-[10px] text-muted-foreground">
            {system.counts.notConfigured} belum dikonfigurasi · {system.counts.unknown} belum diketahui
          </span>
        </div>
      }
    >
      {system.integrations.length === 0 ? (
        <SectionEmptyState
          title="Belum ada integrasi yang terdaftar"
          description="Inventaris integrasi dibangun dari konfigurasi environment aktif."
        />
      ) : (
        <>
          <Tabs
            value={filter}
            onValueChange={(value) => setFilter(value as IntegrationFilter)}
            aria-label="Filter status integrasi"
          >
            <TabsList className="h-8 rounded-full bg-[var(--hafta-surface-soft)] p-0.5">
              <TabsTrigger
                value="all"
                className="h-7 rounded-full px-2.5 text-[11px] data-[state=active]:bg-card data-[state=active]:text-foreground"
              >
                Semua <span className="ml-1 text-[10px] text-muted-foreground">{system.integrations.length}</span>
              </TabsTrigger>
              <TabsTrigger
                value="operational"
                className="h-7 rounded-full px-2.5 text-[11px] data-[state=active]:bg-card data-[state=active]:text-foreground"
              >
                Operasional <span className="ml-1 text-[10px] text-muted-foreground">{counts.operational}</span>
              </TabsTrigger>
              <TabsTrigger
                value="attention"
                className="h-7 rounded-full px-2.5 text-[11px] data-[state=active]:bg-card data-[state=active]:text-foreground"
              >
                Perlu perhatian <span className="ml-1 text-[10px] text-muted-foreground">{counts.attention}</span>
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <ul className="mt-2 divide-y divide-border/60">
            {visibleIntegrations.map((entry) => {
              const Icon = CATEGORY_ICONS[entry.category];
              const initiallyOpen = entry.status === 'OUTAGE' || entry.status === 'DEGRADED' || entry.status === 'NOT_CONFIGURED';
              return (
                <li key={entry.id}>
                  <details
                    open={initiallyOpen}
                    className="group/integration rounded-xl open:bg-[var(--hafta-surface-soft)]"
                  >
                    <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-xl px-1.5 py-2.5 outline-none transition-colors hover:bg-[var(--hafta-surface-soft)] focus-visible:ring-4 focus-visible:ring-input-ring [&::-webkit-details-marker]:hidden">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--hafta-100)] text-[var(--hafta-800)]"
                        aria-hidden="true"
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-semibold leading-5 text-foreground">{entry.name}</span>
                          <StatusBadge status={entry.status} label={entry.statusLabel} title={entry.detail} />
                          {entry.stale ? (
                            <MetadataBadge tone="warning" title="Pemeriksaan terakhir melewati ambang freshness.">
                              Data lama
                            </MetadataBadge>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">
                          {entry.description}
                        </span>
                      </span>
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-[var(--hafta-surface-soft)] text-muted-foreground transition-colors group-hover/integration:border-[var(--hafta-200)] group-hover/integration:text-[var(--hafta-org-700)] group-open/integration:border-[var(--hafta-300)] group-open/integration:bg-[var(--hafta-300)] group-open/integration:text-[var(--hafta-950)]"
                        aria-hidden="true"
                      >
                        <ChevronDown className="h-4 w-4 transition-transform group-open/integration:rotate-180" />
                      </span>
                    </summary>

                    <div className="grid gap-2.5 px-3 pb-3 pl-[3.75rem] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                      <div className="min-w-0 space-y-2">
                        <div className="rounded-xl border border-border/60 bg-card px-3 py-2.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Hasil pemeriksaan
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-foreground">{entry.detail}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                          <span>
                            {entry.checkedAt
                              ? `Diperiksa ${formatRelative(entry.checkedAt, relativeTimeReference)}`
                              : 'Belum diperiksa'}
                          </span>
                          {entry.checkedAt ? <span>Waktu: {formatDateTime(entry.checkedAt)}</span> : null}
                          {entry.latencyMs !== null ? <span>Latensi {formatDurationMs(entry.latencyMs)}</span> : null}
                          <span>
                            Konfigurasi {entry.configurationReady ? 'tersedia' : 'belum tersedia'}
                          </span>
                        </div>
                      </div>
                      {entry.action ? (
                        <Link
                          href={entry.action.href}
                          className="inline-flex h-8 shrink-0 items-center justify-center gap-1 self-start rounded-full px-2.5 text-xs font-medium leading-4 text-[var(--hafta-org-700)] transition-colors hover:bg-[var(--hafta-100)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
                        >
                          {entry.action.label}
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      ) : null}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
          {visibleIntegrations.length === 0 ? (
            <p role="status" className="px-2 py-4 text-center text-xs text-muted-foreground">
              Tidak ada integrasi pada filter ini.
            </p>
          ) : null}
        </>
      )}

      <p className="mt-3 rounded-xl bg-[var(--hafta-surface-soft)] px-2.5 py-2 text-[10px] leading-relaxed text-muted-foreground">
        Status berasal dari pemeriksaan terbatas (tanpa operasi tulis, pengiriman email, atau pembuatan backup).
        Konfigurasi yang tersedia tidak otomatis membuktikan layanan sedang beroperasi.
      </p>
    </SectionPanel>
  );
}
