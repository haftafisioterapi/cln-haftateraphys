/* TEMPORARY verification script (deleted after testing). */
const { chromium } = require('@playwright/test');

const BASE = 'http://localhost:3000';
const COUNTS = (process.env.COUNTS || '0,1,2,3,5,10,50').split(',').map(Number);
const ALL_VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568 },
  { name: 'mobile-375', width: 375, height: 812 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'tablet-1024', width: 1024, height: 768 },
  { name: 'laptop-1280', width: 1280, height: 800 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'fullhd-1920', width: 1920, height: 1080 },
];
const names = (process.env.VIEWPORTS || '').split(',').filter(Boolean);
const VIEWPORTS = names.length ? ALL_VIEWPORTS.filter((v) => names.includes(v.name)) : ALL_VIEWPORTS;

async function measure(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-slot="scroll-area"]');
    const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
    const card = document.querySelector('[data-slot="card"]');
    const footerNote = Array.from(document.querySelectorAll('p')).find((p) =>
      p.textContent?.startsWith('Urutan: severity'),
    );
    const items = Array.from(document.querySelectorAll('li')).filter((li) => li.closest('[data-slot="scroll-area"]'));
    const doc = document.documentElement;

    const rect = (element) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { top: Math.round(box.top), bottom: Math.round(box.bottom), height: Math.round(box.height) };
    };

    let fullyVisible = 0;
    if (viewport) {
      const vp = viewport.getBoundingClientRect();
      fullyVisible = items.filter((item) => {
        const box = item.getBoundingClientRect();
        return box.top >= vp.top - 1 && box.bottom <= vp.bottom + 1;
      }).length;
    }

    const scrollbar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
    const scrollbarStyle = scrollbar ? window.getComputedStyle(scrollbar) : null;

    return {
      pageOverflowX: doc.scrollWidth - doc.clientWidth,
      pageScrollY: Math.round(window.scrollY),
      card: rect(card),
      counters: rect(document.querySelector('[data-slot="card-content"] > div:first-child')),
      footer: rect(footerNote),
      viewport: viewport
        ? {
            clientHeight: viewport.clientHeight,
            scrollHeight: viewport.scrollHeight,
            clientWidth: viewport.clientWidth,
            scrollWidth: viewport.scrollWidth,
            scrollTop: Math.round(viewport.scrollTop),
            tabIndex: viewport.getAttribute('tabindex'),
            ariaLabel: viewport.getAttribute('aria-label'),
            maxHeight: window.getComputedStyle(root).maxHeight,
            height: Math.round(root.getBoundingClientRect().height),
          }
        : null,
      itemCount: items.length,
      fullyVisible,
      scrollbar: scrollbar
        ? {
            display: scrollbarStyle.display,
            visibility: scrollbarStyle.visibility,
            opacity: scrollbarStyle.opacity,
            height: Math.round(scrollbar.getBoundingClientRect().height),
          }
        : null,
      lastItem: rect(items[items.length - 1]),
    };
  });
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const results = [];
  const failures = [];

  for (const viewport of VIEWPORTS) {
    for (const count of COUNTS) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await context.newPage();
      const consoleErrors = [];
      const notFound = [];
      page.on('response', (response) => {
        if (response.status() >= 400) notFound.push(`${response.status()} ${response.url()}`);
      });
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().includes('404')) {
          consoleErrors.push(message.text().slice(0, 160));
        }
      });
      page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message.slice(0, 160)}`));

      await page.goto(`${BASE}/qa-alert-scroll?count=${count}`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
      await page.waitForSelector('[data-slot="card"]', { timeout: 30_000 });
      await page.waitForTimeout(700);

      const initial = await measure(page);
      const label = `${viewport.name} count=${count}`;

      if (initial.pageOverflowX > 0) failures.push(`${label}: page overflow-x ${initial.pageOverflowX}`);
      if (initial.viewport && initial.viewport.scrollWidth > initial.viewport.clientWidth + 1) {
        failures.push(`${label}: viewport overflow-x ${initial.viewport.scrollWidth - initial.viewport.clientWidth}`);
      }

      if (count === 0) {
        if (initial.viewport) failures.push(`${label}: scroll area rendered for empty state`);
        results.push({ label, initial, kind: 'empty' });
        await context.close();
        continue;
      }

      if (!initial.viewport) {
        failures.push(`${label}: no scroll viewport`);
        await context.close();
        continue;
      }

      const expectedMax = viewport.width >= 1280 ? 460 : viewport.width >= 640 ? 420 : 360;
      if (Math.round(parseFloat(initial.viewport.maxHeight)) !== expectedMax) {
        failures.push(`${label}: max-height ${initial.viewport.maxHeight} != ${expectedMax}`);
      }
      if (initial.viewport.height > expectedMax + 1) failures.push(`${label}: root exceeded max-height`);
      if (initial.itemCount !== count) failures.push(`${label}: item count ${initial.itemCount} != ${count}`);
      if (initial.fullyVisible > 3) failures.push(`${label}: more than 3 alerts fully visible (${initial.fullyVisible})`);

      // Header/counters/footer must not move when the list scrolls.
      await page.evaluate(() => {
        const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
        viewport.scrollTop = viewport.scrollHeight;
      });
      await page.waitForTimeout(200);
      const scrolled = await measure(page);

      for (const key of ['card', 'counters', 'footer']) {
        const before = initial[key];
        const after = scrolled[key];
        if (before && after && Math.abs(before.top - after.top) > 1) {
          failures.push(`${label}: ${key} moved ${before.top - after.top}px on scroll`);
        }
      }

      if (scrolled.viewport.scrollTop === 0 && scrolled.viewport.scrollHeight > scrolled.viewport.clientHeight) {
        failures.push(`${label}: list did not scroll`);
      }

      // Last alert must be reachable and fully visible after scrolling to bottom.
      const viewportBox = await page.evaluate(() => {
        const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
        const items = Array.from(document.querySelectorAll('li')).filter((li) => li.closest('[data-slot="scroll-area"]'));
        const last = items[items.length - 1].getBoundingClientRect();
        const vp = viewport.getBoundingClientRect();
        return { lastBottom: Math.round(last.bottom), vpBottom: Math.round(vp.bottom), lastTop: Math.round(last.top), vpTop: Math.round(vp.top) };
      });
      if (viewportBox.lastBottom > viewportBox.vpBottom + 1 || viewportBox.lastTop < viewportBox.vpTop - 1) {
        failures.push(`${label}: last alert not visible after scroll (${JSON.stringify(viewportBox)})`);
      }

      // Keyboard scrolling: focus viewport then End/PageDown.
      await page.evaluate(() => {
        const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
        viewport.scrollTop = 0;
        viewport.focus();
      });
      // Base UI baru menandai viewport fokusabel setelah hydration + pengukuran
      // overflow. Tunggu atribut overflow agar tidak menilai keadaan pra-hidrasi.
      if (initial.viewport.scrollHeight > initial.viewport.clientHeight + 1) {
        await page
          .waitForFunction(
            () => document.querySelector('[data-slot="scroll-area-viewport"]')?.hasAttribute('data-has-overflow-y'),
            undefined,
            { timeout: 20000 },
          )
          .catch(() => undefined);
      }
      let tabIndex = await page.evaluate(() =>
        document.querySelector('[data-slot="scroll-area-viewport"]')?.getAttribute('tabindex'),
      );
      const hasOverflow = initial.viewport.scrollHeight > initial.viewport.clientHeight + 1;
      if (hasOverflow && tabIndex !== '0') failures.push(`${label}: scrollable viewport not focusable (tabindex=${tabIndex})`);
      if (!hasOverflow && tabIndex === '0') failures.push(`${label}: non-scrollable viewport is a tab stop`);

      let keyboardScrollTop = 0;
      if (tabIndex === '0') {
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(350);
        keyboardScrollTop = await page.evaluate(
          () => document.querySelector('[data-slot="scroll-area-viewport"]').scrollTop,
        );
        if (!(keyboardScrollTop > 0)) failures.push(`${label}: keyboard PageDown did not scroll`);
      }

      // Focus a link inside the last alert and ensure it is scrolled into view.
      const focusScroll = await page.evaluate(() => {
        const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
        viewport.scrollTop = 0;
        const links = Array.from(viewport.querySelectorAll('a'));
        const last = links[links.length - 1];
        last.focus({ preventScroll: false });
        const box = last.getBoundingClientRect();
        const vp = viewport.getBoundingClientRect();
        return { scrollTop: Math.round(viewport.scrollTop), inside: box.top >= vp.top - 1 && box.bottom <= vp.bottom + 1 };
      });
      if (!focusScroll.inside) failures.push(`${label}: focused action not scrolled into view`);
      if (count > 3 && focusScroll.scrollTop === 0) failures.push(`${label}: focus did not scroll container`);

      // Evidence expand must not grow the card beyond max-height.
      await page.evaluate(() => {
        const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
        viewport.scrollTop = 0;
      });
      await page.locator('li summary').first().click();
      await page.waitForTimeout(200);
      const expanded = await measure(page);
      const hadOverflow = initial.viewport.scrollHeight > initial.viewport.clientHeight + 1;
      if (hadOverflow && Math.abs(expanded.card.height - initial.card.height) > 2) {
        failures.push(`${label}: card height changed on expand (${initial.card.height} -> ${expanded.card.height})`);
      }
      if (!hadOverflow && expanded.card.height > expanded.maxHeight + 1) {
        failures.push(`${label}: expanded card exceeded max-height (${expanded.card.height} > ${expanded.maxHeight})`);
      }
      if (expanded.pageScrollY !== initial.pageScrollY) failures.push(`${label}: page jumped on expand`);
      const evidenceVisible = await page.evaluate(() => {
        const panel = document.querySelector('li details p');
        if (!panel) return false;
        const box = panel.getBoundingClientRect();
        const viewport = document.querySelector('[data-slot="scroll-area-viewport"]').getBoundingClientRect();
        return box.height > 0 && box.top < viewport.bottom + 2;
      });
      if (!evidenceVisible) failures.push(`${label}: evidence not visible after expand`);
      if (hadOverflow && expanded.viewport.scrollHeight <= initial.viewport.scrollHeight) {
        failures.push(`${label}: evidence did not expand scroll content`);
      }
      if (consoleErrors.length > 0) failures.push(`${label}: console errors ${consoleErrors.join(' | ')}`);
      const appNotFound = notFound.filter((entry) => !entry.includes('favicon'));
      if (appNotFound.length > 0) failures.push(`${label}: failed requests ${appNotFound.join(' | ')}`);

      results.push({
        label,
        kind: 'alerts',
        initial,
        scrolled: { scrollTop: scrolled.viewport.scrollTop, viewportHeight: scrolled.viewport.height },
        keyboardScrollTop,
        focusScroll,
        expanded: { cardHeight: expanded.card.height, scrollHeight: expanded.viewport.scrollHeight },
        maxHeight: expectedMax,
      });
      await context.close();
    }
  }

  await browser.close();
  console.log(JSON.stringify({ failures, results }, null, 2));
  process.exit(failures.length === 0 ? 0 : 1);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
