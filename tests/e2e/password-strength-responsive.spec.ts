import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Matriks responsif Password Strength Indicator.
 * Set PW_CAPTURE_SCREENSHOTS=1 untuk menyimpan bukti screenshot ke artifacts/.
 */

const VIEWPORTS = [
  { width: 320, height: 568, name: 'small-mobile', capture: true },
  { width: 375, height: 812, name: 'mobile', capture: true },
  { width: 430, height: 932, name: 'large-mobile', capture: false },
  { width: 768, height: 1024, name: 'tablet-portrait', capture: true },
  { width: 1024, height: 768, name: 'tablet-landscape', capture: false },
  { width: 1280, height: 800, name: 'laptop', capture: false },
  { width: 1440, height: 900, name: 'desktop', capture: true },
  { width: 1920, height: 1080, name: 'full-hd', capture: false },
] as const;

const STATES = [
  { value: '', expected: null, name: 'empty' },
  { value: 'abc', expected: 'Kurang Kuat', name: 'weak' },
  { value: 'Abcdefgh', expected: 'Sedang', name: 'medium' },
  { value: 'Abcdefg1', expected: 'Kuat', name: 'strong' },
] as const;

async function setPassword(page: Page, value: string) {
  await page.locator('input#password').fill(value);
  await page.waitForTimeout(240);
}

async function readLayout(page: Page) {
  return page.evaluate(() => {
    const input = document.querySelector('input#password') as HTMLInputElement;
    const indicator = document.querySelector('[data-slot="password-strength"]') as HTMLElement;
    const toggle = document.querySelector(
      '[data-slot="password-field"] [data-slot="password-input"] button',
    ) as HTMLButtonElement;
    const error = document.querySelector('#password-error') as HTMLElement | null;
    const description = [...document.querySelectorAll('[data-slot="password-field"] p')].find(
      (node) => node.textContent?.includes('Gunakan kombinasi'),
    ) as HTMLElement | undefined;

    const rect = (element: Element) => {
      const value = element.getBoundingClientRect();
      return { top: value.top, bottom: value.bottom, left: value.left, right: value.right };
    };

    return {
      viewportWidth: document.documentElement.clientWidth,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      input: rect(input),
      indicator: rect(indicator),
      toggle: rect(toggle),
      error: error ? rect(error) : null,
      description: description ? rect(description) : null,
      visible: indicator.getAttribute('data-visible'),
      ariaHidden: indicator.getAttribute('aria-hidden'),
      height: indicator.getBoundingClientRect().height,
      label: indicator.querySelector('[role="status"]')?.textContent?.trim() ?? null,
    };
  });
}

function expectNoHorizontalOverflow(layout: Awaited<ReturnType<typeof readLayout>>) {
  expect(layout.overflow, 'horizontal overflow').toBeLessThanOrEqual(0);
  for (const [name, box] of Object.entries({
    input: layout.input,
    indicator: layout.indicator,
    toggle: layout.toggle,
    description: layout.description,
    error: layout.error,
  })) {
    if (!box) continue;
    expect(box.left, `${name} clipped kiri`).toBeGreaterThanOrEqual(-0.5);
    expect(box.right, `${name} clipped kanan`).toBeLessThanOrEqual(layout.viewportWidth + 0.5);
  }
}

function expectToggleInsideInput(layout: Awaited<ReturnType<typeof readLayout>>) {
  const { input, toggle } = layout;
  expect(toggle.left).toBeGreaterThanOrEqual(input.left - 0.5);
  expect(toggle.right).toBeLessThanOrEqual(input.right + 0.5);
  expect(toggle.top).toBeGreaterThanOrEqual(input.top - 0.5);
  expect(toggle.bottom).toBeLessThanOrEqual(input.bottom + 0.5);
  expect(
    Math.abs((input.top + input.bottom) / 2 - (toggle.top + toggle.bottom) / 2),
  ).toBeLessThanOrEqual(1);
}

for (const viewport of VIEWPORTS) {
  test(`password strength responsif ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/register');

    const captureDir = path.join('artifacts', 'password-strength', viewport.name);
    if (viewport.capture && process.env.PW_CAPTURE_SCREENSHOTS === '1') {
      fs.mkdirSync(captureDir, { recursive: true });
    }

    // Empty state.
    let layout = await readLayout(page);
    expect(layout.visible).toBe('false');
    expect(layout.height).toBe(0);
    expect(layout.ariaHidden).toBe('true');
    expectToggleInsideInput(layout);
    expectNoHorizontalOverflow(layout);
    if (viewport.capture && process.env.PW_CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({ path: path.join(captureDir, 'empty.png'), fullPage: true });
    }

    // Focused empty state.
    await page.locator('input#password').focus();
    await page.waitForTimeout(120);
    layout = await readLayout(page);
    expect(layout.visible).toBe('false');
    expect(layout.height).toBe(0);
    expectToggleInsideInput(layout);
    expectNoHorizontalOverflow(layout);
    if (viewport.capture && process.env.PW_CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({
        path: path.join(captureDir, 'focused-empty.png'),
        fullPage: true,
      });
    }

    // Empty -> weak -> medium -> strong.
    for (const state of STATES.filter((entry) => entry.expected)) {
      await setPassword(page, state.value);
      layout = await readLayout(page);
      expect(layout.visible, state.name).toBe('true');
      expect(layout.ariaHidden, state.name).toBe('false');
      expect(layout.label, state.name).toContain(state.expected!);
      expect(layout.height, state.name).toBeGreaterThan(0);
      expectToggleInsideInput(layout);
      expectNoHorizontalOverflow(layout);
      if (layout.description) {
        expect(layout.indicator.bottom, `${state.name} overlap description`).toBeLessThanOrEqual(
          layout.description.top + 0.5,
        );
      }
      if (viewport.capture && process.env.PW_CAPTURE_SCREENSHOTS === '1') {
        await page.screenshot({ path: path.join(captureDir, `${state.name}.png`), fullPage: true });
      }
    }

    // Password visible state (indikator tidak berubah).
    const toggle = page
      .locator('[data-slot="password-field"] [data-slot="password-input"] button')
      .first();
    await toggle.click();
    layout = await readLayout(page);
    expect(layout.visible).toBe('true');
    expectToggleInsideInput(layout);
    expectNoHorizontalOverflow(layout);
    if (viewport.capture && process.env.PW_CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({ path: path.join(captureDir, 'visible.png'), fullPage: true });
    }
    await toggle.click();

    // Validation error state.
    await page.locator('input#name').fill('Pasien Uji');
    await page.locator('input#email').fill('pasien.uji@example.test');
    await setPassword(page, 'abc');
    await page.getByRole('button', { name: 'Buat Akun Pasien' }).click();
    await expect(page.locator('#password-error')).toBeVisible();
    layout = await readLayout(page);
    expect(layout.visible).toBe('true');
    expectNoHorizontalOverflow(layout);
    if (layout.error) {
      expect(layout.indicator.bottom, 'overlap error').toBeLessThanOrEqual(layout.error.top + 0.5);
    }
    if (viewport.capture && process.env.PW_CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({ path: path.join(captureDir, 'error.png'), fullPage: true });
    }

    // Autofill simulation pada viewport ini.
    await page.goto('/register');
    await page.locator('input#password').fill('a');
    await expect(page.locator('[data-slot="password-strength"]')).toHaveAttribute(
      'data-visible',
      'true',
    );
    await page.locator('input#password').fill('');
    await expect(page.locator('[data-slot="password-strength"]')).toHaveAttribute(
      'data-visible',
      'false',
    );
    await page.evaluate(() => {
      const input = document.querySelector('input#password') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Abcdefg1');
      input.dispatchEvent(
        new AnimationEvent('animationstart', {
          animationName: 'hafta-autofill-detect',
          bubbles: true,
        }),
      );
    });
    await expect(page.locator('[data-slot="password-strength"]')).toHaveAttribute(
      'data-visible',
      'true',
    );
    layout = await readLayout(page);
    expect(layout.label).toContain('Kuat');
    expectNoHorizontalOverflow(layout);
  });
}
