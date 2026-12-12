const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 768, height: 1024 } })).newPage();
  await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded', timeout: 240000 });
  await page.waitForSelector('[data-slot="scroll-area-viewport"]');
  const read = () => page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    return { tab: vp.getAttribute('tabindex'), oy: vp.hasAttribute('data-has-overflow-y'), sh: vp.scrollHeight, ch: vp.clientHeight, hydrated: Boolean(window.next) || document.documentElement.hasAttribute('data-hydrated') };
  });
  for (const wait of [2000, 5000, 10000]) {
    await page.waitForTimeout(wait === 2000 ? 2000 : 3000);
    console.log(`after ~${wait}ms`, JSON.stringify(await read()));
  }
  await page.evaluate(() => document.querySelector('[data-slot="scroll-area-viewport"]').dispatchEvent(new Event('scroll')));
  await page.waitForTimeout(1000);
  console.log('after dispatch', JSON.stringify(await read()));
  await browser.close();
})();
