import { expect, test } from '@playwright/test';

/**
 * Uji integrasi Turnstile pada alur auth publik.
 *
 * Server uji dijalankan dengan kunci uji resmi Cloudflare (lihat
 * playwright.config.ts) sehingga verifikasi berjalan otomatis tanpa interaksi.
 * Widget resmi merender iframe di dalam shadow DOM tertutup, jadi status dan
 * tombol adalah bukti perilaku yang stabil — bukan struktur internal iframe.
 */

const TURNSTILE_TOKEN_HEADER = 'x-turnstile-token';
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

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

    await expect(page.locator('#login-turnstile-status')).toHaveText(
      /Verifikasi keamanan selesai/,
      { timeout: 30_000 },
    );

    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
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

  test('request dengan token valid diteruskan ke validasi kredensial Better Auth', async ({
    request,
  }) => {
    const response = await request.post('/api/auth/sign-in/email', {
      headers: { [TURNSTILE_TOKEN_HEADER]: DUMMY_TOKEN },
      data: { email: 'tidak.ada@example.test', password: 'SalahSekali!2026' },
    });

    // Bukan penolakan Turnstile: permintaan sudah lolos gerbang keamanan dan
    // ditolak oleh validasi kredensial/akun.
    const body = (await response.json()) as { code?: string };
    expect(body.code ?? '').not.toMatch(/^TURNSTILE_/);
  });
});
