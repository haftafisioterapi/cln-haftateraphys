import { Activity, ClipboardList, FilePenLine, Users } from 'lucide-react';
import { formatNumber } from '@/lib/observability/format';
import type { ClinicalOperationsSummary } from '@/server/queries/superadmin-dashboard';
import { SectionEmptyState, SectionPanel } from './section-panel';

const METRICS = [
  {
    key: 'activePatients',
    label: 'Pasien aktif',
    hint: 'Kasus ACTIVE + INTAKE yang belum diarsipkan',
    icon: Users,
  },
  {
    key: 'todaySessions',
    label: 'Sesi hari ini',
    hint: 'Jadwal hari ini (WIB), tanpa yang dibatalkan',
    icon: Activity,
  },
  {
    key: 'draftRecords',
    label: 'Rekam medis draft',
    hint: 'Belum difinalisasi dan tidak superseded',
    icon: FilePenLine,
  },
  {
    key: 'submittedIntakes',
    label: 'Intake menunggu',
    hint: 'Status SUBMITTED / UNDER_REVIEW',
    icon: ClipboardList,
  },
] as const;

/**
 * Ringkasan Operasional Klinik — secondary overview agregat.
 *
 * Hanya angka agregat; tidak ada identitas pasien, detail diagnosis, atau
 * daftar rekam medis. Kalender terapi dan appointment bukan aksi utama
 * Superadmin dan tidak ditampilkan di sini.
 */
export function ClinicalOperationsPanel({ clinical }: { clinical: ClinicalOperationsSummary }) {
  const unavailable = clinical.state === 'unavailable';

  return (
    <SectionPanel
      id="ringkasan-operasional-klinik"
      eyebrow="Sekunder"
      title="Ringkasan Operasional Klinik"
      description="Ringkasan aktivitas klinik untuk pengawasan operasional."
      footer={
        <p className="text-[10px] leading-relaxed text-muted-foreground/80">
          Data agregat tanpa identitas pasien. Detail klinis tetap hanya dapat dibuka melalui permission klinis
          eksplisit.
        </p>
      }
    >
      {unavailable ? (
        <SectionEmptyState
          tone="warning"
          title="Ringkasan klinik tidak dapat dimuat."
          description="Data operasional klinik tidak tersedia pada permintaan ini."
        />
      ) : (
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {METRICS.map((metric) => {
            const Icon = metric.icon;
            const value = clinical[metric.key];
            return (
              <div
                key={metric.key}
                className="rounded-2xl border border-border/60 bg-[var(--hafta-surface-soft)] px-3 py-2.5"
              >
                <dt className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wide text-muted-foreground">
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  {metric.label}
                </dt>
                <dd className="mt-1">
                  <span className="block text-xl font-extrabold leading-none text-foreground">
                    {value === null ? '—' : formatNumber(value)}
                  </span>
                  <span className="mt-1 block text-[10px] leading-snug text-muted-foreground">{metric.hint}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </SectionPanel>
  );
}
