import { expect, test, type Page } from '@playwright/test';

/**
 * Regression test kontrak overlay HAFTA (docs/DROPDOWN-STANDARD.md).
 *
 * Fokus: posisi relatif trigger↔panel harus konstan sepanjang scroll dan
 * panel tetap di dalam boundary yang diizinkan ketika collision engine flip.
 */

const EMAIL = process.env.E2E_EMAIL ?? 'patient@dummy.hafta.test';
const PASSWORD = process.env.E2E_PASSWORD ?? 'DummyPatient!2026';

const SUBPIXEL_TOLERANCE = 0.75;

/**
 * Product tour (driver.js) dan dialog "Sesi Akan Segera Berakhir" bisa muncul
 * kapan saja dan menutupi trigger. Playwright locator handler menutupnya
 * otomatis sebelum setiap aksi.
 */
/**
 * Menonaktifkan auto-start product tour untuk sesi test (deterministik),
 * tanpa mengubah kode aplikasi: status tour dibaca dari localStorage.
 */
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

async function registerTransientUiHandlers(page: Page) {
  for (const name of [/lewati/i, /tetap masuk/i]) {
    await page
      .addLocatorHandler(page.getByRole('button', { name }), async (locator) => {
        await locator.click({ timeout: 5_000 }).catch(() => {});
      })
      .catch(() => {});
  }
}

async function dismissTransientUi(page: Page) {
  for (const name of [/lewati/i, /tetap masuk/i]) {
    await page
      .getByRole('button', { name })
      .first()
      .click({ timeout: 2_500 })
      .catch(() => {});
  }
}

async function login(page: Page) {
  await disableProductTour(page);
  await registerTransientUiHandlers(page);
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(EMAIL);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
  await dismissTransientUi(page);
}

async function makePageScrollable(page: Page) {
  await page.evaluate(() => {
    document.body.style.paddingBottom = '900px';
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
}

type Sample = {
  scrollY: number;
  side: string | null;
  visible: boolean;
  gap: number;
  dx: number;
  height: number;
  top: number;
  bottom: number;
  topbarBottom: number;
  mobileNavTop: number | null;
};

async function samplePopover(page: Page): Promise<Sample | null> {
  return page.evaluate(() => {
    const popup = document.querySelector('[data-slot="popover-content"]');
    const positioner = popup?.parentElement;
    const trigger = document.querySelector('[data-slot="popover-trigger"]');
    if (!popup || !positioner || !trigger) return null;

    const p = popup.getBoundingClientRect();
    const t = trigger.getBoundingClientRect();
    const side = positioner.getAttribute('data-side');

    return {
      scrollY: Math.round(window.scrollY),
      side,
      visible: getComputedStyle(positioner).visibility === 'visible',
      gap: Number((side === 'top' ? t.top - p.bottom : p.top - t.bottom).toFixed(2)),
      dx: Number((p.left - t.left).toFixed(2)),
      height: Math.round(p.height),
      top: p.top,
      bottom: p.bottom,
      topbarBottom: document.querySelector('[data-tour="dashboard-topbar"]')?.getBoundingClientRect().bottom ?? 0,
      mobileNavTop: (() => {
        const nav = document.querySelector<HTMLElement>('[data-tour="dashboard-mobile-nav"]');
        return nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect().top : null;
      })(),
    };
  });
}

test.describe('overlay anchoring contract', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('topbar account menu tetap melekat saat scroll (Golden Reference)', async ({ page }) => {
    await page.goto('/dashboard/profile');
    await dismissTransientUi(page);
    await makePageScrollable(page);

    await page.getByRole('button', { name: 'Menu akun' }).click();
    await expect(page.locator('[data-slot="dropdown-menu-content"]')).toBeVisible();

    const samples: Array<{ scrollY: number; gap: number; right: number; side: string | null }> = [];

    // Regresi yang harus dicegah: panel ikut tertinggal/meleset saat trigger
    // sticky (header topbar) dan halaman di-scroll. Diperiksa pada frame yang
    // sama dengan scroll (sebelum engine positioning repositioning).
    const sameTick = await page.evaluate(() => {
      const popup = document.querySelector('[data-slot="dropdown-menu-content"]');
      const trigger = [...document.querySelectorAll('button')].find(
        (b) => b.getAttribute('aria-label') === 'Menu akun',
      );
      if (!popup || !trigger) return null;
      const readGap = () => {
        const p = popup.getBoundingClientRect();
        const t = trigger.getBoundingClientRect();
        return Number((p.top - t.bottom).toFixed(2));
      };
      const before = readGap();
      window.scrollBy(0, 240);
      const after = readGap();
      return { before, after };
    });
    expect(sameTick, 'dropdown topnav harus terukur').not.toBeNull();
    expect(
      Math.abs(sameTick!.after - sameTick!.before),
      'dropdown topnav tidak boleh meleset relatif terhadap trigger pada frame scroll yang sama',
    ).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);

    for (const delta of [30, 60, 120, 200, -100, -60, 40]) {
      await page.mouse.wheel(0, delta);
      await page.waitForTimeout(120);
      const sample = await page.evaluate(() => {
        const popup = document.querySelector('[data-slot="dropdown-menu-content"]');
        const positioner = popup?.parentElement;
        const trigger = [...document.querySelectorAll('button')].find(
          (b) => b.getAttribute('aria-label') === 'Menu akun',
        );
        if (!popup || !positioner || !trigger) return null;
        const p = popup.getBoundingClientRect();
        const t = trigger.getBoundingClientRect();
        const side = positioner.getAttribute('data-side');
        return {
          scrollY: Math.round(window.scrollY),
          side,
          gap: Number((side === 'top' ? t.top - p.bottom : p.top - t.bottom).toFixed(2)),
          right: Number((p.right - t.right).toFixed(2)),
        };
      });
      expect(sample, 'menu topbar harus tetap ter-mount saat scroll').not.toBeNull();
      samples.push(sample!);
    }

    for (const sample of samples) {
      expect(sample.side, 'sisi menu topbar tidak boleh berubah').toBe('bottom');
      expect(Math.abs(sample.gap - 8)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
      expect(Math.abs(sample.right)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
    }
  });

  test('kalender tanggal lahir tidak bergerak relatif terhadap trigger', async ({ page }) => {
    await page.goto('/dashboard/profile');
    await dismissTransientUi(page);
    await makePageScrollable(page);

    await page.locator('[data-slot="popover-trigger"]').click();
    await expect(page.locator('[data-slot="popover-content"]')).toBeVisible();

    const samples: Sample[] = [];
    for (let i = 0; i < 24; i += 1) {
      await page.mouse.wheel(0, 20);
      await page.waitForTimeout(90);
      const sample = await samplePopover(page);
      expect(sample, 'popover kalender harus tetap ter-mount saat scroll').not.toBeNull();
      samples.push(sample!);
    }

    const visible = samples.filter((s) => s.visible);
    expect(visible.length, 'panel harus sempat terlihat saat scroll pendek').toBeGreaterThan(0);

    // Jarak & alignment tetap terikat setelah sisi menyesuaikan (hanya subpixel rounding).
    for (const sample of visible) {
      expect(Math.abs(sample.gap - 8)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
      expect(Math.abs(sample.dx)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
      expect(sample.top).toBeGreaterThanOrEqual(sample.topbarBottom - SUBPIXEL_TOLERANCE);
      if (sample.mobileNavTop !== null) {
        expect(sample.bottom).toBeLessThanOrEqual(sample.mobileNavTop + SUBPIXEL_TOLERANCE);
      }
    }

    // Panel boleh disembunyikan saat ruang habis, tetapi tidak boleh mengecil
    // menjadi sliver sambil tetap terlihat.
    const shrunkWhileVisible = visible.some((s) => s.height < 300);
    expect(shrunkWhileVisible, 'panel tidak boleh mengecil saat masih terlihat').toBe(false);

    // Scroll balik: panel muncul lagi dengan tinggi penuh.
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(250);
    const restored = await samplePopover(page);
    expect(restored?.visible).toBe(true);
    expect(restored?.height).toBeGreaterThanOrEqual(300);
  });

  test('pemilihan tanggal tetap berfungsi setelah migrasi', async ({ page }) => {
    await page.goto('/dashboard/profile');
    await dismissTransientUi(page);
    await page.locator('[data-slot="popover-trigger"]').click();
    await expect(page.locator('[data-slot="popover-content"]')).toBeVisible();

    await page
      .locator('[data-slot="popover-content"]')
      .getByRole('button', { name: '12 Desember 2026', exact: true })
      .click();

    await expect(page.locator('[data-slot="popover-content"]')).toBeHidden();
    await expect(page.locator('[data-slot="popover-trigger"]')).toContainText('12 Desember 2026');
    await expect(page.locator('[data-slot="popover-trigger"] input[type="hidden"]')).toHaveValue('2026-12-12');
  });

  test('select jenis kelamin: keyboard, pilihan, dan form value', async ({ page }) => {
    await page.goto('/dashboard/profile');
    await dismissTransientUi(page);

    const trigger = page.locator('[data-slot="select-trigger"]').first();
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-slot="select-content"]')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');

    await expect(page.locator('[data-slot="select-content"]')).toBeHidden();
    await expect(trigger).toContainText(/perempuan|laki-laki|lainnya/i);
  });
});
