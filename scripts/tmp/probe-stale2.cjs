const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 768, height: 1024 } })).newPage();
  const read = () => page.evaluate(() => {
    const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
    const bar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
    return {
      tab: vp?.getAttribute('tabindex'),
      oy: vp?.hasAttribute('data-has-overflow-y'),
      bar: bar ? getComputedStyle(bar).display : null,
      sh: vp?.scrollHeight, ch: vp?.clientHeight, st: vp?.scrollTop,
    };
  });
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-slot="scroll-area-viewport"]');
    await page.waitForTimeout(2500);
    const s = await read();
    console.log('attempt', attempt, JSON.stringify(s));
    if (s.tab === '-1' && s.sh > s.ch) {
      await page.evaluate(() => document.querySelector('[data-slot="scroll-area-viewport"]').dispatchEvent(new Event('scroll')));
      await page.waitForTimeout(800);
      console.log('  after dispatch', JSON.stringify(await read()));
      await page.evaluate(() => { const vp = document.querySelector('[data-slot="scroll-area-viewport"]'); vp.scrollTop = 5; });
      await page.waitForTimeout(800);
      console.log('  after scrollTop=5', JSON.stringify(await read()));
      const box = await page.locator('[data-slot="scroll-area-viewport"]').boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(800);
      console.log('  after wheel', JSON.stringify(await read()));
      break;
    }
  }
  await browser.close();
})();
