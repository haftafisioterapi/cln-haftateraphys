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

  for (const [w, h] of [[320, 568], [375, 812], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('http://localhost:3000/dashboard', { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const info = await page.evaluate(() => {
      const card = document.querySelector('#perlu-ditindaklanjuti');
      const viewport = document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]');
      const items = document.querySelectorAll('#perlu-ditindaklanjuti li');
      const item = items[0];
      const section = (sel) => {
        const el = document.querySelector(sel);
        return el ? Math.round(el.getBoundingClientRect().height) : null;
      };
      return {
        cardWidth: card ? Math.round(card.getBoundingClientRect().width) : null,
        cardHeight: card ? Math.round(card.getBoundingClientRect().height) : null,
        itemHeight: item ? Math.round(item.getBoundingClientRect().height) : null,
        items: items.length,
        viewport: viewport ? { ch: viewport.clientHeight, sh: viewport.scrollHeight, tab: viewport.getAttribute('tabindex') } : null,
        distribution: section('#distribusi-pengguna'),
        backup: section('#backup-recovery'),
        integrations: section('#infrastruktur-integrasi'),
        trend: section('#tren-aktivitas-sistem'),
        activity: section('#aktivitas-sistem-terbaru'),
        clinical: section('#ringkasan-operasional-klinik'),
        pageWidth: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    console.log(`${w}x${h}`, JSON.stringify(info));
  }
  await browser.close();
})();
