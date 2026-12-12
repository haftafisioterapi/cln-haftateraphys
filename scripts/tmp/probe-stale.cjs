const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 768, height: 1024 } });
  const page = await context.newPage();
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-slot="scroll-area-viewport"]');
    await page.waitForTimeout(2000);
    const state = await page.evaluate(() => {
      const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
      return { tab: vp.getAttribute('tabindex'), sh: vp.scrollHeight, ch: vp.clientHeight };
    });
    if (state.tab === '-1' && state.sh > state.ch) {
      console.log('STALE on attempt', attempt, JSON.stringify(state));
      await page.evaluate(() => {
        const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
        vp.dispatchEvent(new Event('scroll'));
      });
      await page.waitForTimeout(500);
      const afterDispatch = await page.evaluate(() => document.querySelector('[data-slot="scroll-area-viewport"]').getAttribute('tabindex'));
      await page.evaluate(() => {
        const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
        const t = vp.scrollTop; vp.scrollTop = t + 1; vp.scrollTop = t;
      });
      await page.waitForTimeout(500);
      const afterNudge = await page.evaluate(() => document.querySelector('[data-slot="scroll-area-viewport"]').getAttribute('tabindex'));
      console.log('after dispatch', afterDispatch, 'after nudge', afterNudge);
      break;
    }
    console.log('attempt', attempt, 'ok', JSON.stringify(state));
  }
  await browser.close();
})();
