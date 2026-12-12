const { chromium } = require('@playwright/test');
const fs = require('fs');
function readEnv() {
  const env = {};
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[m[1]] = v;
  }
  return env;
}
(async () => {
  const env = readEnv();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      return original.call(this, key);
    };
  });
  const page = await context.newPage();
  await page.goto('http://localhost:3000/login', { waitUntil: 'networkidle' });
  await page.locator('input[name="email"]').first().fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').first().fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).first().click();
  await page.waitForURL(/\/dashboard/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 2000 }).catch(() => {});
  await page.goto('http://localhost:3000/dashboard', { waitUntil: 'networkidle' });
  const samples = [];
  for (let i = 0; i < 6; i += 1) {
    samples.push(await page.evaluate(() => {
      const vp = document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]');
      const bar = document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
      const root = document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area"]');
      return {
        tab: vp?.getAttribute('tabindex'),
        ch: vp?.clientHeight, sh: vp?.scrollHeight,
        vpAttrs: vp ? Object.fromEntries(Array.from(vp.attributes).filter(a => a.name.startsWith('data-')).map(a => [a.name, a.value])) : null,
        bar: bar ? { display: getComputedStyle(bar).display, h: Math.round(bar.getBoundingClientRect().height), dataHidden: bar.getAttribute('data-hidden') } : null,
        rootStyle: root ? { overflow: getComputedStyle(root).overflow, maxH: getComputedStyle(root).maxHeight, h: Math.round(root.getBoundingClientRect().height) } : null,
      };
    }));
    await page.waitForTimeout(500);
  }
  console.log(JSON.stringify(samples, null, 1));
  await browser.close();
})();
