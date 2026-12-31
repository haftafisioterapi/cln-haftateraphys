import type { Role } from './roles';

type DashboardRouteRule = {
  pattern: RegExp;
  roles: readonly Role[];
};

const ALL_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ADMIN', 'THERAPIST', 'STAFF', 'USER'];
const STAFF_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ADMIN', 'THERAPIST', 'STAFF'];
const CLINICAL_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ADMIN', 'THERAPIST', 'USER'];
const ADMIN_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ADMIN'];
const USER_CREATE_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ADMIN', 'THERAPIST'];
const USER_LIST_ROLES: readonly Role[] = ['SUPER_ADMIN', 'ADMIN', 'STAFF'];

const ROUTE_RULES: readonly DashboardRouteRule[] = [
  { pattern: /^\/dashboard$/, roles: ALL_ROLES },
  // Halaman error in-shell: harus dapat dirender di dalam dashboard shell untuk
  // semua role tanpa membuka resource lain.
  { pattern: /^\/dashboard\/forbidden(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/status(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/profile(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/patients(?:\/|$)/, roles: STAFF_ROLES },
  { pattern: /^\/dashboard\/calendar-events(?:\/|$)/, roles: ADMIN_ROLES },
  { pattern: /^\/dashboard\/calendar(?:\/|$)/, roles: STAFF_ROLES },
  { pattern: /^\/dashboard\/users\/add(?:\/|$)/, roles: USER_CREATE_ROLES },
  { pattern: /^\/dashboard\/users(?:\/|$)/, roles: USER_LIST_ROLES },
  { pattern: /^\/dashboard\/audit-logs(?:\/|$)/, roles: ADMIN_ROLES },
  { pattern: /^\/dashboard\/settings(?:\/|$)/, roles: ['SUPER_ADMIN'] },
  { pattern: /^\/dashboard\/maintenance(?:\/|$)/, roles: ['SUPER_ADMIN'] },
  { pattern: /^\/dashboard\/backup-recovery(?:\/|$)/, roles: ['SUPER_ADMIN'] },
  { pattern: /^\/dashboard\/progress(?:\/|$)/, roles: CLINICAL_ROLES },
  { pattern: /^\/dashboard\/appointments\/new(?:\/|$)/, roles: STAFF_ROLES },
  { pattern: /^\/dashboard\/therapist-schedule(?:\/|$)/, roles: ['SUPER_ADMIN', 'ADMIN', 'THERAPIST'] },
  { pattern: /^\/dashboard\/appointments(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/intake(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/history(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/notifications(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/consent(?:\/|$)/, roles: ['USER'] },
  { pattern: /^\/dashboard\/exercises(?:\/|$)/, roles: ['USER'] },
  // Pasien hanya melihat dokumennya yang dibagikan; scope ditegakkan di query.
  { pattern: /^\/dashboard\/documents(?:\/|$)/, roles: ALL_ROLES },
  { pattern: /^\/dashboard\/security(?:\/|$)/, roles: ALL_ROLES },
  // Perangkat & sesi aktif: layanan mandiri untuk semua role (data sendiri).
  { pattern: /^\/dashboard\/sessions(?:\/|$)/, roles: ALL_ROLES },
];

export function canAccessDashboardPath(role: Role, pathname: string) {
  const normalized = pathname.split('?')[0]?.replace(/\/+$/, '') || '/dashboard';
  const rule = ROUTE_RULES.find((item) => item.pattern.test(normalized));
  return rule ? rule.roles.includes(role) : false;
}

/**
 * Path yang memang punya aturan dashboard.
 *
 * Dipakai layout untuk membedakan dua kasus:
 * - route dikenal tetapi role tidak berizin -> 404 disclosure-safe in-shell;
 * - route tidak dikenal -> biarkan catch-all `[...unmatched]` memanggil
 *   `notFound()` sehingga respons HTTP tetap 404 dan shell tetap tampil.
 */
export function isKnownDashboardPath(pathname: string) {
  const normalized = pathname.split('?')[0]?.replace(/\/+$/, '') || '/dashboard';
  return ROUTE_RULES.some((item) => item.pattern.test(normalized));
}
