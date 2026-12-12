import { expect, test } from '@playwright/test';

/**
 * Uji integrasi Turnstile pada alur auth publik.
 *
 * Server uji dijalankan dengan kunci uji resmi Cloudflare (lihat
 * playwright.config.ts) sehingga verifikasi berjalan otomatis tanpa interaksi.
 */

const TURNSTILE_TOKEN_HEADER = 'x-turnstile-token';
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

test.describe('Turnstile — alur auth publik', () => {
  test('login: widget tampil dan tombol aktif otomatis tanpa interaksi', async ({ page }) => {
    await page.goto('/login');

    const widget = page.locator('form iframe[src*="challenges.cloudflare.com"]').first();
    await expect(widget).toBeVisible({ timeout: 30_000 });

    const submit = page.getByRole('button', { name: /^Masuk$/ });
    await expect(submit).toBeEnabled({ timeout: 30_000 });
  });

  test('register: widget tampil dan tombol aktif otomatis tanpa interaksi', async ({ page }) => {
    await page.goto('/register');

    const widget = page.locator('form iframe[src*="challenges.cloudflare.com"]').first();
    await expect(widget).toBeVisible({ timeout: 30_000 });

    const submit = page.getByRole('button', { name: 'Buat Akun Pasien' });
    await expect(submit).toBeEnabled({ timeout: 30_000 });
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
