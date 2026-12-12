const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 768, height: 1024 } })).newPage();
  await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-slot="scroll-area-viewport"]');
  const snap = async (tag) => {
    const v = await page.evaluate(() => {
      const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
      const bar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
      return {
        tab: vp?.getAttribute('tabindex'),
        ch: vp?.clientHeight,
        sh: vp?.scrollHeight,
        overflowY: vp?.hasAttribute('data-has-overflow-y'),
        bar: bar ? getComputedStyle(bar).display : null,
      };
    });
    console.log(tag, JSON.stringify(v));
  };
  await snap('t0');
  for (let i = 0; i < 5; i += 1) { await page.waitForTimeout(400); await snap(`t${i + 1}`); }
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForTimeout(300);
  await snap('fonts');
  await page.locator('li summary').first().click();
  await page.waitForTimeout(500);
  await snap('expanded');
  await browser.close();
})();
