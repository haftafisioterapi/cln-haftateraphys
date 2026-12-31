import { expect, test, type Page } from '@playwright/test';

/**
 * Visual, responsive, accessibility, and cross-role evidence for the
 * Superadmin System Control Center (Beranda Superadmin).
 *
 * Credentials:
 * - Superadmin: E2E_SUPERADMIN_EMAIL / E2E_SUPERADMIN_PASSWORD
 * - Cross-role matrix (optional): E2E_ROLE_MATRIX=1 plus
 *   E2E_ADMIN_EMAIL/PASSWORD, E2E_THERAPIST_EMAIL/PASSWORD,
 *   E2E_PATIENT_EMAIL/PASSWORD.
 *
 * Only synthetic/test accounts belong here. The suite is skipped when
 * credentials are absent so it never logs into production.
 */

const EMAIL = process.env.E2E_SUPERADMIN_EMAIL;
const PASSWORD = process.env.E2E_SUPERADMIN_PASSWORD;
const RUN_ROLE_MATRIX = process.env.E2E_ROLE_MATRIX === '1';
const OUT = 'docs/reports/superadmin-system-control-center/evidence';

const VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568 },
  { name: 'mobile-375', width: 375, height: 812 },
  { name: 'mobile-430', width: 430, height: 932 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'tablet-1024', width: 1024, height: 768 },
  { name: 'laptop-1280', width: 1280, height: 800 },
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'fullhd-1920', width: 1920, height: 1080 },
] as const;

const SECTIONS = [
  { name: 'page-header', label: 'Halo' },
  { name: 'cards', label: 'Ringkasan cepat sistem' },
  { name: 'infrastruktur', label: 'Infrastruktur & Integrasi' },
  { name: 'antrean', label: 'Perlu Ditindaklanjuti' },
  { name: 'tren', label: 'Tren Aktivitas Sistem' },
  { name: 'distribusi', label: 'Distribusi Pengguna' },
  { name: 'aktivitas', label: 'Aktivitas Sistem Terbaru' },
  { name: 'backup', label: 'Backup & Recovery' },
  { name: 'klinik', label: 'Ringkasan Operasional Klinik' },
] as const;

async function disableProductTour(page: Page) {
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) {
        return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      }
      return original.call(this, key);
    };
  });
}

async function hideDevIndicator(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((element) => element.remove());
  });
}

/** Blur actor e-mails and personal names so evidence carries no personal data. */
async function maskPersonalData(page: Page) {
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = node.textContent?.trim() ?? '';
      if (text.includes('@') && text.includes('.')) {
        const parent = node.parentElement;
        if (parent) parent.style.filter = 'blur(5px)';
      }
      node = walker.nextNode();
    }
    document.querySelectorAll<HTMLElement>('[data-evidence-mask="actor"]').forEach((element) => {
      element.style.filter = 'blur(4px)';
    });
  });
}

async function login(page: Page, email: string, password: string) {
  await disableProductTour(page);
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000, waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: /lewati/i })
    .first()
    .click({ timeout: 2_000 })
    .catch(() => {});
  await page
    .getByRole('button', { name: /tetap masuk/i })
    .first()
    .click({ timeout: 2_000 })
    .catch(() => {});
}

async function waitForCharts(page: Page) {
  await page
    .locator('.recharts-surface')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
    .catch(() => undefined);
  await page.waitForTimeout(600);
}

test.describe('superadmin system control center', () => {
  test.setTimeout(240_000);
  test.skip(!EMAIL || !PASSWORD, 'Superadmin E2E credentials are not configured.');

  test('captures evidence across viewports without overflow', async ({ page }) => {
    // Console errors are only collected after the dashboard navigation: the
    // pre-existing `/favicon.ico` 404 from the login page is unrelated to this
    // change and is recorded separately in the report.
    const dashboardErrors: string[] = [];
    const failedRequests: string[] = [];
    page.on('pageerror', (error) => dashboardErrors.push(`pageerror: ${error.message}`));

    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, EMAIL as string, PASSWORD as string);
    await expect(page.getByRole('heading', { name: /Halo,/ })).toBeVisible({ timeout: 45_000 });

    page.on('console', (message) => {
      if (message.type() === 'error') dashboardErrors.push(message.text().slice(0, 200));
    });
    page.on('response', (response) => {
      if (response.status() >= 400 && !response.url().includes('favicon')) {
        failedRequests.push(`${response.status()} ${response.url()}`);
      }
    });

    for (const heading of [
      'Infrastruktur & Integrasi',
      'Perlu Ditindaklanjuti',
      'Distribusi Pengguna',
      'Tren Aktivitas Sistem',
      'Aktivitas Sistem Terbaru',
      'Backup & Recovery',
      'Ringkasan Operasional Klinik',
    ]) {
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    }

    await waitForCharts(page);
    await maskPersonalData(page);
    await hideDevIndicator(page);

    await page.screenshot({ path: `${OUT}/after/desktop-1440-full.png`, fullPage: true });
    await page.screenshot({ path: `${OUT}/after/desktop-1440-viewport.png` });

    await page.getByRole('button', { name: 'Ciutkan sidebar' }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/after/sidebar-collapsed-1440.png` });
    await page.getByRole('button', { name: 'Perluas sidebar' }).click();
    await page.waitForTimeout(400);

    for (const section of SECTIONS) {
      const container =
        section.name === 'cards'
          ? page.locator('section[aria-label="Ringkasan cepat sistem"]')
          : section.name === 'page-header'
            ? page.locator('header').first()
            : page
                .getByRole('heading', { name: section.label })
                .first()
                .locator('xpath=ancestor::*[@data-slot="card"][1]');
      await container.scrollIntoViewIfNeeded();
      await page.waitForTimeout(350);
      await hideDevIndicator(page);
      await container.screenshot({ path: `${OUT}/after/section-${section.name}.png` });
    }

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: /Halo,/ })).toBeVisible({ timeout: 45_000 });
      await waitForCharts(page);
      await hideDevIndicator(page);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        overflow.scrollWidth,
        `horizontal overflow at ${viewport.name}: ${overflow.scrollWidth} > ${overflow.clientWidth}`,
      ).toBeLessThanOrEqual(overflow.clientWidth + 1);

      await page.screenshot({ path: `${OUT}/responsive/${viewport.name}.png`, fullPage: true });
    }

    expect(failedRequests, `failed requests: ${failedRequests.join(' | ')}`).toEqual([]);
    expect(dashboardErrors, `console errors: ${dashboardErrors.join(' | ')}`).toEqual([]);
  });

  test('keyboard navigation and accessible names', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, EMAIL as string, PASSWORD as string);
    await expect(page.getByRole('heading', { name: /Halo,/ })).toBeVisible({ timeout: 45_000 });

    const unnamedInteractive = await page.evaluate(() => {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>('a[href], button, [role="button"], input, select, textarea'),
      );
      return candidates
        .filter((element) => {
          const visible = element.offsetParent !== null || element.getClientRects().length > 0;
          if (!visible) return false;
          const name =
            element.getAttribute('aria-label') ?? element.getAttribute('title') ?? element.textContent?.trim() ?? '';
          return name.length === 0 && !element.getAttribute('aria-labelledby');
        })
        .map((element) => `${element.tagName.toLowerCase()}:${element.outerHTML.slice(0, 120)}`);
    });
    expect(unnamedInteractive, `elements without accessible name: ${unnamedInteractive.join(' | ')}`).toEqual([]);

    await page.keyboard.press('Tab');
    const focusVisible = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element) return false;
      const style = window.getComputedStyle(element);
      return style.outlineStyle !== 'none' || style.boxShadow !== 'none';
    });
    expect(focusVisible).toBeTruthy();
  });

  test('dashboard has an accessible textual summary for both charts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, EMAIL as string, PASSWORD as string);
    await expect(page.getByRole('heading', { name: /Halo,/ })).toBeVisible({ timeout: 45_000 });
    await waitForCharts(page);

    await expect(page.locator('div.sr-only table caption', { hasText: 'Data tren aktivitas sistem' })).toHaveCount(1);
    const distributionSummary = page.locator('p.sr-only', { hasText: /Total .* akun/ });
    await expect(distributionSummary).toHaveCount(1);
  });

  test('quick actions are functional and dialogs open', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, EMAIL as string, PASSWORD as string);
    await expect(page.getByRole('heading', { name: /Halo,/ })).toBeVisible({ timeout: 45_000 });

    // Primary: opens the existing backup dialog (no submission performed).
    await page.getByRole('button', { name: 'Buat Backup' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Buat Backup', { exact: true })).toBeVisible();
    await expect(dialog.getByText(/Job berjalan di background/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Secondary: navigates to the audit log.
    await page.getByRole('link', { name: 'Lihat Log Audit' }).click();
    await expect(page).toHaveURL(/\/dashboard\/audit-logs/);
    await expect(page.getByRole('heading', { name: 'Log Audit' })).toBeVisible();
  });

  test('period switch changes the rendered activity series', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, EMAIL as string, PASSWORD as string);
    await expect(page.getByRole('heading', { name: /Halo,/ })).toBeVisible({ timeout: 45_000 });
    await waitForCharts(page);

    const sevenDay = page.getByRole('button', { name: '7 Hari' });
    const thirtyDay = page.getByRole('button', { name: '30 Hari' });
    await expect(sevenDay).toHaveAttribute('aria-pressed', 'true');
    await thirtyDay.click();
    await expect(thirtyDay).toHaveAttribute('aria-pressed', 'true');
    await expect(sevenDay).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText(/Periode: 30 hari terakhir/)).toBeVisible();
  });
});

test.describe('cross-role dashboard regression', () => {
  test.setTimeout(240_000);
  test.skip(!RUN_ROLE_MATRIX, 'Role matrix requires E2E_ROLE_MATRIX=1 with synthetic accounts.');

  const roles = [
    { role: 'admin', email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD },
    { role: 'therapist', email: process.env.E2E_THERAPIST_EMAIL, password: process.env.E2E_THERAPIST_PASSWORD },
    { role: 'patient', email: process.env.E2E_PATIENT_EMAIL, password: process.env.E2E_PATIENT_PASSWORD },
  ];

  for (const role of roles) {
    test(`${role.role} dashboard still renders`, async ({ page }) => {
      test.skip(!role.email || !role.password, `${role.role} credentials are not configured.`);
      await page.setViewportSize({ width: 1440, height: 900 });
      await login(page, role.email as string, role.password as string);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 45_000 });
      await waitForCharts(page);
      await maskPersonalData(page);
      await hideDevIndicator(page);
      await page.screenshot({
        path: `${OUT}/after/role-${role.role}-1440.png`,
        fullPage: true,
      });
    });
  }
});
