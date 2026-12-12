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
const VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568 },
  { name: 'mobile-375', width: 375, height: 812 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'tablet-1024', width: 1024, height: 768 },
  { name: 'laptop-1280', width: 1280, height: 800 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'fullhd-1920', width: 1920, height: 1080 },
];
(async () => {
  const env = readEnv();
  fs.mkdirSync('/tmp/alert-scroll-shots', { recursive: true });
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
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));

  await page.goto('http://localhost:3000/login', { waitUntil: 'domcontentloaded', timeout: 240000 });
  await page.locator('input[name="email"]').first().fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').first().fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).first().click();
  await page.waitForURL(/\/dashboard/, { timeout: 120000, waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /lewati/i }).first().click({ timeout: 3000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).first().click({ timeout: 3000 }).catch(() => {});

  const failures = [];
  const results = [];
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('http://localhost:3000/dashboard', { waitUntil: 'domcontentloaded', timeout: 240000 });
    await page.locator('#perlu-ditindaklanjuti').waitFor({ timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]')?.hasAttribute('data-has-overflow-y'), undefined, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(400);

    const read = () => page.evaluate(() => {
      const card = document.querySelector('#perlu-ditindaklanjuti');
      const counters = card?.querySelector('[data-slot="card-content"] > div:first-child');
      const footer = Array.from(card?.querySelectorAll('p') ?? []).find((p) => p.textContent?.startsWith('Urutan:'));
      const vpEl = card?.querySelector('[data-slot="scroll-area-viewport"]');
      const items = card?.querySelectorAll('li') ?? [];
      const rect = (el) => (el ? { top: Math.round(el.getBoundingClientRect().top), height: Math.round(el.getBoundingClientRect().height) } : null);
      const vpRect = vpEl?.getBoundingClientRect();
      const visible = vpRect ? Array.from(items).filter((li) => { const b = li.getBoundingClientRect(); return b.top >= vpRect.top - 1 && b.bottom <= vpRect.bottom + 1; }).length : 0;
      return {
        pageOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        card: rect(card), counters: rect(counters), footer: rect(footer),
        viewport: vpEl ? {
          ch: vpEl.clientHeight, sh: vpEl.scrollHeight, cw: vpEl.clientWidth, sw: vpEl.scrollWidth,
          top: Math.round(vpEl.getBoundingClientRect().top),
          tab: vpEl.getAttribute('tabindex'), label: vpEl.getAttribute('aria-label'),
          maxH: getComputedStyle(card.querySelector('[data-slot="scroll-area"]')).maxHeight,
          height: Math.round(card.querySelector('[data-slot="scroll-area"]').getBoundingClientRect().height),
        } : null,
        items: items.length, visible,
        statusBar: card?.querySelectorAll('details').length ?? 0,
        sections: ['infrastruktur-integrasi','tren-aktivitas-sistem','distribusi-pengguna','aktivitas-sistem-terbaru','backup-recovery','ringkasan-operasional-klinik'].map((id) => Boolean(document.getElementById(id))),
      };
    });

    const initial = await read();
    if (initial.pageOverflowX > 0) failures.push(`${vp.name}: page overflow-x ${initial.pageOverflowX}`);
    if (initial.viewport && initial.viewport.sw > initial.viewport.cw + 1) failures.push(`${vp.name}: viewport overflow-x`);
    if (initial.sections.some((ok) => !ok)) failures.push(`${vp.name}: a dashboard section is missing`);
    if (initial.viewport && initial.viewport.height > parseFloat(initial.viewport.maxH) + 1) failures.push(`${vp.name}: scroll area exceeds max-height`);

    if (initial.viewport) {
      await page.evaluate(() => {
        const el = document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]');
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(300);
      const scrolled = await read();
      for (const key of ['card', 'counters', 'footer']) {
        if (initial[key] && scrolled[key] && Math.abs(initial[key].top - scrolled[key].top) > 1) failures.push(`${vp.name}: ${key} moved on scroll`);
      }
      const lastVisible = await page.evaluate(() => {
        const card = document.querySelector('#perlu-ditindaklanjuti');
        const vpEl = card.querySelector('[data-slot="scroll-area-viewport"]');
        const items = card.querySelectorAll('li');
        const last = items[items.length - 1].getBoundingClientRect();
        const box = vpEl.getBoundingClientRect();
        return last.bottom <= box.bottom + 1 && last.top >= box.top - 1;
      });
      if (!lastVisible) failures.push(`${vp.name}: last alert not reachable`);

      // Keyboard: viewport focus + PageUp, then focus last action.
      await page.evaluate(() => {
        const el = document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]');
        el.scrollTop = 0;
        el.focus();
      });
      const tab = await page.evaluate(() => document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]').getAttribute('tabindex'));
      if (tab !== '0') failures.push(`${vp.name}: scroll viewport not focusable (tabindex=${tab})`);
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(400);
      const kbd = await page.evaluate(() => document.querySelector('#perlu-ditindaklanjuti [data-slot="scroll-area-viewport"]').scrollTop);
      if (!(kbd > 0)) failures.push(`${vp.name}: PageDown did not scroll`);

      const focusCheck = await page.evaluate(() => {
        const card = document.querySelector('#perlu-ditindaklanjuti');
        const el = card.querySelector('[data-slot="scroll-area-viewport"]');
        el.scrollTop = 0;
        const links = el.querySelectorAll('a');
        const last = links[links.length - 1];
        last.focus();
        const b = last.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return { inside: b.top >= box.top - 1 && b.bottom <= box.bottom + 1, scrollTop: Math.round(el.scrollTop) };
      });
      if (!focusCheck.inside) failures.push(`${vp.name}: focused action not visible`);

      // Expand evidence: card height must stay capped and page must not jump.
      const pageY = await page.evaluate(() => window.scrollY);
      await page.locator('#perlu-ditindaklanjuti details summary').first().click();
      await page.waitForTimeout(300);
      const expanded = await read();
      if (Math.abs(expanded.card.height - initial.card.height) > 2) failures.push(`${vp.name}: card grew on evidence expand (${initial.card.height}->${expanded.card.height})`);
      const pageY2 = await page.evaluate(() => window.scrollY);
      if (Math.abs(pageY2 - pageY) > 1) failures.push(`${vp.name}: page jumped on expand`);
      if (initial.viewport.sh > initial.viewport.ch && expanded.viewport.sh <= initial.viewport.sh) failures.push(`${vp.name}: evidence did not expand scroll content`);

      results.push({ viewport: vp.name, initial: { ...initial, cardHeight: initial.card.height, maxH: initial.viewport.maxH, ch: initial.viewport.ch, sh: initial.viewport.sh, visible: initial.visible, items: initial.items, tab }, kbd, focusScroll: focusCheck.scrollTop, expandedCard: expanded.card.height });
    }

    await page.screenshot({ path: `/tmp/alert-scroll-shots/${vp.name}.png`, fullPage: true });
  }

  if (errors.length) failures.push(`console errors: ${errors.join(' | ')}`);
  console.log(JSON.stringify({ failures, results }, null, 2));
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
