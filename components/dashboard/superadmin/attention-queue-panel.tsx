import Link from 'next/link';
import { ArrowUpRight, ChevronRight, Info, ShieldAlert } from 'lucide-react';
import { formatDateTime, formatRelative } from '@/lib/observability/format';
import type { AttentionQueue } from '@/server/queries/superadmin-dashboard';
import { severityPolicy } from '@/lib/observability/alert-policy';
import { SectionEmptyState, SectionPanel } from './section-panel';
import { MetadataBadge, SeverityBadge } from './status-badge';

const COVERAGE_LABEL: Record<keyof AttentionQueue['coverage'], string> = {
  database: 'Database',
  backup: 'Backup & recovery',
  security: 'Log audit',
  maintenance: 'Pemeliharaan',
};

/**
 * Perlu Ditindaklanjuti — operational queue Superadmin.
 *
 * Alert berasal dari `lib/observability/alert-policy.ts` dan bukti aktual.
 * Membuka halaman tidak menandai alert selesai (belum ada penyimpanan
 * acknowledgment), jadi status selalu transparan sebagai OPEN.
 */
export function AttentionQueuePanel({ attention }: { attention: AttentionQueue }) {
  const { alerts, counts } = attention;
  const coverageEntries = Object.entries(attention.coverage) as [keyof AttentionQueue['coverage'], boolean][];

  return (
    <SectionPanel
      id="perlu-ditindaklanjuti"
      eyebrow="Antrean operasional"
      title="Perlu Ditindaklanjuti"
      description="Temuan dan kondisi sistem yang membutuhkan perhatian."
      className={attention.state === 'ok' ? 'border-[var(--hafta-red-200)]/70' : undefined}
      footer={
        <div className="space-y-1.5">
          <p className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
            <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
            Sumber dipantau:
            {coverageEntries.map(([key, active]) => (
              <span
                key={key}
                className={active ? 'font-semibold text-foreground' : 'text-muted-foreground/70 line-through'}
                title={active ? 'Dievaluasi pada permintaan ini' : 'Tidak tersedia pada permintaan ini'}
              >
                {COVERAGE_LABEL[key]}
              </span>
            ))}
          </p>
          <p className="text-[10px] leading-relaxed text-muted-foreground/80">
            Status temuan tidak berubah hanya karena halaman dibuka. Acknowledgment dan dismiss belum tersedia pada
            versi ini.
          </p>
        </div>
      }
    >
      {!attention.monitoringConfigured ? (
        <SectionEmptyState
          tone="warning"
          title="Pemantauan sistem belum dikonfigurasi sepenuhnya."
          description="Tidak adanya temuan pada kondisi ini bukan berarti sistem dinyatakan aman."
        />
      ) : alerts.length === 0 ? (
        <SectionEmptyState
          title="Tidak ada temuan yang memerlukan perhatian saat ini."
          description="Seluruh sumber pemantauan yang aktif tidak menghasilkan temuan terbuka."
        />
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {(['P0', 'P1', 'P2', 'P3'] as const).map((severity) => (
              <MetadataBadge
                key={severity}
                tone={severity === 'P0' || severity === 'P1' ? 'critical' : severity === 'P2' ? 'warning' : 'neutral'}
                title={severityPolicy(severity).definition}
              >
                {severity} · {counts[severity]}
              </MetadataBadge>
            ))}
          </div>

          <ul className="space-y-2">
            {alerts.map((alert) => (
              <li key={alert.id} className="rounded-2xl border border-border/70 bg-[var(--hafta-50)]/40 p-2.5">
                <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
                  <SeverityBadge severity={alert.severity} />
                  <p className="min-w-0 flex-1 text-xs font-bold leading-snug text-foreground">{alert.title}</p>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{alert.description}</p>
                <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground/90">
                  <span className="font-semibold text-foreground/80">{alert.service}</span>
                  <span aria-hidden="true"> · </span>
                  {alert.detectedAt ? (
                    <span title={formatDateTime(alert.detectedAt)}>{formatRelative(alert.detectedAt)}</span>
                  ) : (
                    <span>kondisi konfigurasi</span>
                  )}
                </p>
                <p className="mt-1 rounded-lg bg-white/70 px-2 py-1 text-[10px] leading-relaxed text-stone-600">
                  Dampak: {alert.impact}
                </p>

                <details className="mt-1.5 group">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[10px] font-semibold text-[var(--hafta-org-700)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35 rounded-full">
                    <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" aria-hidden="true" />
                    Bukti
                  </summary>
                  <p className="mt-1 rounded-lg bg-stone-50 px-2 py-1 text-[10px] leading-relaxed text-stone-600">
                    {alert.evidence}
                  </p>
                </details>

                {alert.action ? (
                  <Link
                    href={alert.action.href}
                    className="mt-1.5 inline-flex h-8 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] font-bold text-foreground transition-colors hover:bg-[var(--hafta-org-100)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35"
                  >
                    {alert.action.label}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>

          <p className="mt-2 flex items-center gap-1 text-[10px] text-muted-foreground">
            <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
            Urutan: severity tertinggi, lalu waktu deteksi terbaru.
          </p>
        </>
      )}
    </SectionPanel>
  );
}
