/* Temporary verification harness for Hafta Superadmin UI standardization. */
const { chromium } = require('@playwright/test');
const fs = require('fs');

function env(key) {
  const raw = fs.readFileSync('.env', 'utf8');
  for (const line of raw.split('\n')) {
    if (line.startsWith(`${key}=`)) {
      let value = line.slice(key.length + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      return value;
    }
  }
  return '';
}

const results = {};
function record(key, value) {
  results[key] = value;
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultNavigationTimeout(180_000);
  page.setDefaultTimeout(60_000);
  const consoleErrors = [];
  const pageErrors = [];
  let saveRequests = 0;
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 240));
  });
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 240)));
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/dashboard/maintenance')) saveRequests += 1;
  });

  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (typeof key === 'string' && key.startsWith('hafta:product-tour:')) {
        return JSON.stringify({ status: 'skipped', updatedAt: new Date().toISOString() });
      }
      return original.call(this, key);
    };
  });

  await page.goto('http://localhost:3000/login', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /masuk/i }).waitFor({ timeout: 60_000 });
  await page.locator('input[name="email"]').fill(env('SUPER_ADMIN_EMAIL'));
  await page.locator('input[name="password"]').fill(env('SUPER_ADMIN_PASSWORD'));
  await page.waitForTimeout(2500);
  await page.waitForFunction(() => { const b=[...document.querySelectorAll('button[type=submit]')].at(-1); return b && !b.disabled; }, { timeout: 120000 });
  await page.getByRole('button', { name: /masuk/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 90_000, waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: /Halo,/ }).waitFor({ timeout: 60_000 });
  await page.getByRole('button', { name: /lewati/i }).click({ timeout: 3000 }).catch(() => {});
  await page.getByRole('button', { name: /tetap masuk/i }).click({ timeout: 3000 }).catch(() => {});

  // Sidebar IA
  const aside = page.locator('aside').first();
  record('sidebar_text', (await aside.innerText()).replace(/\s+/g, ' ').trim());
  record('sidebar_has_jadwal', await aside.getByText('Jadwal', { exact: true }).count());
  record('sidebar_has_pasien', await aside.getByText('Pasien', { exact: true }).count());
  record('sidebar_groups', await aside.locator('p.font-mono').allInnerTexts());

  // Collapse + tooltip
  await page.getByRole('button', { name: 'Ciutkan sidebar' }).click();
  await page.waitForTimeout(500);
  const usersLink = aside.getByRole('link', { name: 'Pengguna' });
  await usersLink.hover();
  await page.waitForTimeout(2500);
  const tooltip = page.locator('[data-slot="tooltip-content"]');
  record('sidebar_tooltip_visible', await tooltip.isVisible());
  record('sidebar_tooltip_text', await tooltip.innerText().catch(() => ''));
  const tooltipStyle = await tooltip
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        background: s.backgroundColor,
        color: s.color,
        fontSize: s.fontSize,
        maxWidth: s.maxWidth,
        borderRadius: s.borderRadius,
      };
    })
    .catch(() => null);
  record('tooltip_style', tooltipStyle);
  // duplicate labels in collapsed sidebar: no legacy floating label divs
  record('legacy_sidebar_labels', await aside.locator('div.absolute.left-full, div.absolute.left-\\[calc\\(100\\%\\+8px\\)\\]').count());
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Perluas sidebar' }).click();
  await page.waitForTimeout(400);

  // ScrollArea thumb (attention queue)
  const scrollArea = page.locator('[data-slot="scroll-area"]').first();
  await scrollArea.scrollIntoViewIfNeeded();
  const thumb = scrollArea.locator('[data-slot="scroll-area-thumb"]').first();
  await page.waitForTimeout(500);
  record('scroll_thumb', await thumb.evaluate((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return { width: s.width, backgroundColor: s.backgroundColor, borderRadius: s.borderRadius, height: r.height };
  }).catch(() => null));
  record('scroll_wrapper_height', await scrollArea.evaluate((el) => el.getBoundingClientRect().height).catch(() => null));

  // Maintenance page
  await page.goto('http://localhost:3000/dashboard/maintenance', { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Pemeliharaan Situs' }).waitFor({ timeout: 60_000 });

  const saveButton = page.getByRole('button', { name: /Simpan pengaturan/i });
  const previewLink = page.getByRole('link', { name: /Pratinjau halaman/i });
  const buttonMetrics = async (locator) =>
    locator.evaluate((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        height: Math.round(r.height * 100) / 100,
        padding: `${s.paddingTop} ${s.paddingRight}`,
        fontSize: s.fontSize,
        fontWeight: s.fontWeight,
        borderRadius: s.borderRadius,
        background: s.backgroundColor,
        color: s.color,
      };
    });
  record('save_button', await buttonMetrics(saveButton));
  record('preview_button', await buttonMetrics(previewLink));

  const trigger = page.locator('#maintenance-until-trigger');
  record('picker_trigger_tag', await trigger.evaluate((el) => el.tagName));
  await trigger.scrollIntoViewIfNeeded();

  // Click text area (left side, away from icon) opens picker
  const box = await trigger.boundingBox();
  await page.mouse.click(box.x + 40, box.y + box.height / 2);
  const popover = page.locator('[data-slot="popover-content"]');
  record('picker_open_from_text', await popover.isVisible());
  record('picker_border_focus', await trigger.evaluate((el) => getComputedStyle(el).borderColor));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Click trailing icon opens picker
  await page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
  record('picker_open_from_icon', await popover.isVisible());

  // Pick a day (first enabled grid day)
  const dayButtons = popover.locator('div.grid.grid-cols-7 button:not([disabled])');
  await dayButtons.first().click();
  await page.waitForTimeout(200);
  record('picker_stays_open_after_day', await popover.isVisible());
  record('picker_value_after_day', await page.locator('#maintenance-until').inputValue());

  // Pick time
  await popover.getByRole('combobox', { name: 'Pilih jam' }).click();
  await page.getByRole('option', { name: '20', exact: true }).click();
  await page.waitForTimeout(200);
  await popover.getByRole('combobox', { name: 'Pilih menit' }).click();
  await page.getByRole('option', { name: '30', exact: true }).click();
  await page.waitForTimeout(300);
  record('picker_value_after_time', await page.locator('#maintenance-until').inputValue());
  record('picker_trigger_text', (await trigger.innerText()).replace(/\s+/g, ' ').trim());
  record('picker_open_after_time', await popover.isVisible());

  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  record('save_requests_during_pick', saveRequests);
  record('maintenance_toast_present', await page.locator('[data-sonner-toast]').count());

  // InfoTooltip keyboard + escape
  const infoTrigger = page.getByRole('button', { name: 'Penjelasan perkiraan selesai' });
  await infoTrigger.focus();
  await page.waitForTimeout(700);
  record('info_tooltip_on_focus', await page.locator('[data-slot="tooltip-content"]').isVisible());
  record('info_tooltip_content', await page.locator('[data-slot="tooltip-content"]').innerText());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  record('info_tooltip_escape_closed', await page.locator('[data-slot="tooltip-content"]').count());
  record('info_tooltip_trigger_type', await infoTrigger.getAttribute('type'));

  // Other superadmin pages load
  const routes = ['/dashboard/users', '/dashboard/audit-logs', '/dashboard/settings', '/dashboard/backup-recovery', '/dashboard/sessions', '/dashboard/profile'];
  const routeResults = {};
  for (const route of routes) {
    await page.goto(`http://localhost:3000${route}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const header = await page.locator('header h1').first().innerText().catch(() => '');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    routeResults[route] = { header, overflow };
  }
  record('routes', routeResults);

  // Responsive overflow check on maintenance
  const viewports = [
    [320, 568], [375, 812], [430, 932], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080],
  ];
  const responsive = {};
  await page.goto('http://localhost:3000/dashboard/maintenance', { waitUntil: 'domcontentloaded' });
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(350);
    responsive[`${width}x${height}`] = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  }
  record('maintenance_overflow', responsive);

  record('console_errors', consoleErrors);
  record('page_errors', pageErrors);

  await browser.close();
  console.log(JSON.stringify(results, null, 2));
})().catch((e) => {
  console.error('HARNESS_FAILED', e);
  process.exit(1);
});
