import { chromium } from '@playwright/test';
import fs from 'node:fs';

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[m[1]] = v;
  }
  return env;
}

const BASE = 'http://localhost:3100';
const OUT = 'docs/reports/superadmin-system-control-center/evidence';

async function main() {
  const env = readEnv();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      return original.call(this, key);
    };
    // @ts-expect-error test hook
    window.__lcp = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        // @ts-expect-error test hook
        window.__lcp = (entry as PerformanceEntry).startTime;
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    // @ts-expect-error test hook
    window.__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) {
          // @ts-expect-error test hook
          window.__cls += shift.value;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const page = await context.newPage();

  await page.goto(`${BASE}/login`);
  await page.locator('input[name="email"]').fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});

  const runs: Array<Record<string, number>> = [];
  for (let i = 0; i < 4; i += 1) {
    let requests = 0;
    const counter = () => { requests += 1; };
    page.on('request', counter);
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Infrastruktur & Integrasi' }).waitFor({ timeout: 60000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    page.off('request', counter);
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      // @ts-expect-error test hook
      const lcp = window.__lcp as number;
      // @ts-expect-error test hook
      const cls = window.__cls as number;
      return {
        ttfbMs: nav ? Math.round(nav.responseStart) : -1,
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : -1,
        loadMs: nav ? Math.round(nav.loadEventEnd) : -1,
        lcpMs: Math.round(lcp),
        cls: Number(cls.toFixed(4)),
        resources: performance.getEntriesByType('resource').length,
      };
    });
    runs.push({ run: i + 1, requests, ...metrics });
  }

  // Skeleton capture: throttle network then navigate client-side.
  const client = await context.newCDPSession(page);
  await page.goto(`${BASE}/dashboard/users`, { waitUntil: 'networkidle' });
  await client.send('Network.enable');
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 900,
    downloadThroughput: 200 * 1024,
    uploadThroughput: 200 * 1024,
  });
  await page.getByRole('link', { name: 'Beranda' }).first().click().catch(() => {});
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/after/loading-skeleton-1440.png` });
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });

  fs.mkdirSync(`${OUT}/performance`, { recursive: true });
  fs.writeFileSync(`${OUT}/performance/production-measurements.json`, JSON.stringify({ baseUrl: BASE, runs }, null, 2));
  console.log(JSON.stringify({ runs }, null, 2));
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
