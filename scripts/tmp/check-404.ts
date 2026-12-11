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
  let current = 'login';
  page.on('console', (m) => { if (m.type() === 'error') console.log(current, 'CONSOLE', m.text().slice(0, 180)); });
  page.on('response', (r) => { if (r.status() >= 400) console.log(current, 'RESP', r.status(), r.url()); });

  await page.goto('http://localhost:3000/login');
  await page.locator('input[name="email"]').fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});

  for (const path of ['/dashboard', '/dashboard/users', '/dashboard/audit-logs']) {
    current = path;
    await page.goto(`http://localhost:3000${path}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(1200);
    const resources = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => (e as PerformanceResourceTiming).responseStatus >= 400).map((e) => `${(e as PerformanceResourceTiming).responseStatus} ${e.name}`));
    console.log(path, 'RESOURCE_404', resources);
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
