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
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      return original.call(this, key);
    };
  });
  await page.goto('http://localhost:3000/login', { waitUntil: 'networkidle' });
  await page.locator('input[name="email"]').first().fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').first().fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).first().click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.goto('http://localhost:3000/dashboard', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const info = await page.evaluate(() => {
    const path = document.querySelector('path.recharts-sector');
    if (!path) return null;
    const chain: string[] = [];
    let node: Element | null = path;
    while (node && chain.length < 8) {
      chain.push(`${node.tagName}[aria-hidden=${node.getAttribute('aria-hidden')}][tabindex=${node.getAttribute('tabindex')}]`);
      node = node.parentElement;
    }
    return { chain, g: document.querySelectorAll('g[tabindex="0"]').length };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
