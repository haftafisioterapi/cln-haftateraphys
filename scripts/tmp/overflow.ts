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
  const context = await browser.newContext({ viewport: { width: 320, height: 568 } });
  await context.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      return original.call(this, key);
    };
  });
  const page = await context.newPage();
  await page.goto('http://localhost:3000/login');
  await page.locator('input[name="email"]').fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});

  for (const path of ['/dashboard', '/dashboard/users']) {
    await page.goto(`http://localhost:3000${path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const result = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const offenders: string[] = [];
      document.querySelectorAll<HTMLElement>('body *').forEach((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.right > width + 1) {
          const style = window.getComputedStyle(element);
          offenders.push(
            `${element.tagName.toLowerCase()}.${(element.className || '').toString().slice(0, 90)} right=${Math.round(rect.right)} w=${Math.round(rect.width)} overflowX=${style.overflowX}`,
          );
        }
      });
      return { width, scrollWidth: document.documentElement.scrollWidth, offenders: offenders.slice(0, 25) };
    });
    console.log(path, JSON.stringify(result, null, 2));
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
