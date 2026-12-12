const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 768, height: 1024 } })).newPage();
  await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-slot="scroll-area-viewport"]');
  await page.waitForTimeout(1500);
  const before = await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    window.__n = 0;
    vp.addEventListener('scroll', () => { window.__n += 1; });
    return { tab: vp.getAttribute('tabindex'), sh: vp.scrollHeight, ch: vp.clientHeight };
  });
  await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    vp.dispatchEvent(new Event('scroll', { bubbles: false }));
  });
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    const bar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
    return { tab: vp.getAttribute('tabindex'), n: window.__n, bar: bar ? getComputedStyle(bar).display : null };
  });
  console.log('before', JSON.stringify(before), 'after dispatch', JSON.stringify(after));
  // Nudge scroll position approach
  await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    const current = vp.scrollTop;
    vp.scrollTop = current + 1;
    vp.scrollTop = current;
  });
  await page.waitForTimeout(400);
  console.log('after nudge', JSON.stringify(await page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    return { tab: vp.getAttribute('tabindex'), n: window.__n, scrollTop: vp.scrollTop };
  })));
  await browser.close();
})();
