const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 } });
    const page = await context.newPage();
    const logs = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`${m.type()}: ${m.text().slice(0, 240)}`); });
    page.on('pageerror', (e) => logs.push(`pageerror: ${e.message.slice(0, 240)}`));
    await page.goto('http://localhost:3000/qa-alert-scroll?count=2', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-slot="scroll-area-viewport"]');
    await page.waitForTimeout(2500);
    const state = await page.evaluate(() => {
      const vp = document.querySelector('[data-slot="scroll-area-viewport"]');
      return { tab: vp.getAttribute('tabindex'), dataId: vp.getAttribute('data-id'), sh: vp.scrollHeight, ch: vp.clientHeight };
    });
    console.log('attempt', attempt, JSON.stringify(state), 'logs:', JSON.stringify(logs.slice(0, 4)));
    await context.close();
  }
  await browser.close();
})();
