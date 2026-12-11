import { chromium } from '@playwright/test';
import fs from 'node:fs';
function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[m[1]] = v;
  }
  return env;
}
async function main() {
  const env = readEnv();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  page.on('response', (r) => { if (r.status() >= 400) console.log('RESP', r.status(), r.url()); });
  await page.goto('http://localhost:3100/login', { waitUntil: 'networkidle' });
  console.log('inputs', await page.locator('input').count(), 'url', page.url());
  const emails = page.locator('input[name="email"]');
  console.log('email inputs', await emails.count());
  if (await emails.count()) {
    await emails.first().fill(env.SUPER_ADMIN_EMAIL);
    await page.locator('input[name="password"]').first().fill(env.SUPER_ADMIN_PASSWORD);
    await page.getByRole('button', { name: /masuk/i }).first().click();
    await page.waitForTimeout(8000);
    console.log('after login url', page.url());
    console.log('body', (await page.locator('body').innerText()).slice(0, 300).replace(/\n+/g, ' | '));
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
