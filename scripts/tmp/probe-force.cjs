const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 768, height: 1024 } })).newPage();
  await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-slot="scroll-area-viewport"]');
  await page.waitForTimeout(1200);
  const read = () => page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    const bar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
    return { tab: vp?.getAttribute('tabindex'), overflowY: vp?.hasAttribute('data-has-overflow-y'), bar: bar ? getComputedStyle(bar).display : null, sh: vp?.scrollHeight, ch: vp?.clientHeight };
  });
  console.log('before', JSON.stringify(await read()));
  await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    vp.dispatchEvent(new Event('scroll'));
  });
  await page.waitForTimeout(400);
  console.log('after dispatch', JSON.stringify(await read()));
  await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    vp.scrollTop = 10;
  });
  await page.waitForTimeout(400);
  console.log('after real scroll', JSON.stringify(await read()));
  await browser.close();
})();
