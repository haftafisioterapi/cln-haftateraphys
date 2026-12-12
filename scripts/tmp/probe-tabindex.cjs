const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const [w, h, n] of [[1440, 900, 10], [1440, 900, 50], [768, 1024, 5]]) {
    const context = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await context.newPage();
    await page.goto(`http://localhost:3000/qa-alert-scroll?count=${n}`, { waitUntil: 'networkidle' });
    const samples = [];
    for (let i = 0; i < 8; i += 1) {
      samples.push(
        await page.evaluate(() => {
          const viewport = document.querySelector('[data-slot="scroll-area-viewport"]');
          const bar = document.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]');
          return {
            tab: viewport?.getAttribute('tabindex'),
            ch: viewport?.clientHeight,
            sh: viewport?.scrollHeight,
            bar: bar ? { hidden: bar.getAttribute('data-hidden'), display: getComputedStyle(bar).display, h: Math.round(bar.getBoundingClientRect().height) } : null,
          };
        }),
      );
      await page.waitForTimeout(300);
    }
    console.log(w, h, n, JSON.stringify(samples));
    await context.close();
  }
  await browser.close();
})();
