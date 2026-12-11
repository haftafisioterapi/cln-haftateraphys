import { chromium } from '@playwright/test';
import { totp } from './totp-lib';
const BASE = 'http://localhost:3100';
async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.locator('input[name="email"]').first().fill('superadmin@dummy.hafta.test');
  await page.locator('input[name="password"]').first().fill('DummySuperAdmin!2026');
  await page.getByRole('button', { name: /masuk/i }).first().click();
  await page.waitForTimeout(3000);
  console.log('after password url', page.url());
  console.log('inputs', await page.locator('input').count());
  console.log('body', (await page.locator('body').innerText()).slice(0, 400).replace(/\n+/g, ' | '));
  const codeInput = page.locator('input#twoFactorCode, input[name="code"]');
  console.log('code inputs', await codeInput.count());
  if (await codeInput.count()) {
    await codeInput.first().fill(totp(process.env.E2E_TOTP_SECRET ?? ''));
    await page.getByRole('button', { name: /verifikasi|masuk/i }).first().click();
    await page.waitForTimeout(4000);
    console.log('after code url', page.url());
    console.log('body2', (await page.locator('body').innerText()).slice(0, 300).replace(/\n+/g, ' | '));
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
