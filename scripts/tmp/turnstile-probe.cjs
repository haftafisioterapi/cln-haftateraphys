const { chromium } = require('@playwright/test');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  page.on('console', (m) => console.log('CONSOLE', m.type(), m.text().slice(0, 220)));
  page.on('response', (r) => { if (r.status() >= 400) console.log('RESP', r.status(), r.url().slice(0, 160)); });
  page.on('requestfailed', (r) => console.log('FAILED', r.url().slice(0, 160), r.failure()?.errorText));
  await page.goto('http://localhost:3000/login', { waitUntil: 'domcontentloaded', timeout: 240000 });
  await page.waitForTimeout(15000);
  const info = await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('button')).find((b) => /masuk/i.test(b.textContent ?? ''));
    return {
      buttonDisabled: button?.disabled,
      iframes: Array.from(document.querySelectorAll('iframe')).map((f) => f.src.slice(0, 120)),
      turnstileNodes: document.querySelectorAll('[class*="turnstile"], [id*="turnstile"], [data-turnstile]').length,
      bodyText: document.body.innerText.slice(0, 200),
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
