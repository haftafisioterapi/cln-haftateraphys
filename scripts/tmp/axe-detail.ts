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
  const codeInput = page.locator('input#twoFactorCode, input[name="code"]');
  await codeInput.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  if (await codeInput.count()) {
    await codeInput.first().fill(totp(process.env.E2E_TOTP_SECRET ?? ''));
    await page.getByRole('button', { name: /verifikasi|masuk/i }).first().click();
  }
  await page.waitForURL(/\/dashboard(?!\/login)/, { timeout: 60000, waitUntil: 'domcontentloaded' });
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle' });
  await page.addScriptTag({ url: 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js' });
  const detail = await page.evaluate(async () => {
    // @ts-expect-error injected
    const results = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'] } });
    return results.violations.map((v: { id: string; impact: string; help: string; nodes: Array<{ target: string[]; html: string; failureSummary: string }> }) => ({
      id: v.id, impact: v.impact, help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target, html: n.html.slice(0, 300), summary: n.failureSummary })),
    }));
  });
  console.log(JSON.stringify(detail, null, 2));
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
