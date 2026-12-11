import { expect, test, type Page } from '@playwright/test';

/**
 * Visual + accessibility evidence for the Backup & Recovery dashboard.
 * Requires a SUPER_ADMIN test account (never a real patient account):
 *   E2E_SUPERADMIN_EMAIL / E2E_SUPERADMIN_PASSWORD
 *
 * Screenshots contain only synthetic/no clinical data. The test is skipped when
 * credentials are not supplied so the default suite never logs into production.
 */

const EMAIL = process.env.E2E_SUPERADMIN_EMAIL;
const PASSWORD = process.env.E2E_SUPERADMIN_PASSWORD;
const OUT = 'docs/reports/backup-disaster-recovery/evidence/screenshots';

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

async function login(page: Page, email = EMAIL, password = PASSWORD) {
  await disableProductTour(page);
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(email as string);
  await page.locator('input[name="password"]').fill(password as string);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 45_000, waitUntil: 'domcontentloaded' });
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

async function maskStaffEmails(page: Page) {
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
  });
}

test.describe('backup & recovery dashboard', () => {
  test.setTimeout(210_000);
  test.skip(!EMAIL || !PASSWORD, 'Superadmin E2E credentials are not configured.');
  test('renders all tabs without overflow and captures evidence', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page);
    await page.goto('/dashboard/backup-recovery');
    await expect(page.getByRole('heading', { name: 'Backup & Recovery' })).toBeVisible();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await expect(page.getByRole('button', { name: 'Buat Backup' }).first()).toBeVisible();
    await maskStaffEmails(page);

    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/01-overview-desktop.png`, fullPage: true });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const createButton = page.getByRole('button', { name: 'Buat Backup' }).first();
    await createButton.click();
    const dialog = page.getByRole('dialog');
    const opened = await dialog
      .waitFor({ state: 'visible', timeout: 4_000 })
      .then(() => true)
      .catch(() => false);
    if (!opened) {
      await createButton.click();
      await expect(dialog).toBeVisible({ timeout: 10_000 });
    }
    await page.waitForTimeout(350);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/02-create-dialog-desktop.png`, fullPage: false });
    await page.getByRole('button', { name: 'Batal' }).click();

    for (const [tab, value, file] of [
      ['Riwayat Backup', 'history', '03-history-desktop.png'],
      ['Jadwal Backup', 'schedule', '04-schedule-desktop.png'],
      ['Pemulihan', 'recovery', '05-recovery-desktop.png'],
      ['Log Aktivitas', 'activity', '06-activity-desktop.png'],
    ] as const) {
      await page.getByRole('tab', { name: tab }).click();
      await page.waitForURL((url) => url.searchParams.get('tab') === value, { timeout: 20_000 });
      await page.waitForTimeout(500);
      await hideDevIndicator(page);
      await page.screenshot({ path: `${OUT}/${file}`, fullPage: true });
      const diff = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(diff).toBeLessThanOrEqual(0);
    }

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/dashboard/backup-recovery?tab=overview');
    await expect(page.getByRole('heading', { name: 'Backup & Recovery' })).toBeVisible();
    await maskStaffEmails(page);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/07-overview-mobile.png`, fullPage: true });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBeLessThanOrEqual(0);

    await page.getByRole('tab', { name: 'Jadwal Backup' }).click();
    await page.waitForTimeout(300);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/08-schedule-mobile.png`, fullPage: true });

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/dashboard/backup-recovery?tab=overview');
    await maskStaffEmails(page);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/09-overview-tablet.png`, fullPage: true });

    for (const viewport of [
      { width: 320, height: 568 },
      { width: 430, height: 932 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto('/dashboard/backup-recovery?tab=overview');
      await expect(page.getByRole('heading', { name: 'Backup & Recovery' })).toBeVisible();
      const diff = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(diff, `horizontal overflow at ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(0);
    }
  });

  test('denies backup dashboard to a non-superadmin role', async ({ page }) => {
    const email = process.env.E2E_PATIENT_EMAIL;
    const password = process.env.E2E_PATIENT_PASSWORD;
    test.skip(!email || !password, 'Patient E2E credentials are not configured.');
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, email, password);
    await page.goto('/dashboard/backup-recovery');
    await expect(page.getByRole('heading', { name: 'Backup & Recovery' })).toHaveCount(0);
    await expect(page.getByText(/404|tidak ditemukan|akses ditolak|forbidden/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await maskStaffEmails(page);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/12-unauthorized-desktop.png`, fullPage: true });
  });

  test('renders failed-history and details fixture', async ({ page }) => {
    test.skip(!process.env.BACKUP_VISUAL_FIXTURE, 'Synthetic failed-job fixture not seeded.');
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page);
    await page.goto('/dashboard/backup-recovery?tab=history&q=BKP-20261212-SYNTH1');
    await expect(page.getByText('BKP-20261212-SYNTH1').first()).toBeVisible();
    await maskStaffEmails(page);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/10-history-failed-desktop.png`, fullPage: true });

    await page.getByRole('button', { name: 'Aksi untuk BKP-20261212-SYNTH1' }).click();
    await page.getByRole('menuitem', { name: /Lihat detail/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Informasi backup')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(250);
    await hideDevIndicator(page);
    await page.screenshot({ path: `${OUT}/11-details-failed-desktop.png`, fullPage: false });
  });
});
