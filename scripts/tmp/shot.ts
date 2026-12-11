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
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) {
        return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      }
      return original.call(this, key);
    };
  });
  const page = await context.newPage();
  const notFound: string[] = [];
  page.on('requestfinished', async (request) => {
    const response = await request.response();
    if (response && response.status() === 404) notFound.push(request.url());
  });
  await page.goto('http://localhost:3000/login');
  await page.locator('input[name="email"]').fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.goto('http://localhost:3000/dashboard', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Infrastruktur & Integrasi' }).waitFor({ timeout: 60000 });
  await page.evaluate(() => document.querySelectorAll('nextjs-portal').forEach((e) => e.remove()));
  await page.waitForTimeout(500);
  fs.mkdirSync('/tmp/hafta-shots', { recursive: true });
  await page.screenshot({ path: '/tmp/hafta-shots/desktop-full.png', fullPage: true });
  await page.screenshot({ path: '/tmp/hafta-shots/desktop-viewport.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: '/tmp/hafta-shots/mobile-full.png', fullPage: true });
  console.log('404s:', notFound);
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
