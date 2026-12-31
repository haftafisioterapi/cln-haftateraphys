import { expect, test } from '@playwright/test';

/**
 * Audit aksesibilitas otomatis (axe-core) untuk komponen indikator kekuatan.
 * axe-core tersedia sebagai dependensi transitif eslint-plugin-jsx-a11y;
 * tidak ada dependency aplikasi baru yang ditambahkan.
 */

const AXE_PATH = 'node_modules/axe-core/axe.min.js';

type AxeResults = {
  violations: Array<{
    id: string;
    impact: string | null;
    help: string;
    nodes: Array<{ target: string[]; failureSummary?: string }>;
  }>;
};

async function runAxe(page: import('@playwright/test').Page, selector: string) {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async (contextSelector) => {
    const axe = (window as unknown as { axe: { run: (context: Element, options: object) => Promise<AxeResults> } })
      .axe;
    const context = document.querySelector(contextSelector);
    if (!context) throw new Error(`Konteks axe tidak ditemukan: ${contextSelector}`);
    return axe.run(context, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
  }, selector);
}

function expectNoViolations(results: AxeResults, state: string) {
  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }));
  expect(summary, `axe ${state}`).toEqual([]);
}

test.describe('password strength — axe-core', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/register');
  });

  test('empty state tidak memiliki pelanggaran WCAG A/AA', async ({ page }) => {
    expectNoViolations(await runAxe(page, '[data-slot="password-field"]'), 'empty');
  });

  test('weak/medium/strong state tidak memiliki pelanggaran WCAG A/AA', async ({ page }) => {
    for (const value of ['abc', 'Abcdefgh', 'Abcdefg1']) {
      await page.locator('input#password').fill(value);
      await page.waitForTimeout(240);
      expectNoViolations(await runAxe(page, '[data-slot="password-field"]'), value);
    }
  });

  test('error state tidak memiliki pelanggaran WCAG A/AA', async ({ page }) => {
    await page.locator('input#name').fill('Pasien Uji');
    await page.locator('input#email').fill('pasien.uji@example.test');
    await page.locator('input#password').fill('abc');
    await page.getByRole('button', { name: 'Buat Akun Pasien' }).click();
    await expect(page.locator('#password-error')).toBeVisible();
    expectNoViolations(await runAxe(page, '[data-slot="password-field"]'), 'error');
  });
});
