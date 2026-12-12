const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 768, height: 1024 } })).newPage();
  await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-slot="scroll-area-viewport"]');
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    window.__scrollEvents = 0;
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    vp.addEventListener('scroll', () => { window.__scrollEvents += 1; });
  });
  const box = await page.locator('[data-slot="scroll-area-viewport"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(500);
  const state = await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    const bar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
    return {
      scrollTop: vp.scrollTop,
      events: window.__scrollEvents,
      tab: vp.getAttribute('tabindex'),
      overflowY: vp.hasAttribute('data-has-overflow-y'),
      bar: bar ? getComputedStyle(bar).display : null,
    };
  });
  console.log('after wheel', JSON.stringify(state));
  await page.evaluate(() => { const vp = document.querySelector('[data-slot="scroll-area-viewport"]'); vp.scrollTop = 20; });
  await page.waitForTimeout(400);
  console.log('after scrollTop=20', JSON.stringify(await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    return { scrollTop: vp.scrollTop, events: window.__scrollEvents, tab: vp.getAttribute('tabindex') };
  })));
  await browser.close();
})();
