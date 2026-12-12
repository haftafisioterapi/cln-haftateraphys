import { defineConfig } from '@playwright/test';

/**
 * Regression test browser untuk kontrak overlay HAFTA
 * (lihat docs/DROPDOWN-STANDARD.md).
 *
 * Memakai Chrome yang sudah terpasang di mesin (channel: 'chrome') karena
 * Playwright tidak menyediakan binary Chromium untuk macOS 13.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000',
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 800 },
    trace: 'off',
    video: 'off',
  },
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : {
        command: 'pnpm dev',
        url: 'http://localhost:3000',
        reuseExistingServer: true,
        timeout: 180_000,
        // Kunci uji resmi Cloudflare agar widget dapat diverifikasi otomatis
        // oleh browser otomatis. Hanya untuk server uji lokal; produksi
        // menolak kunci uji (lihat lib/security/turnstile/verify-turnstile.ts).
        env: {
          NEXT_PUBLIC_TURNSTILE_SITE_KEY:
            process.env.E2E_TURNSTILE_SITE_KEY ?? '1x00000000000000000000AA',
          TURNSTILE_SECRET_KEY:
            process.env.E2E_TURNSTILE_SECRET_KEY ?? '1x0000000000000000000000000000000AA',
        },
      },
});
