'use client';

import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/lib/observability/format';
import type { SystemActivityTrend } from '@/server/queries/superadmin-dashboard';
import { SectionEmptyState, SectionPanel } from './section-panel';

type Period = '7' | '30';

const SERIES_STYLE = [
  { key: 'login', label: 'Login berhasil', color: 'var(--hafta-300)', dash: undefined },
  { key: 'admin', label: 'Aksi administrasi', color: 'var(--hafta-ink)', dash: undefined },
  { key: 'security', label: 'Event keamanan', color: 'var(--hafta-red-500)', dash: '4 4' },
] as const;

function periodTotals(buckets: SystemActivityTrend['buckets']) {
  return buckets.reduce(
    (accumulator, bucket) => ({
      login: accumulator.login + bucket.login,
      admin: accumulator.admin + bucket.admin,
      security: accumulator.security + bucket.security,
    }),
    { login: 0, admin: 0, security: 0 },
  );
}

/**
 * Tren Aktivitas Sistem — menggantikan tren operasional klinis.
 *
 * Satu agregasi 30 hari di server; periode 7 hari adalah potongan data yang sama
 * sehingga tidak ada request tambahan dan tidak mungkin terjadi double count.
 * Bucket harian memakai Asia/Jakarta.
 */
export function SystemActivityPanel({ trend }: { trend: SystemActivityTrend }) {
  const [period, setPeriod] = useState<Period>('7');

  const visibleBuckets = useMemo(
    () => (period === '7' ? trend.buckets.slice(-7) : trend.buckets),
    [period, trend.buckets],
  );
  const totals = useMemo(() => periodTotals(visibleBuckets), [visibleBuckets]);
  const hasActivity = totals.login + totals.admin + totals.security > 0;

  const periodLabel = period === '7' ? '7 hari terakhir' : '30 hari terakhir';

  return (
    <SectionPanel
      id="tren-aktivitas-sistem"
      eyebrow="Aktivitas"
      title="Tren Aktivitas Sistem"
      description="Pantau aktivitas autentikasi dan administrasi dalam periode tertentu."
      action={
        <div
          role="group"
          aria-label="Pilih periode tren aktivitas"
          className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--hafta-50)] p-0.5"
        >
          {(['7', '30'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
              className={cn(
                'inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35',
                period === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value} Hari
            </button>
          ))}
        </div>
      }
      footer={
        <p className="text-[10px] leading-relaxed text-muted-foreground/80">
          Batas hari memakai zona {trend.timezone}. Hari tanpa event dihitung nol karena telemetri lengkap. Login gagal
          belum dicatat aplikasi sehingga tidak ditampilkan sebagai angka nol.
        </p>
      }
    >
      <div>
        {trend.state === 'unavailable' ? (
          <SectionEmptyState
            tone="warning"
            title="Aktivitas sistem tidak dapat dimuat. Silakan coba kembali."
            description="Data audit tidak tersedia pada permintaan ini. Bagian dashboard lain tetap dapat digunakan."
          />
        ) : !hasActivity ? (
          <SectionEmptyState
            title="Belum ada aktivitas sistem pada periode ini."
            description={`Tidak ada event tercatat pada ${periodLabel}.`}
          />
        ) : (
          <div className="space-y-2">
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1" aria-label="Legenda tren aktivitas">
              {SERIES_STYLE.map((series) => (
                <li key={series.key} className="flex items-center gap-1.5 text-[10px] font-semibold text-foreground">
                  <span
                    className="h-0.5 w-4 shrink-0 rounded-full"
                    style={{
                      backgroundColor: series.color,
                      backgroundImage: series.dash
                        ? `repeating-linear-gradient(90deg, ${series.color} 0 3px, transparent 3px 6px)`
                        : undefined,
                    }}
                    aria-hidden="true"
                  />
                  {series.label}
                  <span className="tabular-nums text-muted-foreground">{formatNumber(totals[series.key])}</span>
                </li>
              ))}
            </ul>

            <div className="h-[190px] w-full" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={visibleBuckets}
                  accessibilityLayer={false}
                  margin={{ top: 8, right: 6, left: -26, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f5f5f4" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 9, fill: '#78716c' }}
                    tickLine={false}
                    axisLine={false}
                    interval={period === '7' ? 0 : 4}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 9, fill: '#78716c' }}
                    width={28}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '16px',
                      backgroundColor: '#fff',
                      border: '1px solid var(--hafta-line, #e7e5e4)',
                      boxShadow: '0 8px 24px rgba(24,23,0,0.08)',
                      fontSize: '12px',
                    }}
                    itemStyle={{ color: 'var(--hafta-ink, #181700)', fontWeight: 600 }}
                    labelFormatter={(label) => `Tanggal ${label}`}
                  />
                  {SERIES_STYLE.map((series) => (
                    <Area
                      key={series.key}
                      type="monotone"
                      dataKey={series.key}
                      name={series.label}
                      stroke={series.color}
                      strokeWidth={2}
                      strokeDasharray={series.dash}
                      fill={series.key === 'login' ? 'var(--hafta-300)' : 'transparent'}
                      fillOpacity={series.key === 'login' ? 0.12 : 0}
                      dot={false}
                      activeDot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <p className="text-[10px] text-muted-foreground">
              Periode: {periodLabel} · total {formatNumber(totals.login + totals.admin + totals.security)} event
            </p>

            {/* `sr-only` pada <table> tidak menyusutkan min-content table,
                  sehingga dapat menambah lebar halaman. Wrapper div yang
                  di-clip menjaga aksesibilitas tanpa overflow horizontal. */}
            <div className="sr-only">
              <table>
                <caption>Data tren aktivitas sistem {periodLabel}</caption>
                <thead>
                  <tr>
                    <th scope="col">Tanggal</th>
                    <th scope="col">Login berhasil</th>
                    <th scope="col">Aksi administrasi</th>
                    <th scope="col">Event keamanan</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleBuckets.map((bucket) => (
                    <tr key={bucket.date}>
                      <th scope="row">{bucket.date}</th>
                      <td>{bucket.login}</td>
                      <td>{bucket.admin}</td>
                      <td>{bucket.security}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </SectionPanel>
  );
}
