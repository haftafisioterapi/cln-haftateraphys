import { expect, test } from '@playwright/test';

/**
 * Uji integrasi Turnstile pada alur auth publik.
 *
 * Gunakan widget Non-interactive asli dengan hostname yang diizinkan.
 * Pengujian melihat status formulir dan token respons widget.
 */

const TURNSTILE_TOKEN_HEADER = 'x-turnstile-token';

test.describe('Turnstile — alur auth publik', () => {
  test('login: verifikasi otomatis tanpa interaksi dan tombol aktif', async ({ page }) => {
    await page.goto('/login');

    const status = page.locator('#login-turnstile-status');
    await expect(status).toHaveText(/Verifikasi keamanan selesai/, { timeout: 30_000 });

    const widgetBox = status.locator('xpath=preceding-sibling::div[1]');
    const box = await widgetBox.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThan(40);

    await expect(page.getByRole('button', { name: /^Masuk$/ })).toBeEnabled();
  });

  test('register: verifikasi otomatis tanpa interaksi dan tombol aktif', async ({ page }) => {
    await page.goto('/register');

    const status = page.locator('#register-turnstile-status');
    await expect(status).toHaveText(/Verifikasi keamanan selesai/, { timeout: 30_000 });

    await expect(page.getByRole('button', { name: 'Buat Akun Pasien' })).toBeEnabled();
  });

  test('login mobile 320px tidak mengalami overflow horizontal', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/login');

    await expect(page.locator('#login-turnstile-status')).toHaveText(/Verifikasi keamanan selesai/, {
      timeout: 30_000,
    });

    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(fits).toBe(true);
  });

  test('login tanpa token Turnstile ditolak sebelum kredensial diproses', async ({ request }) => {
    const response = await request.post('/api/auth/sign-in/email', {
      data: { email: 'tidak.ada@example.test', password: 'SalahSekali!2026' },
    });

    expect(response.status()).toBe(400);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('TURNSTILE_REQUIRED');
  });

  test('register tanpa token Turnstile ditolak sebelum akun dibuat', async ({ request }) => {
    const response = await request.post('/api/auth/sign-up/email', {
      data: { name: 'Uji', email: 'uji.turnstile@example.test', password: 'KuatSekali!2026' },
    });

    expect(response.status()).toBe(400);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('TURNSTILE_REQUIRED');
  });

  for (const [route, endpoint] of [
    ['login', 'sign-in'],
    ['register', 'sign-up'],
  ] as const) {
    test(`${route}: token asli lolos Siteverify dan penggunaan ulang ditolak`, async ({ page }) => {
      await page.goto(`/${route}`);
      await expect(page.locator(`#${route}-turnstile-status`)).toHaveText(/Verifikasi keamanan selesai/, {
        timeout: 30_000,
      });
      const token = await page.locator('input[name="cf-turnstile-response"]').inputValue();
      expect(Boolean(token)).toBe(true);

      const submitToken = () =>
        page.request.post(`/api/auth/${endpoint}/email`, {
          headers: { [TURNSTILE_TOKEN_HEADER]: token, Origin: new URL(page.url()).origin },
          // Payload sengaja tidak lengkap agar pengujian tidak membuat akun.
          data: {},
        });

      const response = await submitToken();
      const body = (await response.json()) as { code?: string };
      expect(response.status()).toBe(400);
      expect(body.code ?? '').not.toMatch(/^TURNSTILE_/);

      // Beri waktu untuk propagasi status penukaran token di Cloudflare.
      await expect
        .poll(
          async () => {
            const replay = await submitToken();
            const result = (await replay.json()) as { code?: string };
            return result.code;
          },
          { intervals: [5_000], timeout: 20_000 },
        )
        .toBe('TURNSTILE_EXPIRED');
    });
  }
});
