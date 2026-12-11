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
  });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 400)); });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 400)));
  await page.goto('http://localhost:3000/login');
  await page.locator('input[name="email"]').fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.goto('http://localhost:3000/dashboard', { waitUntil: 'networkidle' });
  const trend = page.getByRole('heading', { name: 'Tren Aktivitas Sistem' }).first().locator('xpath=ancestor::*[@data-slot="card"][1]');
  await trend.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const info = await page.evaluate(() => {
    const surfaces = Array.from(document.querySelectorAll('.recharts-surface'));
    const wrappers = Array.from(document.querySelectorAll('.recharts-responsive-container'));
    return {
      surfaces: surfaces.map((s) => ({ w: s.getBoundingClientRect().width, h: s.getBoundingClientRect().height, paths: s.querySelectorAll('path').length })),
      wrappers: wrappers.map((w) => ({ w: w.getBoundingClientRect().width, h: w.getBoundingClientRect().height })),
      hasSvg: document.querySelectorAll('svg.recharts-surface').length,
    };
  });
  console.log('surfaces', JSON.stringify(info));
  await trend.screenshot({ path: '/tmp/hafta-shots/trend.png' });
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
