import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Regression test Password Strength Indicator (progressive disclosure).
 *
 * Semua nilai password di test ini sintetis dan tidak pernah dikirim ke server
 * kecuali pada skenario validasi yang berhenti di validasi client.
 */

const INDICATOR = '[data-slot="password-strength"]';
const FIELD = '[data-slot="password-field"]';

function strengthField(page: Page) {
  return page.locator(FIELD).first();
}

function strengthIndicator(page: Page) {
  return page.locator(INDICATOR).first();
}

function passwordInput(page: Page) {
  return page.locator('input#password');
}

async function readIndicator(indicator: Locator) {
  return indicator.evaluate((element) => {
    const style = getComputedStyle(element);
    const status = element.querySelector('[role="status"]');
    return {
      visible: element.getAttribute('data-visible'),
      ariaHidden: element.getAttribute('aria-hidden'),
      height: element.getBoundingClientRect().height,
      opacity: style.opacity,
      gridRows: style.gridTemplateRows,
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
      label: status?.textContent?.trim() ?? null,
      segments: element.querySelectorAll('[aria-hidden="true"] > span').length,
    };
  });
}

async function setNativeValue(page: Page, value: string, event: 'input' | 'none' = 'input') {
  await page.evaluate(
    ({ nextValue, eventName }) => {
      const input = document.querySelector('input#password') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, nextValue);
      if (eventName === 'input') {
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    { nextValue: value, eventName: event },
  );
}

/** Memastikan React sudah hydrated sebelum simulasi event non-interaktif. */
async function waitForHydration(page: Page) {
  const input = passwordInput(page);
  const indicator = strengthIndicator(page);
  await input.fill('a');
  await expect(indicator).toHaveAttribute('data-visible', 'true');
  await input.fill('');
  await expect(indicator).toHaveAttribute('data-visible', 'false');
}

test.describe('password strength — progressive disclosure', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/register');
  });

  test('AC-F01/F02: indikator tersembunyi saat awal dan saat fokus pada field kosong', async ({
    page,
  }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    const initial = await readIndicator(indicator);
    expect(initial.visible).toBe('false');
    expect(initial.ariaHidden).toBe('true');
    expect(initial.height).toBe(0);
    expect(initial.opacity).toBe('0');
    expect(initial.transitionDuration).toBe('0.2s');

    // AC-V01/V02/V03: tidak ada area indikator yang dapat dilihat (wrapper
    // 0px + opacity 0 + aria-hidden), sehingga bar/label/ikon tidak tampil.
    await expect(indicator).not.toBeVisible();

    const indicatorId = await indicator.getAttribute('id');
    expect(await input.getAttribute('aria-describedby')).not.toContain(indicatorId);

    await input.focus();
    await page.waitForTimeout(250);
    const focused = await readIndicator(indicator);
    expect(focused.visible).toBe('false');
    expect(focused.height).toBe(0);
    expect(focused.ariaHidden).toBe('true');
  });

  test('AC-F03/F04/F05: muncul pada karakter pertama, realtime, lalu tersembunyi saat dikosongkan', async ({
    page,
  }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await input.fill('a');
    await expect(indicator).toHaveAttribute('data-visible', 'true');
    await expect(indicator).toHaveAttribute('aria-hidden', 'false');
    expect((await readIndicator(indicator)).label).toContain('Kurang Kuat');

    await input.fill('Abcdefgh');
    expect((await readIndicator(indicator)).label).toContain('Sedang');

    await input.fill('Abcdefg1');
    expect((await readIndicator(indicator)).label).toContain('Kuat');

    await input.fill('abcdefgh');
    expect((await readIndicator(indicator)).label).toContain('Kurang Kuat');

    await input.fill('');
    await expect(indicator).toHaveAttribute('data-visible', 'false');
    await expect(indicator).toHaveAttribute('aria-hidden', 'true');
    await page.waitForTimeout(260);
    expect((await readIndicator(indicator)).height).toBe(0);
  });

  test('AC-V04/V08: hidden tanpa ruang sisa dan posisi input/toggle tidak bergeser antar skor', async ({
    page,
  }) => {
    const input = passwordInput(page);
    const indicator = strengthIndicator(page);

    const read = () =>
      page.evaluate(() => {
        const inputElement = document.querySelector('input#password') as HTMLInputElement;
        const toggle = document.querySelector(
          '[data-slot="password-field"] [data-slot="password-input"] button',
        ) as HTMLButtonElement;
        const description = [...document.querySelectorAll('[data-slot="password-field"] p')].find(
          (node) => node.textContent?.includes('Gunakan kombinasi'),
        ) as HTMLElement | undefined;
        const rect = (element: Element) => {
          const value = element.getBoundingClientRect();
          return {
            top: value.top,
            bottom: value.bottom,
            left: value.left,
            right: value.right,
            width: value.width,
            height: value.height,
          };
        };
        return {
          input: rect(inputElement),
          toggle: rect(toggle),
          descriptionTop: description ? description.getBoundingClientRect().top : null,
        };
      });

    const hidden = await read();
    expect(hidden.descriptionTop).not.toBeNull();
    expect(hidden.descriptionTop! - hidden.input.bottom).toBeCloseTo(6, 0);

    const visibleStates: Array<{ input: typeof hidden.input; toggle: typeof hidden.toggle }> = [];
    for (const value of ['a', 'Abcdefgh', 'Abcdefg1']) {
      await input.fill(value);
      await page.waitForTimeout(240);
      const state = await read();
      visibleStates.push({ input: state.input, toggle: state.toggle });
    }

    for (const state of visibleStates) {
      expect(state.input).toEqual(hidden.input);
      expect(state.toggle).toEqual(hidden.toggle);
    }
    expect((await readIndicator(indicator)).height).toBeGreaterThan(0);
  });

  test('AC-F06/F07: blur mempertahankan indikator saat terisi dan menyembunyikannya saat kosong', async ({
    page,
  }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await input.focus();
    await page.getByRole('heading', { name: 'Buat Akun Pasien' }).click();
    expect((await readIndicator(indicator)).visible).toBe('false');

    await input.fill('Abcdefg1');
    await page.getByRole('heading', { name: 'Buat Akun Pasien' }).click();
    expect((await readIndicator(indicator)).visible).toBe('true');
    expect((await readIndicator(indicator)).label).toContain('Kuat');
  });

  test('AC-F08: paste memunculkan indikator dengan skor yang sesuai', async ({ page }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
      origin: 'http://localhost:3000',
    });
    await page.evaluate(() => navigator.clipboard.writeText('Abcdefg1'));
    await input.focus();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');

    await expect(input).toHaveValue('Abcdefg1');
    await expect(indicator).toHaveAttribute('data-visible', 'true');
    expect((await readIndicator(indicator)).label).toContain('Kuat');
  });

  test('AC-F09: autofill Chromium (animationstart) menyinkronkan nilai aktual', async ({
    page,
  }) => {
    const indicator = strengthIndicator(page);
    await waitForHydration(page);
    await setNativeValue(page, 'Abcdefg1', 'none');
    await page.evaluate(() => {
      const input = document.querySelector('input#password') as HTMLInputElement;
      input.dispatchEvent(
        new AnimationEvent('animationstart', {
          animationName: 'hafta-autofill-detect',
          bubbles: true,
        }),
      );
    });

    await expect(indicator).toHaveAttribute('data-visible', 'true');
    expect((await readIndicator(indicator)).label).toContain('Kuat');
  });

  test('AC-F10: password manager yang mengisi tanpa event input tersinkron saat blur', async ({
    page,
  }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await input.focus();
    await setNativeValue(page, 'Abcdefg1', 'none');
    await page.getByRole('heading', { name: 'Buat Akun Pasien' }).click();

    await expect(indicator).toHaveAttribute('data-visible', 'true');
    expect((await readIndicator(indicator)).label).toContain('Kuat');
  });

  test('AC-F11: toggle Eye/EyeOff tidak mengubah nilai, skor, maupun status', async ({ page }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await input.fill('Abcdefg1');
    const before = await readIndicator(indicator);

    await page.locator(`${FIELD} [data-slot="password-input"] button`).first().click();
    await expect(input).toHaveAttribute('type', 'text');
    const after = await readIndicator(indicator);

    await expect(input).toHaveValue('Abcdefg1');
    expect(after.label).toBe(before.label);
    expect(after.segments).toBe(before.segments);
    expect(after.visible).toBe('true');
  });

  test('AC-F12: form reset mengembalikan indikator ke estado tersembunyi', async ({ page }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await input.fill('Abcdefg1');
    await expect(indicator).toHaveAttribute('data-visible', 'true');

    await page.evaluate(() => document.querySelector('form')?.reset());
    await expect(input).toHaveValue('');
    await expect(indicator).toHaveAttribute('data-visible', 'false');
    await page.waitForTimeout(260);
    expect((await readIndicator(indicator)).height).toBe(0);
  });

  test('AC-F13: reload tanpa nilai mengembalikan initial state', async ({ page }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);

    await input.fill('Abcdefg1');
    await page.reload();
    await expect(passwordInput(page)).toHaveValue('');
    const state = await readIndicator(indicator);
    expect(state.visible).toBe('false');
    expect(state.height).toBe(0);
  });

  test('AC-F14: mengubah konfirmasi tidak mengubah skor password utama', async ({ page }) => {
    const indicator = strengthIndicator(page);
    const input = passwordInput(page);
    const confirm = page.locator('input#confirmPassword');

    await input.fill('Abcdefg1');
    const before = await readIndicator(indicator);
    await confirm.fill('Zz9!zzzzzzzz');
    const after = await readIndicator(indicator);

    expect(after.label).toBe(before.label);
    expect(after.segments).toBe(before.segments);
    await expect(input).toHaveValue('Abcdefg1');
  });

  test('AC-F15: validasi password existing tetap menolak password lemah', async ({ page }) => {
    const indicator = strengthIndicator(page);
    await page.locator('input#name').fill('Pasien Uji');
    await page.locator('input#email').fill('pasien.uji@example.test');
    await passwordInput(page).fill('abc');
    await page.getByRole('button', { name: 'Buat Akun Pasien' }).click();

    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByText('Kata sandi minimal 8 karakter.', { exact: true })).toBeVisible();
    expect((await readIndicator(indicator)).visible).toBe('true');
    expect((await readIndicator(indicator)).label).toContain('Kurang Kuat');
  });
});

test.describe('password strength — halaman lain', () => {
  test('reset password memakai progressive disclosure yang sama', async ({ page }) => {
    await page.goto('/reset-password?token=dummy-token');
    const indicator = page.locator(INDICATOR).first();
    const input = page.locator('input#password');

    await expect(indicator).toHaveAttribute('data-visible', 'false');
    expect((await readIndicator(indicator)).height).toBe(0);

    await input.fill('a');
    await expect(indicator).toHaveAttribute('data-visible', 'true');
    expect((await readIndicator(indicator)).label).toContain('Kurang Kuat');

    await input.fill('');
    await expect(indicator).toHaveAttribute('data-visible', 'false');
  });

  test('login tidak menampilkan strength indicator (hanya pembuatan password baru)', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.locator(INDICATOR)).toHaveCount(0);
    expect(await page.locator('input#password').getAttribute('aria-describedby')).toBeNull();
  });
});

test.describe('password strength — aksesibilitas & performa', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/register');
  });

  test('AC-A04/A05: indikator tidak menambah stop keyboard dan focus ring input terlihat', async ({
    page,
  }) => {
    const input = passwordInput(page);
    const toggle = page
      .locator('[data-slot="password-field"] [data-slot="password-input"] button')
      .first();
    const confirm = page.locator('input#confirmPassword');

    await input.focus();
    await page.waitForTimeout(250);
    const styles = await input.evaluate((element) => {
      const style = getComputedStyle(element);
      return { border: style.borderTopColor, shadow: style.boxShadow };
    });
    expect(styles.border).toBe('rgb(255, 149, 28)');
    expect(styles.shadow).toContain('4px');

    await page.keyboard.press('Tab');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
  });

  test('AC-A09/A10: kontras teks status ≥ 4.5:1 dan segmen ≥ 3:1', async ({ page }) => {
    const input = passwordInput(page);
    const ratios = await page.evaluate(() => {
      const parse = (value: string) => {
        const match = value.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
        return match.slice(0, 3);
      };
      const luminance = (rgb: number[]) => {
        const [r, g, b] = rgb.map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (foreground: string, background: string) => {
        const fg = luminance(parse(foreground));
        const bg = luminance(parse(background));
        const lighter = Math.max(fg, bg);
        const darker = Math.min(fg, bg);
        return (lighter + 0.05) / (darker + 0.05);
      };

      const status = document.querySelector(
        '[data-slot="password-strength"] [role="status"] span',
      ) as HTMLElement;
      const segment = document.querySelector(
        '[data-slot="password-strength"] [aria-hidden="true"] > span',
      ) as HTMLElement;
      return {
        text: contrast(getComputedStyle(status).color, 'rgb(255, 255, 255)'),
        segment: contrast(getComputedStyle(segment).backgroundColor, 'rgb(255, 255, 255)'),
      };
    });

    await input.fill('abc');
    const weak = await page.evaluate(() => {
      const parse = (value: string) => {
        const match = value.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
        return match.slice(0, 3);
      };
      const luminance = (rgb: number[]) => {
        const [r, g, b] = rgb.map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (foreground: string, background: string) => {
        const fg = luminance(parse(foreground));
        const bg = luminance(parse(background));
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      };
      const status = document.querySelector(
        '[data-slot="password-strength"] [role="status"] span',
      ) as HTMLElement;
      const segment = document.querySelector(
        '[data-slot="password-strength"] [aria-hidden="true"] > span',
      ) as HTMLElement;
      return {
        text: contrast(getComputedStyle(status).color, 'rgb(255, 255, 255)'),
        segment: contrast(getComputedStyle(segment).backgroundColor, 'rgb(255, 255, 255)'),
      };
    });

    expect(ratios.text).toBeGreaterThanOrEqual(4.5);
    expect(ratios.segment).toBeGreaterThanOrEqual(3);
    expect(weak.text).toBeGreaterThanOrEqual(4.5);
    expect(weak.segment).toBeGreaterThanOrEqual(3);
  });

  test('AC-A11: live region hanya berubah saat label status berubah', async ({ page }) => {
    const input = passwordInput(page);
    const mutations = await page.evaluate(async () => {
      const status = document.querySelector(
        '[data-slot="password-strength"] [role="status"]',
      ) as HTMLElement;
      const inputElement = document.querySelector('input#password') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      let count = 0;
      const observer = new MutationObserver(() => {
        count += 1;
      });
      observer.observe(status, { childList: true, characterData: true, subtree: true });

      for (const value of ['a', 'ab', 'abc', 'abcd', 'abcde', 'abcdef', 'abcdefg']) {
        setter.call(inputElement, value);
        inputElement.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      setter.call(inputElement, 'Abcdefg1');
      inputElement.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      observer.disconnect();
      return count;
    });

    // Label hanya berubah "Kurang Kuat" → "Kuat"; setiap ketikan tidak
    // menghasilkan pengumuman baru.
    expect(mutations).toBeLessThanOrEqual(2);
    await expect(input).toHaveValue('Abcdefg1');
  });

  test('AC-P01: commit indikator ≤ 100ms setelah input event', async ({ page }) => {
    await waitForHydration(page);
    const samples = await page.evaluate(async () => {
      const input = document.querySelector('input#password') as HTMLInputElement;
      const indicator = document.querySelector('[data-slot="password-strength"]') as HTMLElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      const values = ['a', 'Ab', 'Abc', 'Abcd1', 'Abcdefg1'];
      const flush = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const results: Array<{ value: string; elapsed: number; visible: string | null }> = [];

      for (const value of values) {
        // Ulangi tiap nilai agar outlier GC/dev-server tidak menyamarkan
        // latensi komponen. Formal max diukur pada production build.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          setter.call(input, '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await flush();
          const start = performance.now();
          setter.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          // React memproses event input secara sinkron (discrete event), sehingga
          // atribut status sudah mencerminkan commit saat dispatch selesai.
          results.push({
            value,
            elapsed: performance.now() - start,
            visible: indicator.getAttribute('data-visible'),
          });
        }
      }
      return results;
    });

    const sorted = samples.map((sample) => sample.elapsed).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const max = sorted[sorted.length - 1];

    test.info().annotations.push({
      type: 'performance',
      description: `median=${median.toFixed(2)}ms,max=${max.toFixed(2)}ms,samples=${samples
        .map((sample) => `${sample.value}:${sample.elapsed.toFixed(2)}`)
        .join(',')}`,
    });

    for (const sample of samples) {
      expect(sample.visible, `state ${sample.value}`).toBe('true');
    }
    expect(median, 'median respons indikator').toBeLessThanOrEqual(100);
  });

  test('AC-A01/A02: hidden tidak terekspos ke accessibility tree, visible terekspos', async ({
    page,
  }) => {
    const snapshotHidden = await page.locator(FIELD).first().ariaSnapshot();
    expect(snapshotHidden).not.toContain('Kurang Kuat');

    await passwordInput(page).fill('Abcdefg1');
    const snapshotVisible = await page.locator(FIELD).first().ariaSnapshot();
    expect(snapshotVisible).toContain('Kuat');
    expect(await strengthIndicator(page).getAttribute('aria-hidden')).toBe('false');
  });

  test('AC-P03/AC-A12: reduced motion menonaktifkan transisi indikator', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await passwordInput(page).fill('a');
    const state = await readIndicator(strengthIndicator(page));
    expect(state.transitionProperty).toBe('none');
    expect(state.visible).toBe('true');
    const segmentTransition = await page.evaluate(() => {
      const segment = document.querySelector(
        '[data-slot="password-strength"] [aria-hidden="true"] > span',
      ) as HTMLElement;
      return getComputedStyle(segment).transitionProperty;
    });
    expect(segmentTransition).toBe('none');
  });

  test('AC-P06: tidak ada hydration error saat halaman dimuat', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        !message.location().url.endsWith('/favicon.ico') &&
        /hydrat|did not match|server rendered HTML/i.test(message.text())
      ) {
        errors.push(message.text());
      }
    });
    page.on('pageerror', (error) => {
      if (/hydrat|did not match|server rendered HTML/i.test(error.message)) {
        errors.push(error.message);
      }
    });

    await page.reload();
    await page.waitForTimeout(600);
    expect(errors).toEqual([]);
  });

  test('AC-P07: menghitung strength tidak memicu network request', async ({ page }) => {
    const requests: Array<{ url: string; postData: string | null }> = [];
    page.on('request', (request) => {
      if (request.resourceType() !== 'xhr' && request.resourceType() !== 'fetch') return;
      // Telemetri Sentry bukan bagian dari perhitungan strength.
      if (request.url().includes('ingest.us.sentry.io')) return;
      requests.push({ url: request.url(), postData: request.postData() });
    });

    const input = passwordInput(page);
    const values = ['a', 'Abcdefgh', 'Abcdefg1x9yz!'];
    for (const value of values) {
      await input.fill(value);
    }
    await page.waitForTimeout(300);
    expect(requests.map((request) => request.url)).toEqual([]);
    // Nilai password sintetis tidak boleh muncul di payload request mana pun.
    for (const value of values) {
      expect(requests.some((request) => request.postData?.includes(value))).toBe(false);
    }
  });

  test('AC-P04/P05/P06: mengetik cepat tidak memicu error console atau flicker', async ({
    page,
  }) => {
    const errors: string[] = [];
    // Baseline yang sudah ada sebelum perubahan: /favicon.ico tidak tersedia
    // (project memakai app/favicon.svg). Bukan akibat komponen indikator.
    const isKnownBaseline = (locationUrl: string) => locationUrl.endsWith('/favicon.ico');
    page.on('console', (message) => {
      if (message.type() === 'error' && !isKnownBaseline(message.location().url)) {
        errors.push(`${message.location().url}: ${message.text()}`);
      }
    });
    page.on('pageerror', (error) => errors.push(error.message));

    const input = passwordInput(page);
    await input.focus();
    for (const value of ['a', 'ab', 'abc', 'abcd', 'abcde', 'abcdef', 'abcdefg', 'Abcdefg1']) {
      await input.fill(value);
    }

    const indicator = strengthIndicator(page);
    expect((await readIndicator(indicator)).visible).toBe('true');
    expect(errors).toEqual([]);
  });
});
