'use client';

import { useEffect, useRef } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatNumber, formatPercent } from '@/lib/observability/format';
import { cn } from '@/lib/utils';
import type { UserDistribution } from '@/server/queries/superadmin-dashboard';
import { SectionEmptyState, SectionPanel } from './section-panel';

const ROLE_COLORS: Record<string, string> = {
  SUPER_ADMIN: 'var(--hafta-950)',
  ADMIN: 'var(--hafta-400)',
  THERAPIST: 'var(--hafta-300)',
  STAFF: 'var(--hafta-600)',
  USER: 'var(--hafta-200)',
  TANPA_ROLE: '#a8a29e',
};

function roleColor(role: string): string {
  return ROLE_COLORS[role] ?? '#78716c';
}

/**
 * Distribusi Pengguna — donut chart dari agregasi database aktual.
 *
 * Akun v1 hanya memiliki satu `accountType`, sehingga bucket role bersifat
 * eksklusif dan total donut selalu sama dengan total akun.
 */
export function UserDistributionPanel({ users }: { users: UserDistribution }) {
  const hasData = users.state === 'ok' && users.roles.length > 0 && users.total > 0;
  const chartRef = useRef<HTMLDivElement>(null);

  // Recharts merender `<g tabindex="0">` untuk layer aksesibilitasnya. Donut ini
  // dekoratif (ringkasan teks disediakan terpisah), jadi subtree SVG dikeluarkan
  // dari accessibility tree dan urutan fokus. Observer diperlukan karena Recharts
  // membuat ulang node saat ukuran/data berubah.
  useEffect(() => {
    const container = chartRef.current;
    if (!container) return;

    const neutralise = () => {
      const svg = container.querySelector('svg');
      if (!svg) return;
      if (svg.getAttribute('aria-hidden') !== 'true') {
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
      }
      svg.querySelectorAll('[tabindex]').forEach((element) => {
        if (element.getAttribute('tabindex') !== '-1') element.setAttribute('tabindex', '-1');
      });
    };

    neutralise();
    const observer = new MutationObserver(neutralise);
    observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['tabindex'] });
    return () => observer.disconnect();
  }, [users.roles.length]);

  const summary = hasData
    ? `Total ${formatNumber(users.total)} akun. ${users.roles
        .map((role) => `${role.label}: ${formatNumber(role.count)} akun (${formatPercent(role.percentage)})`)
        .join('. ')}.`
    : 'Belum ada data distribusi pengguna.';

  return (
    <SectionPanel
      id="distribusi-pengguna"
      eyebrow="Pengguna"
      title="Distribusi Pengguna"
      description="Komposisi pengguna berdasarkan role dan status akun."
      footer={
        <p className="text-[10px] leading-relaxed text-muted-foreground/80">
          Akun terhapus tidak dihitung; akun suspended tetap dihitung pada role-nya. Satu akun hanya memiliki satu role
          pada model data saat ini.
        </p>
      }
    >
      {users.state === 'unavailable' ? (
        <SectionEmptyState
          tone="warning"
          title="Data pengguna tidak dapat dimuat."
          description="Silakan muat ulang halaman. Bagian dashboard lain tidak terpengaruh."
        />
      ) : !hasData ? (
        <SectionEmptyState
          title="Belum ada data pengguna yang tersedia."
          description="Distribusi akan tampil setelah ada akun terdaftar."
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-center">
            {/* Donut dekoratif: ringkasan aksesibel berada di paragraf sr-only
                di bawah chart. */}
            <div ref={chartRef} className="relative h-[132px] w-[132px] shrink-0" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Tooltip
                    cursor={false}
                    wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
                    contentStyle={{
                      borderRadius: '16px',
                      backgroundColor: '#fff',
                      border: '1px solid var(--hafta-line, #e7e5e4)',
                      boxShadow: '0 8px 24px rgba(24,23,0,0.08)',
                      fontSize: '12px',
                    }}
                    itemStyle={{ color: 'var(--hafta-ink, #181700)', fontWeight: 600 }}
                    formatter={(value, name) => {
                      const count = Number(value);
                      const percentage = users.total > 0 ? Math.round((count / users.total) * 1000) / 10 : 0;
                      return [`${formatNumber(count)} akun (${formatPercent(percentage)})`, String(name)];
                    }}
                  />
                  <Pie
                    data={users.roles.map((role) => ({
                      name: role.label,
                      value: role.count,
                      color: roleColor(role.role),
                    }))}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={42}
                    outerRadius={62}
                    paddingAngle={users.roles.length > 1 ? 3 : 0}
                    strokeWidth={0}
                    startAngle={90}
                    endAngle={-270}
                    isAnimationActive={false}
                  >
                    {users.roles.map((role) => (
                      <Cell key={role.role} fill={roleColor(role.role)} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-extrabold leading-none text-foreground">{formatNumber(users.total)}</span>
                <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
                  akun
                </span>
              </div>
            </div>

            <ul className="min-w-0 flex-1 space-y-1.5">
              {users.roles.map((role) => (
                <li key={role.role} className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-sm"
                    style={{ backgroundColor: roleColor(role.role) }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-foreground">
                    {role.label}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {formatNumber(role.count)} · {formatPercent(role.percentage)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <dl className="grid grid-cols-3 gap-2 border-t border-border/60 pt-2">
            {[
              { label: 'Aktif', value: users.active, tone: 'text-foreground' },
              { label: 'Nonaktif', value: users.suspended, tone: 'text-[var(--hafta-red-700)]' },
              { label: 'Belum verifikasi', value: users.unverified, tone: 'text-[var(--hafta-700)]' },
            ].map((stat) => (
              <div key={stat.label} className="rounded-xl bg-[var(--hafta-surface-soft)] px-2 py-1.5">
                <dt className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">{stat.label}</dt>
                <dd className={cn('mt-0.5 text-sm font-extrabold tabular-nums', stat.tone)}>
                  {formatNumber(stat.value)}
                </dd>
              </div>
            ))}
          </dl>

          <p className="sr-only">{summary}</p>
        </div>
      )}
    </SectionPanel>
  );
}
