import { AttentionQueuePanel } from '@/components/dashboard/superadmin/attention-queue-panel';
import type { AttentionQueue } from '@/server/queries/superadmin-dashboard';
import type { SystemAlert } from '@/lib/observability/alert-policy';

/**
 * TEMPORARY verification harness (deleted after layout testing).
 * Renders the real AttentionQueuePanel with synthetic alert counts so the
 * scroll-area behaviour can be measured for 0/1/2/3/5/10/50 items.
 */

const SEVERITIES = ['P1', 'P2', 'P3', 'P2', 'P1', 'P3'] as const;

function buildAlerts(count: number): SystemAlert[] {
  return Array.from({ length: count }, (_, index) => {
    const severity = SEVERITIES[index % SEVERITIES.length];
    return {
      id: `fixture.alert-${index + 1}`,
      domain: 'backup',
      severity,
      title: `Temuan sintetis ${index + 1}: konfigurasi layanan perlu ditinjau`,
      description:
        'Deskripsi sintetis untuk mengukur tinggi kartu alert dengan panjang teks yang mewakili kondisi nyata pada dashboard.',
      impact: 'Dampak sintetis: perlindungan data dan ketersediaan layanan dapat terpengaruh bila dibiarkan.',
      service: 'Layanan uji',
      detectedAt: new Date(Date.now() - (index + 1) * 3_600_000).toISOString(),
      state: 'OPEN',
      action: { label: 'Buka tindakan', href: '/dashboard/backup-recovery' },
      evidence: `Bukti sintetis ${index + 1}: baris audit dan status integrasi dipakai untuk verifikasi layout.`,
    } satisfies SystemAlert;
  });
}

export default async function QaAlertScrollPage({
  searchParams,
}: {
  searchParams: Promise<{ count?: string }>;
}) {
  const params = await searchParams;
  const requested = Number(params.count ?? '5');
  const count = Number.isFinite(requested) ? Math.max(0, Math.min(50, Math.trunc(requested))) : 5;
  const alerts = buildAlerts(count);
  const counts = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const alert of alerts) counts[alert.severity] += 1;

  const attention: AttentionQueue = {
    state: alerts.length > 0 ? 'ok' : 'empty',
    alerts,
    counts,
    highestSeverity: alerts[0]?.severity ?? null,
    coverage: { database: true, backup: true, security: true, maintenance: true },
    monitoringConfigured: true,
    acknowledgmentSupported: false,
    checkedAt: new Date().toISOString(),
    stale: false,
    errors: [],
  };

  return (
    <main className="mx-auto max-w-md p-4">
      <AttentionQueuePanel attention={attention} />
    </main>
  );
}
