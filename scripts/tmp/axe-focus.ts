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
    const wrapper = document.querySelector('.h-\\[132px\\]');
    if (!wrapper) return null;
    const all = Array.from(wrapper.querySelectorAll<HTMLElement>('*'));
    const focusable = all.filter((el) => el.tabIndex >= 0 || ['A','BUTTON','INPUT','SELECT','TEXTAREA'].includes(el.tagName));
    const svg = wrapper.querySelector('svg');
    return {
      focusable: focusable.map((el) => ({ tag: el.tagName, tabindex: el.getAttribute('tabindex'), role: el.getAttribute('role'), cls: el.className?.toString().slice(0, 60) })),
      svg: svg ? { tabindex: svg.getAttribute('tabindex'), role: svg.getAttribute('role'), focusable: svg.getAttribute('focusable'), ariaHidden: svg.getAttribute('aria-hidden') } : null,
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
