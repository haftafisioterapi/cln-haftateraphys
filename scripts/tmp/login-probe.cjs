const { chromium } = require('@playwright/test');
const fs = require('fs');
function readEnv() {
  const env = {};
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/); if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[m[1]] = v;
  }
  return env;
}
(async () => {
  const env = readEnv();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.url().includes('/api/auth/')) console.log('AUTH', r.status(), r.url()); });
  await page.goto('http://localhost:3000/login', { waitUntil: 'domcontentloaded', timeout: 240000 });
  await page.locator('input[name="email"]').first().fill(env.SUPER_ADMIN_EMAIL);
  await page.locator('input[name="password"]').first().fill(env.SUPER_ADMIN_PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).first().click();
  await page.waitForTimeout(20000);
  console.log('URL', page.url());
  const text = await page.locator('body').innerText();
  console.log('BODY', text.slice(0, 300).replace(/\n+/g, ' | '));
  await browser.close();
})();
