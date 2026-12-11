import { chromium, type Page } from '@playwright/test';
import fs from 'node:fs';
import { totp } from './totp-lib';

const BASE = 'http://localhost:3100';
const OUT = 'docs/reports/superadmin-system-control-center/evidence';
const SECRET = process.env.E2E_TOTP_SECRET ?? '';

async function login(page: Page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.locator('input[name="email"]').first().fill('superadmin@dummy.hafta.test');
  await page.locator('input[name="password"]').first().fill('DummySuperAdmin!2026');
  await page.getByRole('button', { name: /masuk/i }).first().click();
  const codeInput = page.locator('input#twoFactorCode, input[name="code"]');
  await codeInput.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  if (await codeInput.count()) {
    await codeInput.first().fill(totp(SECRET));
    await page.getByRole('button', { name: /verifikasi|masuk/i }).first().click();
  }
  await page.waitForURL(/\/dashboard(?!\/login)/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});
}

function p95(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}
function p75(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.75) - 1)];
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    // @ts-expect-error test hook
    window.__lcp = 0;
    new PerformanceObserver((list) => { for (const e of list.getEntries()) { /* @ts-expect-error test hook */ window.__lcp = e.startTime; } }).observe({ type: 'largest-contentful-paint', buffered: true });
    // @ts-expect-error test hook
    window.__cls = 0;
    new PerformanceObserver((list) => { for (const e of list.getEntries()) { const s = e as PerformanceEntry & { value: number; hadRecentInput: boolean }; if (!s.hadRecentInput) { /* @ts-expect-error test hook */ window.__cls += s.value; } } }).observe({ type: 'layout-shift', buffered: true });
  });
  await login(page);

  const runs: Array<Record<string, number>> = [];
  for (let i = 0; i < 10; i += 1) {
    let requests = 0;
    const counter = () => { requests += 1; };
    page.on('request', counter);
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Infrastruktur & Integrasi' }).waitFor({ timeout: 60000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    page.off('request', counter);
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      return {
        // @ts-expect-error test hook
        lcp: (window.__lcp as number),
        // @ts-expect-error test hook
        cls: (window.__cls as number),
        serverResponse: nav.responseStart - nav.requestStart,
        transfer: nav.transferSize,
        resources: performance.getEntriesByType('resource').length,
      };
    });
    runs.push({
      run: i + 1,
      requests,
      serverResponseMs: Math.round(metrics.serverResponse),
      lcpMs: Math.round(metrics.lcp),
      cls: Number(metrics.cls.toFixed(4)),
      transferKb: Math.round(metrics.transfer / 1024),
      resources: metrics.resources,
    });
  }

  const server = runs.map((r) => r.serverResponseMs);
  const lcp = runs.map((r) => r.lcpMs);
  const summary = {
    environment: 'production build (`next build` + `next start`, NODE_ENV=production) on localhost',
    browser: 'Google Chrome (Playwright channel=chrome, headless)',
    os: process.platform,
    viewport: '1440x900',
    network: 'loopback, no throttling',
    cacheState: 'warm server module cache; cold per navigation browser cache',
    sampleSize: runs.length,
    note: 'Production enforces MFA for SUPER_ADMIN; measurement used synthetic account superadmin@dummy.hafta.test with TOTP enrolled.',
    serverResponse: { p50: server.sort((a, b) => a - b)[4], p95: p95(server), max: Math.max(...server) },
    lcp: { p75: p75(lcp), max: Math.max(...lcp) },
    cls: { max: Math.max(...runs.map((r) => r.cls)) },
    requests: { min: Math.min(...runs.map((r) => r.requests)), max: Math.max(...runs.map((r) => r.requests)) },
    runs,
  };
  fs.writeFileSync(`${OUT}/performance/production-measurements.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ serverResponse: summary.serverResponse, lcp: summary.lcp, cls: summary.cls, requests: summary.requests }, null, 2));

  // Accessibility scan with axe-core injected at runtime (no dependency added).
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle' });
  let axeReport: unknown = null;
  try {
    await page.addScriptTag({ url: 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js', timeout: 20000 });
    axeReport = await page.evaluate(async () => {
      // @ts-expect-error injected global
      const results = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      return {
        violations: results.violations.map((violation: { id: string; impact: string; nodes: unknown[] }) => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.length,
        })),
        passes: results.passes.length,
      };
    });
  } catch (error) {
    axeReport = { error: error instanceof Error ? error.message : String(error) };
  }
  fs.mkdirSync(`${OUT}/accessibility`, { recursive: true });
  fs.writeFileSync(`${OUT}/accessibility/axe-results.json`, JSON.stringify(axeReport, null, 2));
  console.log('axe', JSON.stringify(axeReport));
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
