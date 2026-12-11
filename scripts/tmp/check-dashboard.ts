import { chromium } from '@playwright/test';
import fs from 'node:fs';

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[match[1]] = value;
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
  const bad: string[] = [];
  const errors: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400) bad.push(`${response.status()} ${response.url()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console ${message.text().slice(0, 300)}`);
  });

  await page.goto('http://localhost:3000/login');
  await page.locator('input[name="email"]').fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});

  const started = Date.now();
  await page.goto('http://localhost:3000/dashboard', { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Infrastruktur & Integrasi' }).waitFor({ timeout: 60000 });
  const ttfbish = Date.now() - started;
  await page.waitForLoadState('networkidle').catch(() => {});
  const total = Date.now() - started;

  console.log(JSON.stringify({ renderMs: ttfbish, totalMs: total, bad, errors }, null, 2));
  const html = await page.content();
  fs.writeFileSync('/tmp/superadmin-dashboard.html', html);
  await browser.close();
}
main().catch((error) => { console.error(error); process.exit(1); });
