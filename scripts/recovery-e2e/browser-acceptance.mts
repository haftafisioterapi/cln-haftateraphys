import { chromium, expect, request } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { syntheticTotp } from './totp';

type Account = { role: string; cookies: string };
const baseURL = process.env.HAFTA_UI_BASE_URL;
const accounts = JSON.parse(process.env.HAFTA_UI_ACCOUNTS ?? '{}') as Record<string, Account>;
const evidenceDir = process.env.HAFTA_UI_EVIDENCE_DIR;
const backupReference = process.env.HAFTA_UI_BACKUP_REFERENCE;
const mfaAccount = process.env.HAFTA_UI_MFA_ACCOUNT
  ? JSON.parse(process.env.HAFTA_UI_MFA_ACCOUNT) as { email: string; password: string; secret: string }
  : null;
const mfaEnrollmentAccount = process.env.HAFTA_UI_MFA_ENROLL_ACCOUNT
  ? JSON.parse(process.env.HAFTA_UI_MFA_ENROLL_ACCOUNT) as { id: string; email: string; password: string; cookies: string }
  : null;
const turnstileToken = process.env.HAFTA_UI_TURNSTILE_TOKEN;
const clinicalPatientId = process.env.HAFTA_UI_CLINICAL_PATIENT_ID;
const clinicalOtherPatientId = process.env.HAFTA_UI_CLINICAL_OTHER_PATIENT_ID;
const clinicalActionMarker = process.env.HAFTA_UI_CLINICAL_ACTION_MARKER;
const clinicalOnly = process.env.HAFTA_UI_CLINICAL_ONLY === '1';
const resolveFromHere = createRequire(import.meta.url);
if (!baseURL || !evidenceDir) throw new Error('isolated-browser-input-missing');
await mkdir(evidenceDir, { recursive: true, mode: 0o700 });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const failures: string[] = [];
const results: string[] = [];
let stage = 'browser-launch';
const progressTimer = setInterval(() => process.stdout.write(`CHECKPOINT ${stage}\n`), 15_000);
progressTimer.unref();
const routes: Record<string, string[]> = {
  SUPER_ADMIN: ['/dashboard/backup-recovery', '/dashboard/maintenance', '/dashboard/settings'],
  ADMIN: ['/dashboard/patients', '/dashboard/appointments', '/dashboard/users'],
  THERAPIST: ['/dashboard/patients', '/dashboard/appointments', '/dashboard/progress'],
  STAFF: ['/dashboard/users', '/dashboard/patients', '/dashboard/appointments'],
  USER: ['/dashboard', '/dashboard/appointments', '/dashboard/progress', '/dashboard/documents'],
};

function check(condition: unknown, label: string) {
  if (condition) results.push(label);
  else failures.push(label);
}

async function checkAccessibility(page: import('@playwright/test').Page, label: string, scopeSelector?: string) {
  await page.addScriptTag({ path: resolveFromHere.resolve('axe-core/axe.min.js') });
  const result = await page.evaluate(async (selector) => {
    const axe = (window as unknown as { axe?: { run: (context: Document, options: object) => Promise<{
      violations: Array<{ id: string; impact?: string | null; nodes: Array<{ target: string[] }> }>;
    }> } }).axe;
    if (!axe) throw new Error('axe-browser-api-unavailable');
    const context = selector ? document.querySelector(selector) : document;
    if (!context) throw new Error('axe-scope-not-found');
    return axe.run(context, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
  }, scopeSelector);
  const summary = result.violations.map((violation) =>
    `${violation.id}:${violation.impact ?? 'unknown'}:${violation.nodes.map((node) => node.target.join('+')).join('|')}`,
  ).join(',');
  check(result.violations.length === 0, `${label}-axe-${result.violations.length === 0 ? 'pass' : `violations-${summary}`}`);
}

async function contextFor(account: Account, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 }, reducedMotion: 'reduce' });
  const cookies = account.cookies.split(';').map((part) => part.trim()).filter(Boolean).flatMap((part) => {
    const separator = part.indexOf('=');
    if (separator < 1) return [];
    const name = part.slice(0, separator);
    return [{ name, value: part.slice(separator + 1), url: baseURL!, httpOnly: true,
      secure: name.startsWith('__Secure-'), sameSite: 'Lax' as const }];
  });
  await context.addCookies(cookies);
  return context;
}

try {
  if (!clinicalOnly && process.env.HAFTA_UI_MFA_ENROLL_ONLY !== '1' && mfaAccount && turnstileToken) {
    try {
    stage = 'actual-browser-mfa-login-context';
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });
    await context.route('**/turnstile/v0/api.js*', (route) => route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile={render:function(_container,options){setTimeout(function(){options.callback(${JSON.stringify(turnstileToken)})},0);return 'e2e-disposable-widget'},remove:function(){},reset:function(){}};`,
    }));
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.setDefaultNavigationTimeout(60_000);
    let observedLogin: { status: number; twoFactorRedirect: boolean; errorCode: string } | null = null;
    let observedTotp: { status: number; errorCode: string } | null = null;
    let loginRequestObserved = false;
    const failedAuthRequests: string[] = [];
    let submitObserved = false;
    let submitPrevented = false;
    const loginPageErrors: string[] = [];
    page.on('pageerror', (error) => loginPageErrors.push(error.name));
    page.on('requestfailed', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes('/api/auth/')) failedAuthRequests.push(path.slice(-80));
    });
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/sign-in/email')) loginRequestObserved = true;
    });
    page.on('response', (response) => {
      const path = new URL(response.url()).pathname;
      if (path.endsWith('/two-factor/verify-totp')) {
        void response.json().then((payload: unknown) => {
          const body = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
          const error = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
          observedTotp = { status: response.status(), errorCode: typeof error.code === 'string' ? error.code.slice(0, 40) : '' };
        }).catch(() => { observedTotp = { status: response.status(), errorCode: 'unparseable' }; });
        return;
      }
      if (!path.endsWith('/sign-in/email')) return;
      void response.json().then((payload: unknown) => {
        const body = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
        const data = body.data && typeof body.data === 'object' ? body.data as Record<string, unknown> : {};
        const error = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
        observedLogin = { status: response.status(), twoFactorRedirect: data.twoFactorRedirect === true,
          errorCode: typeof error.code === 'string' ? error.code.slice(0, 40) : '' };
      }).catch(() => undefined);
    });
    stage = 'actual-browser-mfa-login-page';
    await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
    const loginForm = page.locator('form')
      .filter({ has: page.locator('#email') })
      .filter({ has: page.locator('#password') }).first();
    const loginHydrated = await page.waitForFunction(() => {
      const form = document.querySelector('form');
      if (!(form instanceof HTMLFormElement)) return false;
      const propsKey = Object.keys(form).find((key) => key.startsWith('__reactProps$'));
      const props = propsKey ? (form as HTMLFormElement & Record<string, unknown>)[propsKey] : null;
      return Boolean(props && typeof props === 'object' && typeof (props as { onSubmit?: unknown }).onSubmit === 'function');
    }, undefined, { timeout: 20_000 }).then(() => true).catch(() => false);
    check(loginHydrated, 'browser-mfa-login-submit-handler-hydrated');
    await loginForm.evaluate((node) => {
      node.addEventListener('submit', (event) => {
        window.dispatchEvent(new CustomEvent('ha-qa-submit', { detail: { prevented: event.defaultPrevented } }));
        queueMicrotask(() => window.dispatchEvent(new CustomEvent('ha-qa-submit-state', { detail: { prevented: event.defaultPrevented } })));
      }, true);
    });
    await page.evaluate(() => {
      window.addEventListener('ha-qa-submit', () => { (window as Window & { __haSubmitSeen?: boolean }).__haSubmitSeen = true; });
      window.addEventListener('ha-qa-submit-state', (event) => {
        (window as Window & { __haSubmitPrevented?: boolean }).__haSubmitPrevented =
          Boolean((event as CustomEvent<{ prevented: boolean }>).detail.prevented);
      });
    });
    stage = 'actual-browser-mfa-email';
    await loginForm.locator('#email').fill(mfaAccount.email);
    await page.waitForFunction(() => {
      const email = document.querySelector('#email');
      return email instanceof HTMLInputElement && email.value.length > 0;
    }, undefined, { timeout: 5_000 });
    check(await loginForm.locator('#email').inputValue() === mfaAccount.email, 'browser-mfa-plus-address-entered');
    stage = 'actual-browser-mfa-password';
    await loginForm.locator('#password').fill(mfaAccount.password);
    const formReady = await loginForm.evaluate((form) => form instanceof HTMLFormElement && form.checkValidity());
    const addressRetained = await loginForm.locator('#email').inputValue() === mfaAccount.email;
    check(formReady && addressRetained, 'browser-mfa-form-valid-with-plus-address');
    const loginButton = loginForm.getByRole('button', { name: 'Masuk' });
    stage = 'actual-browser-mfa-turnstile';
    await loginButton.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === 'Masuk');
      return button instanceof HTMLButtonElement && !button.disabled;
    }, undefined, { timeout: 15_000 }).catch(() => undefined);
    check(await loginButton.isEnabled(), 'browser-mfa-turnstile-test-token-ready');
    stage = 'actual-browser-mfa-password-submit';
    await loginButton.click();
    await page.waitForTimeout(750);
    if (!loginRequestObserved && !await page.getByRole('heading', { name: 'Verifikasi Dua Faktor' }).count()) {
      await loginForm.locator('#password').press('Enter');
    }
    stage = 'actual-browser-mfa-challenge';
    const challenge = page.getByRole('heading', { name: 'Verifikasi Dua Faktor' });
    const challengeShown = await challenge.waitFor({ state: 'visible', timeout: 20_000 }).then(() => true).catch(() => false);
    const pageState = new URL(page.url()).pathname.replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 40);
    const loginFormStillPresent = await loginForm.count() > 0;
    const emailValidity = loginFormStillPresent ? await loginForm.locator('#email').evaluate((node) => {
      if (!(node instanceof HTMLInputElement)) return 'missing';
      return ['valueMissing', 'typeMismatch', 'patternMismatch', 'customError']
        .filter((key) => node.validity[key as keyof ValidityState] === true).join(',') || 'valid';
    }) : 'login-form-replaced';
    const passwordPresent = loginFormStillPresent && Boolean(await loginForm.locator('#password').inputValue());
    const submitState = await page.evaluate(() => ({
      observed: Boolean((window as Window & { __haSubmitSeen?: boolean }).__haSubmitSeen),
      prevented: Boolean((window as Window & { __haSubmitPrevented?: boolean }).__haSubmitPrevented),
    }));
    submitObserved = submitState.observed;
    submitPrevented = submitState.prevented;
    const buttonBusy = await loginButton.count() ? await loginButton.getAttribute('aria-busy') : 'replaced';
    const turnstileStatusLocator = page.locator('#login-turnstile-status');
    const turnstileStatus = (await turnstileStatusLocator.count() ? await turnstileStatusLocator.innerText() : '').slice(0, 100);
    const genericErrorVisible = await page.getByRole('alert').count() > 0;
    check(challengeShown, `browser-mfa-password-opens-step-up-${challengeShown ? 'challenge' :
      `state-${pageState}-req-${loginRequestObserved ? 'yes' : 'no'}-redirect-${observedLogin?.twoFactorRedirect ? 'yes' : 'no'}-status-${observedLogin?.status ?? 0}-error-${observedLogin?.errorCode || 'none'}-email-${emailValidity}-password-${passwordPresent ? 'yes' : 'no'}-submit-${submitObserved ? 'yes' : 'no'}-prevented-${submitPrevented ? 'yes' : 'no'}-busy-${buttonBusy || 'none'}-alert-${genericErrorVisible ? 'yes' : 'no'}-turnstile-${turnstileStatus.replace(/[^a-zA-Z0-9 _-]/g, '').replace(/\s+/g, '_')}-failed-${failedAuthRequests.join(',') || 'none'}-js-${loginPageErrors.slice(0, 2).join(',') || 'none'}`}`);
    if (challengeShown) {
      const verifyButton = page.getByRole('button', { name: 'Verifikasi' });
      stage = 'actual-browser-mfa-invalid-code';
      const currentTotp = syntheticTotp(mfaAccount.secret);
      const invalidCode = currentTotp === '000000' ? '000001' : '000000';
      await page.locator('#twoFactorCode').fill(invalidCode);
      await expect(verifyButton).toBeEnabled();
      await verifyButton.click();
      const errorShown = await page.getByRole('alert').waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
      const codeCleared = await page.locator('[data-otp-index]').evaluateAll((nodes) => nodes.every((node) => (node as HTMLInputElement).value === ''));
      check(errorShown, 'browser-mfa-invalid-otp-feedback');
      check(codeCleared, 'browser-mfa-invalid-otp-cleared-after-submit');
      await expect(verifyButton).toBeEnabled({ timeout: 10_000 });
      stage = 'actual-browser-mfa-valid-code';
      while (Date.now() % 30_000 > 10_000) await delay(250);
      const validCode = syntheticTotp(mfaAccount.secret);
      await page.locator('#twoFactorCode').fill(validCode);
      const validCodeEntered = await page.locator('[data-otp-index]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value).join('')) === validCode;
      await expect(verifyButton).toBeEnabled({ timeout: 10_000 });
      const validTotpResponse = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/verify-totp'), { timeout: 20_000 }).catch(() => null);
      await verifyButton.click();
      const totpResponse = await validTotpResponse;
      const authenticated = await page.waitForURL((url) => url.pathname.startsWith('/dashboard'), { timeout: 20_000 })
        .then(() => true).catch(() => false);
      await page.waitForTimeout(300);
      const validLoginSessionResponse = await page.request.get(`${baseURL}/api/auth/get-session`);
      const validLoginSession = await validLoginSessionResponse.json().catch(() => null) as { user?: { email?: string } } | null;
      const sessionAuthenticated = validLoginSessionResponse.status() === 200 && validLoginSession?.user?.email === mfaAccount.email;
      check(validCodeEntered, 'browser-mfa-valid-otp-entered-in-shared-otp');
      check(sessionAuthenticated, `browser-mfa-valid-otp-issues-bound-session-${totpResponse?.status() ?? observedTotp?.status ?? 0}-${observedTotp?.errorCode || (totpResponse ? 'response-without-error' : 'no-response')}`);
      if (sessionAuthenticated) {
        stage = 'actual-browser-mfa-session';
        check(Boolean(validLoginSession?.user?.email), 'browser-mfa-session-issued-by-better-auth');
        if (!authenticated) await page.goto(`${baseURL}/dashboard`, { waitUntil: 'domcontentloaded' });
      }
    }
    await context.close();
    } catch (error) {
      failures.push(`browser-mfa-execution-${stage}-${error instanceof Error ? error.name : 'Error'}`);
    }
  } else if (!clinicalOnly && process.env.HAFTA_UI_MFA_ENROLL_ONLY !== '1') {
    failures.push('browser-mfa-synthetic-fixture-available');
  }

  if (!clinicalOnly && mfaEnrollmentAccount && turnstileToken) {
    let recoverySignInStatus = 0;
    let recoverySignInError = 'none';
    let recoveryCodeStatus = 0;
    try {
      stage = 'actual-browser-mfa-enrollment-context';
      const context = await contextFor({ role: 'ADMIN', cookies: mfaEnrollmentAccount.cookies }, 375);
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
      await context.route('**/turnstile/v0/api.js*', (route) => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: `window.turnstile={render:function(_container,options){setTimeout(function(){options.callback(${JSON.stringify(turnstileToken)})},0);return 'e2e-disposable-widget'},remove:function(){},reset:function(){}};`,
      }));
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      page.setDefaultNavigationTimeout(60_000);
      stage = 'actual-browser-mfa-enrollment-profile-navigation';
      const profileResponse = await page.goto(`${baseURL}/dashboard/profile?tab=keamanan`, { waitUntil: 'domcontentloaded' });
      await page.locator('main').waitFor({ state: 'visible', timeout: 30_000 }).catch(() => undefined);
      await checkAccessibility(page, 'mfa-profile-accessibility');
      const profilePath = new URL(page.url()).pathname;
      const enrollmentButton = page.getByRole('button', { name: 'Aktifkan 2FA' });
      const enrollmentButtonVisible = await enrollmentButton.isVisible().catch(() => false);
      if (!enrollmentButtonVisible) {
        const pageText = await page.locator('main').innerText().catch(() => '');
        const sessionResponse = await page.request.get(`${baseURL}/api/auth/get-session`).catch(() => null);
        const sessionPayload = await sessionResponse?.json().catch(() => null) as { user?: { id?: string; email?: string } } | null;
        const sanitizedPageText = pageText.replaceAll(mfaEnrollmentAccount.email, '[EMAIL]').replaceAll(mfaEnrollmentAccount.password, '[REDACTED]')
          .replace(/\s+/g, ' ').slice(0, 120).replace(/[^\p{L}\p{N} .,;:_()/-]/gu, '');
        const profileState = profilePath === '/login' ? 'login-redirect'
          : profileResponse?.status() === 403 ? 'forbidden'
            : profilePath === '/dashboard/profile'
              ? `profile-status-${profileResponse?.status() ?? 0}-mfa-card-${pageText.includes('Autentikasi Dua Faktor') ? 'yes' : 'no'}-role-heading-${pageText.includes('Identitas Terapis') ? 'therapist' : pageText.includes('Identitas Admin') ? 'admin' : 'other'}-enable-${pageText.includes('Aktifkan 2FA') ? 'yes' : 'no'}-disable-${pageText.includes('Nonaktifkan') ? 'yes' : 'no'}-session-email-${sessionPayload?.user?.email === mfaEnrollmentAccount.email ? 'matched' : 'unmatched'}-id-${sessionPayload?.user?.id === mfaEnrollmentAccount.id ? 'matched' : 'unmatched'}-content-${sanitizedPageText.replace(/\s/g, '_')}`
              : 'unexpected-route';
        failures.push(`browser-mfa-enrollment-profile-unavailable-${profileState}`);
        await context.close();
        throw new Error('profile-enrollment-control-unavailable');
      }
      stage = 'actual-browser-mfa-enrollment-open-dialog';
      const tourPopover = page.locator('.driver-popover');
      if (await tourPopover.isVisible().catch(() => false)) {
        const skipTourButton = tourPopover.getByRole('button', { name: 'Lewati' });
        if (await skipTourButton.isVisible().catch(() => false)) await skipTourButton.click();
        else await page.keyboard.press('Escape');
        await tourPopover.waitFor({ state: 'hidden', timeout: 5_000 });
      }
      const enrollmentHandlerHydrated = await page.waitForFunction(() => {
        const button = [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === 'Aktifkan 2FA');
        if (!(button instanceof HTMLButtonElement)) return false;
        const propsKey = Object.keys(button).find((key) => key.startsWith('__reactProps$'));
        const props = propsKey ? (button as HTMLButtonElement & Record<string, unknown>)[propsKey] : null;
        return Boolean(props && typeof props === 'object' && typeof (props as { onClick?: unknown }).onClick === 'function');
      }, undefined, { timeout: 20_000 }).then(() => true).catch(() => false);
      check(enrollmentHandlerHydrated, 'browser-mfa-enrollment-control-hydrated');
      if (!enrollmentHandlerHydrated) throw new Error('enrollment-control-not-hydrated');
      await enrollmentButton.click({ timeout: 15_000 });
      await page.locator('#mfa-password').waitFor({ state: 'visible', timeout: 10_000 });
      await checkAccessibility(page, 'mfa-enrollment-dialog-accessibility');
      await page.locator('#mfa-password').fill('invalid synthetic password');
      const rejectedPasswordResponse = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/enable'), { timeout: 20_000 }).catch(() => null);
      await page.getByRole('button', { name: 'Lanjutkan' }).click();
      const rejectedPassword = await rejectedPasswordResponse;
      const wrongPasswordStayedAtStep = await page.getByLabel('Kata Sandi').count() > 0 &&
        await page.getByRole('button', { name: 'Lanjutkan' }).count() > 0;
      check(Boolean(rejectedPassword && !rejectedPassword.ok() && wrongPasswordStayedAtStep), 'browser-mfa-enrollment-requires-valid-password');

      stage = 'actual-browser-mfa-enrollment-password';
      await page.locator('#mfa-password').fill(mfaEnrollmentAccount.password);
      const enableResponsePromise = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/enable'), { timeout: 30_000 });
      await page.getByRole('button', { name: 'Lanjutkan' }).click();
      const enableResponse = await enableResponsePromise;
      const enablePayload = await enableResponse.json().catch(() => null) as { totpURI?: string; backupCodes?: string[] } | null;
      const totpURI = enablePayload?.totpURI ?? '';
      const backupCodes = Array.isArray(enablePayload?.backupCodes) ? enablePayload.backupCodes.filter((code): code is string => typeof code === 'string') : [];
      let totpSecret = '';
      let authenticatorIdentityValid = false;
      try {
        const uri = new URL(totpURI);
        totpSecret = uri.searchParams.get('secret') ?? '';
        const issuer = uri.searchParams.get('issuer') ?? '';
        const label = decodeURIComponent(uri.pathname.slice(1));
        authenticatorIdentityValid = issuer === 'Hafta Fisioterapi' &&
          label === `Hafta Fisioterapi:${mfaEnrollmentAccount.email}`;
      } catch { /* sanitized assertion below */ }
      const qrVisible = await page.locator('svg').count() > 0;
      const manualKeyVisible = Boolean(totpSecret) && await page.getByText(totpSecret, { exact: true }).count() > 0;
      check(enableResponse.ok() && qrVisible && manualKeyVisible, 'browser-mfa-enrollment-qr-and-manual-key-render');
      check(authenticatorIdentityValid && mfaEnrollmentAccount.email.includes('+'), 'browser-mfa-authenticator-hafta-plus-address-identity');

      stage = 'actual-browser-mfa-manual-key-copy';
      await page.getByRole('button', { name: 'Salin kunci manual' }).click();
      const manualKeyCopied = await page.evaluate(async () => (await navigator.clipboard.readText()).length > 0);
      check(manualKeyCopied, 'browser-mfa-manual-key-copy');
      stage = 'actual-browser-mfa-enrollment-otp';
      while (Date.now() % 30_000 > 10_000) await delay(250);
      const enrollmentCode = syntheticTotp(totpSecret);
      await page.locator('#mfa-code').fill(enrollmentCode);
      const verificationResponsePromise = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/verify-totp'), { timeout: 30_000 });
      await page.getByRole('button', { name: 'Verifikasi & Aktifkan' }).click();
      const verificationResponse = await verificationResponsePromise;
      await page.getByText('Simpan kode cadangan berikut di tempat aman.').waitFor({ state: 'visible' });
      const displayedCodes = await page.locator('.font-mono span').allTextContents();
      const recoveredCode = displayedCodes.find((code) => backupCodes.includes(code));
      check(verificationResponse.ok() && displayedCodes.length > 0 && backupCodes.length > 0 && Boolean(recoveredCode),
        'browser-mfa-enrollment-otp-and-recovery-code-presentation');
      stage = 'actual-browser-mfa-recovery-codes-copy';
      await page.getByRole('button', { name: 'Salin kode' }).click();
      const recoveryCodesCopied = await page.evaluate(async () => (await navigator.clipboard.readText()).trim().length > 0);
      check(recoveryCodesCopied, 'browser-mfa-recovery-code-copy');
      await page.getByRole('button', { name: 'Selesai' }).click();
      await page.getByText('Aktif', { exact: true }).waitFor({ state: 'visible' });
      check(true, 'browser-mfa-profile-enrollment-state-updated');

      stage = 'actual-browser-mfa-recovery-code-signout';
      const signOut = await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL! } });
      check(signOut.ok(), 'browser-mfa-better-auth-signout-before-recovery-login');
      page.on('response', (response) => {
        const pathname = new URL(response.url()).pathname;
        if (!pathname.endsWith('/sign-in/email') && !pathname.endsWith('/two-factor/verify-backup-code')) return;
        if (pathname.endsWith('/sign-in/email')) recoverySignInStatus = response.status();
        else recoveryCodeStatus = response.status();
        void response.json().then((payload: unknown) => {
          const body = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
          const error = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
          const code = typeof error.code === 'string' ? error.code : '';
          if (pathname.endsWith('/sign-in/email')) recoverySignInError = /^[A-Z0-9_]{1,40}$/.test(code) ? code : (response.ok() ? 'none' : 'unspecified');
        }).catch(() => undefined);
      });
      stage = 'actual-browser-mfa-recovery-login-page';
      await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
      const loginForm = page.locator('form').filter({ has: page.locator('#email') }).filter({ has: page.locator('#password') }).first();
      const recoveryLoginHydrated = await page.waitForFunction(() => {
        const form = document.querySelector('form');
        if (!(form instanceof HTMLFormElement)) return false;
        const propsKey = Object.keys(form).find((key) => key.startsWith('__reactProps$'));
        const props = propsKey ? (form as HTMLFormElement & Record<string, unknown>)[propsKey] : null;
        return Boolean(props && typeof props === 'object' && typeof (props as { onSubmit?: unknown }).onSubmit === 'function');
      }, undefined, { timeout: 20_000 }).then(() => true).catch(() => false);
      check(recoveryLoginHydrated, 'browser-mfa-recovery-login-handler-hydrated');
      if (!recoveryLoginHydrated) throw new Error('recovery-login-handler-not-hydrated');
      await loginForm.locator('#email').fill(mfaEnrollmentAccount.email);
      await loginForm.locator('#password').fill(mfaEnrollmentAccount.password);
      const recoveryInputsReady = await loginForm.evaluate((form) => {
        const email = form.querySelector('#email');
        const password = form.querySelector('#password');
        return email instanceof HTMLInputElement && email.value.length > 0 && email.validity.valid &&
          password instanceof HTMLInputElement && password.value.length > 0;
      });
      check(recoveryInputsReady, 'browser-mfa-recovery-login-inputs-ready-after-hydration');
      if (!recoveryInputsReady) throw new Error('recovery-login-inputs-not-ready');
      await page.locator('#login-turnstile-status').getByText('Verifikasi keamanan selesai.').waitFor({ state: 'visible', timeout: 15_000 });
      const loginButton = loginForm.getByRole('button', { name: 'Masuk' });
      stage = 'actual-browser-mfa-recovery-login-ready';
      await page.waitForFunction(() => {
        const button = [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === 'Masuk');
        return button instanceof HTMLButtonElement && !button.disabled;
      }, undefined, { timeout: 15_000 });
      stage = 'actual-browser-mfa-recovery-login-submit';
      await loginForm.evaluate((form) => {
        form.addEventListener('submit', () => {
          (window as Window & { __haRecoverySubmitSeen?: boolean }).__haRecoverySubmitSeen = true;
        }, { once: true, capture: true });
      });
      await loginButton.click();
      stage = 'actual-browser-mfa-recovery-login-challenge';
      const recoveryChallengeShown = await page.getByRole('heading', { name: 'Verifikasi Dua Faktor' })
        .waitFor({ state: 'visible', timeout: 20_000 }).then(() => true).catch(() => false);
      if (!recoveryChallengeShown) {
        const state = await page.evaluate(() => ({
          submitted: Boolean((window as Window & { __haRecoverySubmitSeen?: boolean }).__haRecoverySubmitSeen),
          status: document.querySelector('#login-turnstile-status')?.textContent ?? '',
          formValid: document.querySelector('form') instanceof HTMLFormElement && (document.querySelector('form') as HTMLFormElement).checkValidity(),
          email: (() => {
            const input = document.querySelector('#email');
            return input instanceof HTMLInputElement ? { present: Boolean(input.value), missing: input.validity.valueMissing,
              mismatch: input.validity.typeMismatch, invalid: !input.validity.valid } : { present: false, missing: true, mismatch: false, invalid: true };
          })(),
          password: (() => {
            const input = document.querySelector('#password');
            return input instanceof HTMLInputElement ? { present: Boolean(input.value), missing: input.validity.valueMissing,
              disabled: input.disabled } : { present: false, missing: true, disabled: true };
          })(),
          alert: document.querySelector('[role="alert"]')?.textContent ?? '',
        }));
        const classify = (value: string) => /selesai/i.test(value) ? 'verified' : /berlangsung/i.test(value) ? 'pending' : /tidak dapat|gagal/i.test(value) ? 'failed' : 'none';
        const alertClass = /verifikasi keamanan sedang berlangsung/i.test(state.alert) ? 'turnstile-pending'
          : /verifikasi keamanan belum dapat/i.test(state.alert) ? 'turnstile-unavailable'
            : /alamat email wajib/i.test(state.alert) ? 'email-required'
              : /format alamat email/i.test(state.alert) ? 'email-format'
                : /kata sandi wajib/i.test(state.alert) ? 'password-required'
                  : /email atau kata sandi/i.test(state.alert) ? 'credentials-rejected'
            : state.alert ? 'other' : 'none';
        throw new Error(`recovery-login-no-challenge-submit-${state.submitted ? 'yes' : 'no'}-formvalid-${state.formValid ? 'yes' : 'no'}-email-${state.email.present ? 'yes' : 'no'}-${state.email.missing ? 'missing' : state.email.mismatch ? 'mismatch' : state.email.invalid ? 'invalid' : 'valid'}-password-${state.password.present ? 'yes' : 'no'}-${state.password.missing ? 'missing' : 'valid'}-disabled-${state.password.disabled ? 'yes' : 'no'}-turnstile-${classify(state.status)}-alert-${alertClass}`);
      }
      stage = 'actual-browser-mfa-recovery-code-form';
      await page.getByRole('button', { name: 'Gunakan kode cadangan' }).click();
      await page.locator('#twoFactorCode').fill('INVALID-SYNTHETIC-RECOVERY-CODE');
      const invalidRecoveryResponsePromise = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/verify-backup-code'), { timeout: 30_000 });
      await page.getByRole('button', { name: 'Verifikasi' }).click();
      const invalidRecoveryResponse = await invalidRecoveryResponsePromise;
      const invalidRecoveryRejected = !invalidRecoveryResponse.ok() &&
        await page.getByRole('heading', { name: 'Verifikasi Dua Faktor' }).isVisible() &&
        await page.locator('#twoFactorCode').inputValue() === '';
      check(invalidRecoveryRejected, 'browser-mfa-invalid-recovery-code-rejected-and-cleared');
      await page.locator('#twoFactorCode').fill(recoveredCode ?? '');
      stage = 'actual-browser-mfa-recovery-code-submit';
      const recoveryLoginResponsePromise = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/verify-backup-code'), { timeout: 30_000 });
      await page.getByRole('button', { name: 'Verifikasi' }).click();
      const recoveryLoginResponse = await recoveryLoginResponsePromise;
      const recoveredSession = await page.waitForURL((url) => url.pathname.startsWith('/dashboard'), { timeout: 20_000 }).then(() => true).catch(() => false);
      const recoverySessionResponse = await page.request.get(`${baseURL}/api/auth/get-session`);
      const recoverySession = await recoverySessionResponse.json().catch(() => null) as { user?: { email?: string } } | null;
      check(recoveryLoginResponse.ok() && recoveredSession && recoverySession?.user?.email === mfaEnrollmentAccount.email,
        'browser-mfa-recovery-code-issues-better-auth-session');

      stage = 'actual-browser-mfa-recovery-code-reuse';
      await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL! } });
      await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
      const reuseForm = page.locator('form').filter({ has: page.locator('#email') }).filter({ has: page.locator('#password') }).first();
      await page.waitForFunction(() => {
        const form = document.querySelector('form');
        if (!(form instanceof HTMLFormElement)) return false;
        const propsKey = Object.keys(form).find((key) => key.startsWith('__reactProps$'));
        const props = propsKey ? (form as HTMLFormElement & Record<string, unknown>)[propsKey] : null;
        return Boolean(props && typeof props === 'object' && typeof (props as { onSubmit?: unknown }).onSubmit === 'function');
      }, undefined, { timeout: 20_000 });
      await reuseForm.locator('#email').fill(mfaEnrollmentAccount.email);
      await reuseForm.locator('#password').fill(mfaEnrollmentAccount.password);
      await page.locator('#login-turnstile-status').getByText('Verifikasi keamanan selesai.').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForFunction(() => {
        const button = [...document.querySelectorAll('button')].find((element) => element.textContent?.trim() === 'Masuk');
        return button instanceof HTMLButtonElement && !button.disabled;
      }, undefined, { timeout: 15_000 });
      await reuseForm.getByRole('button', { name: 'Masuk' }).click();
      await page.getByRole('heading', { name: 'Verifikasi Dua Faktor' }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Gunakan kode cadangan' }).click();
      await page.locator('#twoFactorCode').fill(recoveredCode ?? '');
      const reusedCodeResponsePromise = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/two-factor/verify-backup-code'), { timeout: 30_000 });
      await page.getByRole('button', { name: 'Verifikasi' }).click();
      const reusedCodeResponse = await reusedCodeResponsePromise;
      const reuseRejected = !reusedCodeResponse.ok() && !new URL(page.url()).pathname.startsWith('/dashboard');
      check(reuseRejected, 'browser-mfa-recovery-code-reuse-rejected');

      stage = 'actual-browser-mfa-recovery-code-concurrent-consumption';
      const concurrentCode = backupCodes.find((item) => item !== recoveredCode);
      if (!concurrentCode) throw new Error('recovery-code-fixture-missing');
      const requestA = await request.newContext();
      const requestB = await request.newContext();
      try {
        const credentials = { email: mfaEnrollmentAccount.email, password: mfaEnrollmentAccount.password, callbackURL: '/dashboard' };
        const headers = { origin: baseURL!, 'x-turnstile-token': turnstileToken! };
        const [challengeA, challengeB] = await Promise.all([
          requestA.post(`${baseURL}/api/auth/sign-in/email`, { data: credentials, headers }),
          requestB.post(`${baseURL}/api/auth/sign-in/email`, { data: credentials, headers }),
        ]);
        const [consumeA, consumeB] = await Promise.all([
          requestA.post(`${baseURL}/api/auth/two-factor/verify-backup-code`, { data: { code: concurrentCode }, headers: { origin: baseURL! } }),
          requestB.post(`${baseURL}/api/auth/two-factor/verify-backup-code`, { data: { code: concurrentCode }, headers: { origin: baseURL! } }),
        ]);
        const sessionAResponse = await requestA.get(`${baseURL}/api/auth/get-session`);
        const sessionBResponse = await requestB.get(`${baseURL}/api/auth/get-session`);
        const sessionA = await sessionAResponse.json().catch(() => null) as { user?: { email?: string } } | null;
        const sessionB = await sessionBResponse.json().catch(() => null) as { user?: { email?: string } } | null;
        const authorizedSuccessCount = [
          consumeA.ok() && sessionA?.user?.email === mfaEnrollmentAccount.email,
          consumeB.ok() && sessionB?.user?.email === mfaEnrollmentAccount.email,
        ].filter(Boolean).length;
        check(challengeA.ok() && challengeB.ok() && authorizedSuccessCount === 1 &&
          [consumeA.ok(), consumeB.ok()].filter(Boolean).length === 1,
        'better-auth-concurrent-recovery-code-consumption-issues-one-session');
      } finally {
        await requestA.dispose();
        await requestB.dispose();
      }
      await context.close();
    } catch (error) {
      const diagnostic = stage.includes('recovery-login') || stage.includes('recovery-code')
        ? `-signin-${recoverySignInStatus}-${recoverySignInError}-verify-${recoveryCodeStatus}`
        : '';
      const errorDetail = error instanceof Error &&
        /^recovery-login-no-challenge-[a-z0-9-]+$/.test(error.message)
        ? error.message
        : error instanceof Error ? error.name : 'Error';
      failures.push(`browser-mfa-enrollment-execution-${stage}-${errorDetail}${diagnostic}`);
    }
  } else if (!clinicalOnly && process.env.HAFTA_UI_MFA_ONLY === '1') {
    failures.push('browser-mfa-enrollment-synthetic-fixture-available');
  }

  if (process.env.HAFTA_UI_MFA_ONLY !== '1') {
  const roleEntries = Object.entries({ SUPER_ADMIN: 'SUPER_ADMIN', ADMIN: 'ADMIN', THERAPIST: 'THERAPIST', STAFF: 'STAFF', USER: 'USER' })
    .filter(([name]) => !clinicalOnly || name === 'THERAPIST');
  for (const [name, expectedRole] of roleEntries) {
    const account = accounts[name];
    if (!account || account.role !== expectedRole) {
      failures.push(`role-fixture-${expectedRole}`);
      continue;
    }
    const context = await contextFor(account);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.setDefaultNavigationTimeout(60_000);
    stage = `${expectedRole}-dashboard`;
    const serverErrors: number[] = [];
    page.on('response', (response) => { if (response.status() >= 500) serverErrors.push(response.status()); });
    // The first Super Admin route can compile a cold Next.js dashboard in the
    // disposable runtime; keep a bounded longer timeout for that cold route.
    await page.goto(`${baseURL}/dashboard`, { waitUntil: 'domcontentloaded',
      timeout: expectedRole === 'SUPER_ADMIN' ? 120_000 : 60_000 });
    await page.locator('main').waitFor({ state: 'visible', timeout: expectedRole === 'SUPER_ADMIN' ? 45_000 : 20_000 });
    check(!new URL(page.url()).pathname.includes('/login'), `${expectedRole}-authenticated-session`);
    check(await page.locator('main').count() > 0, `${expectedRole}-dashboard-render`);
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 500 ? 812 : 900 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(overflow <= 1, `${expectedRole}-horizontal-overflow-${width}`);
    }
    for (const route of routes[expectedRole] ?? []) {
      stage = `${expectedRole}-${route}`;
      const response = await page.goto(`${baseURL}${route}`, { waitUntil: 'domcontentloaded' });
      await page.locator('main').waitFor({ state: 'visible', timeout: 20_000 });
      check(!new URL(page.url()).pathname.includes('/login'), `${expectedRole}-${route}-session`);
      check((response?.status() ?? 599) < 500, `${expectedRole}-${route}-http`);
    }
    check(serverErrors.length === 0, `${expectedRole}-no-server-errors`);
    await page.goto(`${baseURL}/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.screenshot({ path: join(evidenceDir, `${expectedRole.toLowerCase()}-desktop.png`), fullPage: true });
    await context.close();
  }

  if (process.env.HAFTA_UI_MFA_ONLY !== '1' && clinicalPatientId && clinicalOtherPatientId &&
      accounts.THERAPIST && accounts.UNASSIGNED_THERAPIST && accounts.USER) {
    stage = 'actual-authenticated-clinical-server-action';
    const context = await contextFor(accounts.THERAPIST, 1440);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`${baseURL}/dashboard/progress`, { waitUntil: 'domcontentloaded' });
    const createButton = page.getByRole('button', { name: 'Tambah Rekam Medis' });
    await createButton.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const trigger = [...document.querySelectorAll('main button')].find((button) => button.textContent?.includes('Tambah Rekam Medis'));
      if (!(trigger instanceof HTMLButtonElement)) return false;
      const key = Object.keys(trigger).find((property) => property.startsWith('__reactProps$'));
      const props = key ? (trigger as HTMLButtonElement & Record<string, unknown>)[key] : null;
      return Boolean(props && typeof props === 'object' && typeof (props as { onClick?: unknown }).onClick === 'function');
    }, undefined, { timeout: 20_000 });
    await createButton.click();
    const dialog = page.locator('[role="dialog"]').filter({ hasText: 'Tambah Rekam Medis' }).last();
    const summaryInput = page.locator('#summary');
    const drawerOpened = await summaryInput.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false);
    if (!drawerOpened) {
      const diagnostic = await page.evaluate(() => {
        const button = [...document.querySelectorAll('main button')].find((node) => node.textContent?.includes('Tambah Rekam Medis'));
        const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].map((node) => ({
          title: node.querySelector('h2')?.textContent?.trim().slice(0, 40) ?? 'untitled',
          visibility: getComputedStyle(node).visibility,
          display: getComputedStyle(node).display,
          hasSOAP: Boolean(node.querySelector('#medical-record-panel-soap')),
        }));
        const propsKey = button ? Object.keys(button).find((key) => key.startsWith('__reactProps$')) : undefined;
        const props = button && propsKey ? (button as HTMLButtonElement & Record<string, unknown>)[propsKey] : null;
        return { path: location.pathname, mainVisible: Boolean(document.querySelector('main')), buttonVisible: Boolean(button && (button as HTMLElement).offsetParent), buttonDisabled: button instanceof HTMLButtonElement ? button.disabled : null, buttonHandler: Boolean(props && typeof props === 'object' && typeof (props as { onClick?: unknown }).onClick === 'function'), dialogs };
      });
      throw new Error(`clinical-drawer-not-open-${diagnostic.path.replace(/[^a-zA-Z0-9/_-]/g, '')}-main-${diagnostic.mainVisible}-button-${diagnostic.buttonVisible}-disabled-${diagnostic.buttonDisabled}-handler-${diagnostic.buttonHandler}-dialogs-${diagnostic.dialogs.map((item) => `${item.title}:${item.visibility}:${item.display}:soap${item.hasSOAP}`).join(',')}`);
    }
    await checkAccessibility(page, 'clinical-record-form-accessibility');
    const actualPatientId = await dialog.locator('input[name="patientId"]').inputValue();
    const summary = clinicalActionMarker ?? `Synthetic authenticated server action ${Date.now()}`;
    await summaryInput.fill(summary);
    await dialog.locator('#physicalExamination').fill('Synthetic browser assessment; no real patient data.');
    let captured: { url: string; headers: Record<string, string>; body: Buffer } | null = null;
    page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.headers()['next-action']) return;
      const body = request.postDataBuffer();
      if (!body?.includes(Buffer.from(summary))) return;
      captured = { url: request.url(), headers: request.headers(), body };
    });
    await dialog.getByRole('button', { name: 'Simpan' }).click();
    await expect(summaryInput).toBeHidden({ timeout: 20_000 });
    check(actualPatientId === clinicalPatientId, 'clinical-action-form-bound-to-assigned-patient');
    check(captured !== null, 'clinical-action-submitted-through-next-server-action');

    if (captured) {
      const action = captured as { url: string; headers: Record<string, string>; body: Buffer };
      const headers = { ...action.headers };
      for (const key of ['host', 'content-length', 'connection', 'accept-encoding']) delete headers[key];
      const replay = async (cookie: string, body = action.body) => context.request.post(action.url, {
        headers: { ...headers, cookie }, data: body, timeout: 20_000,
      });
      const unassigned = await replay(accounts.UNASSIGNED_THERAPIST.cookies);
      check(unassigned.status() < 500, 'unassigned-therapist-action-replay-safe-response');
      const patient = await replay(accounts.USER.cookies);
      check(patient.status() < 500, 'patient-role-action-replay-safe-response');
      const changedBody = Buffer.from(action.body.toString('utf8').split(clinicalPatientId).join(clinicalOtherPatientId));
      const crossPatientPayloadChanged = !changedBody.equals(action.body);
      check(crossPatientPayloadChanged, 'clinical-action-payload-cross-patient-substitution-available');
      if (crossPatientPayloadChanged) {
        const crossPatient = await replay(accounts.THERAPIST.cookies, changedBody);
        check(crossPatient.status() < 500, 'cross-patient-action-replay-safe-response');
      }
      const successFeedback = page.getByText('Draft evaluasi berhasil dibuat.', { exact: true });
      check(await successFeedback.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false), 'clinical-action-success-feedback-confirmed');
    }
    await context.close();
  } else {
    failures.push('actual-authenticated-clinical-action-fixtures-available');
  }

  if (!clinicalOnly) {
  stage = 'public-error-and-maintenance-pages';
  const publicContext = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });
  const publicPage = await publicContext.newPage();
  for (const [path, heading] of [
    ['/unauthorized', 'Sesi Anda telah berakhir'],
    ['/forbidden', 'Anda tidak memiliki akses'],
    ['/halaman-tidak-ada-phase6', 'Halaman tidak ditemukan'],
    ['/maintenance', 'Kami sedang melakukan pemeliharaan'],
  ]) {
    stage = `public-page-${path}`;
    const response = await publicPage.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' });
    await publicPage.getByRole('heading', { level: 1 }).waitFor({ state: 'visible', timeout: 30_000 });
    check(Boolean(response) && response!.status() < 500, `public-error-${path}-http`);
    const body = await publicPage.locator('body').innerText();
    check(body.includes(heading), `public-error-${path}-content`);
    check(!/stack trace|password=|secret=|DATABASE_URL/i.test(body), `public-error-${path}-sanitized`);
  }
  check(await publicPage.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), 'public-maintenance-mobile-no-overflow');
  await publicContext.close();

  const superAdmin = accounts.SUPER_ADMIN;
  if (superAdmin) {
    stage = 'super-admin-backup-history';
    const context = await contextFor(superAdmin);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseURL}/dashboard/backup-recovery?tab=history`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 20_000 });
    await page.getByRole('status').filter({ hasText: /Menampilkan .* backup/ }).waitFor({ state: 'visible', timeout: 30_000 });
    const reference = backupReference ? page.getByRole('button', { name: backupReference, exact: true }) : page.locator('main button').filter({ hasText: /^BKP-/ }).first();
    if (await reference.count()) {
      stage = 'backup-detail-dialog';
      const referenceText = backupReference ?? (await reference.innerText()).trim();
      const triggerHydrated = await page.waitForFunction((expectedReference) => {
        const trigger = [...document.querySelectorAll('main button')]
          .find((button) => button.textContent?.trim() === expectedReference);
        if (!(trigger instanceof HTMLButtonElement)) return false;
        const key = Object.keys(trigger).find((property) => property.startsWith('__reactProps$'));
        const props = key ? (trigger as HTMLButtonElement & Record<string, unknown>)[key] : null;
        return Boolean(props && typeof props === 'object' && typeof (props as { onClick?: unknown }).onClick === 'function');
      }, referenceText, { timeout: 20_000 }).then(() => true).catch(() => false);
      check(triggerHydrated, 'backup-detail-trigger-hydrated');
      if (triggerHydrated) await reference.click();
      const dialog = page.getByRole('dialog');
      const dialogOpened = await dialog.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
      check(dialogOpened, 'backup-detail-dialog-opens');
      if (dialogOpened) {
        check(await dialog.getByText(/Detail Backup/).count() === 1, 'backup-detail-dialog-title');
        await dialog.getByRole('heading', { name: 'Informasi backup' }).waitFor({ state: 'visible', timeout: 30_000 });
        check(await dialog.getByText(/Cakupan database/).count() > 0, 'backup-detail-metadata-loaded');
        check(await dialog.getByText(/verifikasi/i).count() > 0, 'backup-detail-verification-visible');
        const dialogOverflow = await dialog.evaluate((node) => node.scrollHeight <= node.clientHeight + 4);
        check(dialogOverflow, 'backup-detail-dialog-contained-scroll');
        check(await dialog.evaluate((node) => node.contains(document.activeElement)), 'backup-detail-focus-contained-on-open');
        await checkAccessibility(page, 'backup-detail-dialog-accessibility', '[role="dialog"]');
        await page.screenshot({ path: join(evidenceDir, 'super-admin-backup-detail.png'), fullPage: false });
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden', timeout: 5_000 });
        check(await reference.evaluate((node) => document.activeElement === node), 'backup-detail-focus-restored-to-trigger');
      }
    } else {
      const inventory = (await page.getByRole('status').filter({ hasText: /Menampilkan .* backup/ }).innerText()).replace(/\s+/g, ' ').slice(0, 100);
      failures.push(`backup-history-row-present-${inventory.replace(/[^a-zA-Z0-9 :]/g, '')}`);
    }
    await page.goto(`${baseURL}/dashboard/backup-recovery?tab=schedule`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 30_000 });
    await page.getByRole('heading', { name: 'Jadwal backup' }).waitFor({ state: 'visible', timeout: 30_000 });
    stage = 'backup-schedule-mutation';
    const scheduleSwitch = page.getByRole('switch', { name: 'Jadwal Synthetic Recovery E2E Schedule', exact: true });
    if (await scheduleSwitch.count()) {
      const original = await scheduleSwitch.getAttribute('aria-checked');
      check(original === 'false', 'backup-schedule-fixture-starts-disabled');
      const confirm = page.getByRole('button', { name: /^Ya, (nonaktifkan|aktifkan)$/i });
      let promptReady = false;
      try {
        await expect(scheduleSwitch).toHaveAttribute('aria-checked', 'false', { timeout: 8_000 });
        await scheduleSwitch.click({ timeout: 8_000 });
        promptReady = await page.getByRole('dialog').waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
      } catch { promptReady = false; }
      check(promptReady, 'backup-schedule-confirmation-opens');
      let changed = false;
      if (promptReady) {
        try {
          await expect(confirm).toHaveText('Ya, aktifkan');
          await confirm.click({ timeout: 8_000 });
          await expect(scheduleSwitch).toHaveAttribute('aria-checked', 'true', { timeout: 12_000 });
          changed = true;
        } catch { changed = false; }
      }
      const toggled = await scheduleSwitch.getAttribute('aria-checked');
      check(changed && toggled !== original, `backup-schedule-mutation-confirmed-${original ?? 'unknown'}-${toggled ?? 'unknown'}`);
      if (changed && toggled !== original) {
        try {
          await scheduleSwitch.click({ timeout: 8_000 });
          const restoreConfirm = page.getByRole('button', { name: /^Ya, (nonaktifkan|aktifkan)$/i });
          await expect(restoreConfirm).toHaveText('Ya, nonaktifkan');
          await restoreConfirm.click({ timeout: 8_000 });
        } catch { /* state check below distinguishes mutation from restore */ }
        const restored = await expect(scheduleSwitch).toHaveAttribute('aria-checked', original!, { timeout: 12_000 }).then(() => true).catch(() => false);
        check(restored, 'backup-schedule-restored-to-fixture-state');
      }
      if (!changed) {
        const feedback = await page.locator('[role="status"], [role="alert"]').allInnerTexts().catch(() => [] as string[]);
        const safeFeedback = feedback.join(' ').replace(/[^\p{L}\p{N} .,:;-]/gu, '').replace(/\s+/g, ' ').slice(0, 80);
        failures.push(`backup-schedule-mutation-unconfirmed-${original ?? 'unknown'}-${toggled ?? 'unknown'}-${safeFeedback || 'no-feedback'}`);
      }
      if (original !== null && await scheduleSwitch.getAttribute('aria-checked') === original) {
        stage = 'backup-schedule-mutation-failure-rollback';
        let interceptedAction = false;
        let releaseBlockedAction: (() => void) | null = null;
        let markActionIntercepted: (() => void) | null = null;
        const actionIntercepted = new Promise<void>((resolve) => { markActionIntercepted = resolve; });
        await page.route('**/dashboard/backup-recovery*', async (route, request) => {
          if (request.method() === 'POST' && request.headers()['next-action']) {
            interceptedAction = true;
            markActionIntercepted?.();
            await new Promise<void>((resolve) => { releaseBlockedAction = resolve; });
            await route.abort('failed');
            return;
          }
          await route.continue();
        });
        await scheduleSwitch.click();
        const failureConfirmation = page.getByRole('button', { name: /^Ya, (nonaktifkan|aktifkan)$/i });
        await failureConfirmation.click();
        await Promise.race([actionIntercepted, new Promise<void>((resolve) => setTimeout(resolve, 5_000))]);
        const pendingState = interceptedAction && await scheduleSwitch.isDisabled();
        check(pendingState, 'backup-schedule-pending-prevents-duplicate-submission');
        releaseBlockedAction?.();
        const failureFeedback = page.getByText('Status jadwal gagal dikonfirmasi. Memuat ulang jadwal.');
        const rejected = await failureFeedback.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false);
        const rolledBack = await expect(scheduleSwitch).toHaveAttribute('aria-checked', original!, { timeout: 10_000 }).then(() => true).catch(() => false);
        check(interceptedAction && rejected && rolledBack, 'backup-schedule-network-failure-rolls-back-with-feedback');
        releaseBlockedAction?.();
        await page.unroute('**/dashboard/backup-recovery*');
      }
    } else failures.push('backup-schedule-switch-present');
    await page.goto(`${baseURL}/dashboard/backup-recovery?tab=history`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 30_000 });
    await page.getByRole('status').filter({ hasText: /Menampilkan .* backup/ }).waitFor({ state: 'visible', timeout: 30_000 });
    stage = 'backup-calendar-interaction';
    const dateTrigger = page.locator('#backup-from');
    const dateTriggerReady = await dateTrigger.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false);
    if (dateTriggerReady) {
      await dateTrigger.click();
      const calendar = page.locator('[data-slot="popover-content"]');
      const calendarOpened = await calendar.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
      check(calendarOpened, 'backup-calendar-opens-from-input');
      if (calendarOpened) {
      await page.keyboard.press('Escape');
      await calendar.waitFor({ state: 'hidden', timeout: 5_000 });
      }
    } else failures.push('backup-calendar-trigger-present');
    await page.screenshot({ path: join(evidenceDir, 'backup-history-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: join(evidenceDir, 'backup-history-mobile.png'), fullPage: true });
    stage = 'overlay-dropdown-select-tooltip';
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseURL}/dashboard/profile`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 30_000 });
    const accountMenu = page.locator('header').getByRole('button', { name: 'Menu akun' }).first();
    const accountMenuReady = await accountMenu.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false);
    if (accountMenuReady) {
      await accountMenu.click();
      const menuContent = page.getByRole('menu');
      let menuOpened = await menuContent.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
      if (!menuOpened && await accountMenu.getAttribute('aria-expanded') !== 'true') {
        await page.waitForTimeout(500);
        await accountMenu.click();
        menuOpened = await menuContent.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
      }
      check(menuOpened, 'top-navigation-dropdown-opens');
      if (menuOpened) {
      await page.keyboard.press('Escape');
      await menuContent.waitFor({ state: 'hidden', timeout: 5_000 });
      check(true, 'top-navigation-dropdown-closes-on-escape');
      }
    } else failures.push('top-navigation-dropdown-trigger-present');
    await page.goto(`${baseURL}/dashboard/backup-recovery?tab=history`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 30_000 });
    const select = page.locator('#backup-filter-type');
    if (await select.count()) {
      await select.click();
      const databaseOption = page.getByRole('option', { name: 'Database', exact: true });
      const selectOpened = await databaseOption.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false);
      check(selectOpened, 'backup-filter-select-opens');
      if (selectOpened) {
        await page.keyboard.press('Escape');
        await databaseOption.waitFor({ state: 'hidden', timeout: 5_000 });
      }
    } else failures.push('backup-filter-select-present');
    await page.goto(`${baseURL}/dashboard/backup-recovery?tab=recovery`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 30_000 });
    stage = 'recovery-history-search-and-detail';
    const historySection = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Riwayat recovery' }) });
    const recoverySearch = historySection.getByRole('textbox', { name: 'Cari riwayat recovery' });
    check(await recoverySearch.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false), 'recovery-history-search-visible');
    if (await recoverySearch.count()) {
      await recoverySearch.fill('phase6-no-matching-recovery');
      check(await historySection.getByText('Tidak ada recovery yang sesuai dengan pencarian dan filter.').isVisible(), 'recovery-history-search-empty-state');
      await recoverySearch.fill('');
      const recoveryStatus = historySection.getByRole('combobox', { name: 'Filter status recovery' });
      await recoveryStatus.click();
      await page.getByRole('option', { name: 'Disetujui', exact: true }).click();
      const recoveryKind = historySection.getByRole('combobox', { name: 'Filter jenis recovery' });
      await recoveryKind.click();
      await page.getByRole('option', { name: 'Recovery produksi', exact: true }).click();
      check(await historySection.getByText('Disetujui', { exact: true }).count() > 0, 'recovery-history-status-and-kind-filter');
      await recoveryStatus.click();
      await page.getByRole('option', { name: 'Semua status', exact: true }).click();
      await recoveryKind.click();
      await page.getByRole('option', { name: 'Semua jenis', exact: true }).click();
      const detailButton = historySection.getByRole('button', { name: 'Detail' }).first();
      const hasRecovery = await detailButton.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
      check(hasRecovery, 'recovery-history-synthetic-record-present');
      if (hasRecovery) {
        await detailButton.click();
        const recoveryDialog = page.getByRole('dialog');
        check(await recoveryDialog.getByRole('tab', { name: 'Ringkasan' }).isVisible(), 'recovery-detail-summary-tab');
        await recoveryDialog.getByRole('tab', { name: 'Lifecycle' }).click();
        check(await recoveryDialog.getByText(/Diajukan:/).isVisible(), 'recovery-detail-lifecycle-event');
        await recoveryDialog.getByRole('tab', { name: 'Audit' }).click();
        check(await recoveryDialog.getByText(/Actor pengaju:/).isVisible(), 'recovery-detail-audit-actor');
        await page.keyboard.press('Escape');
        await recoveryDialog.waitFor({ state: 'hidden', timeout: 5_000 });
      }
      await recoverySearch.fill('synthetic-pagination-qa');
      const pagination = historySection.getByRole('navigation', { name: 'Pagination' });
      const paginationReady = await pagination.waitFor({ state: 'visible', timeout: 10_000 }).then(() => true).catch(() => false);
      check(paginationReady, 'recovery-history-over-ten-fixtures-pagination-present');
      if (paginationReady) {
        const firstPageReference = historySection.getByText('RST-PAGINATION-QA-01', { exact: true });
        check(await firstPageReference.count() === 1, 'recovery-history-newest-fixture-on-page-one');
        await pagination.getByRole('button', { name: 'Halaman berikutnya' }).click();
        check(await historySection.getByText('RST-PAGINATION-QA-11', { exact: true }).count() === 1,
          'recovery-history-pagination-page-two-record');
        await recoverySearch.fill('synthetic-pagination-qa-12');
        check(await historySection.getByText('RST-PAGINATION-QA-12', { exact: true }).count() === 1,
          'recovery-history-search-preserves-valid-selection-on-filter-reset');
      }
    }
    const tooltipTrigger = page.getByRole('button', { name: 'Penjelasan titik pemulihan' });
    const triggerReady = await tooltipTrigger.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false);
    if (triggerReady) {
      const tooltip = page.locator('[data-slot="tooltip-content"]');
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      let keyboardFocused = false;
      for (let tab = 0; tab < 80; tab += 1) {
        await page.keyboard.press('Tab');
        keyboardFocused = await tooltipTrigger.evaluate((node) => node === document.activeElement).catch(() => false);
        if (keyboardFocused) break;
      }
      let tooltipOpened = await tooltip.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false);
      check(keyboardFocused && tooltipOpened, 'recovery-tooltip-opens-on-keyboard-focus');
      if (!tooltipOpened) {
        await tooltipTrigger.hover();
        tooltipOpened = await tooltip.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true).catch(() => false);
        check(tooltipOpened, 'recovery-tooltip-opens-on-hover');
      }
      if (tooltipOpened) check(await tooltip.locator('[data-slot="tooltip-arrow"]').isVisible(), 'recovery-tooltip-arrow-visible');
    } else failures.push('recovery-contextual-tooltip-present');
    await context.close();
  }

  const patient = accounts.USER;
  if (patient) {
    stage = 'patient-tour';
    const context = await contextFor(patient);
    const page = await context.newPage();
    await page.goto(`${baseURL}/dashboard`, { waitUntil: 'domcontentloaded' });
    const tour = page.locator('.driver-popover');
    const started = await tour.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true).catch(() => false);
    check(started, 'patient-first-login-tour-auto-start');
    if (started) {
      const next = page.locator('.driver-popover-next-btn');
      if (await next.isVisible()) await next.click();
      const previous = page.locator('.driver-popover-prev-btn');
      if (await previous.isVisible()) await previous.click();
      const skip = page.locator('.hafta-tour-skip-btn');
      if (await skip.isVisible()) await skip.click();
      check(await tour.count() === 0, 'patient-tour-skip-closes');
      const persisted = await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('hafta:product-tour:') && localStorage.getItem(key)?.includes('skipped')));
      check(persisted, 'patient-tour-skip-persists');
      const accountMenu = page.locator('header').getByRole('button', { name: 'Menu akun' }).first();
      if (await accountMenu.count()) {
        await accountMenu.click();
        const replay = page.getByRole('menuitem', { name: 'Panduan Halaman' });
        const replayVisible = await replay.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
        check(replayVisible, 'patient-tour-replay-menu-visible');
        if (replayVisible) {
          await replay.click();
          const replayStarted = await tour.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true).catch(() => false);
          check(replayStarted, 'patient-tour-replay-starts');
          if (replayStarted) {
            const finish = page.locator('.driver-popover-next-btn');
            for (let step = 0; step < 10; step += 1) {
              if (!(await finish.isVisible().catch(() => false))) break;
              const label = (await finish.innerText()).trim();
              await finish.click();
              if (label === 'Selesai') break;
            }
            const finished = await tour.waitFor({ state: 'hidden', timeout: 8_000 }).then(() => true).catch(() => false);
            check(finished, 'patient-tour-replay-finish-closes');
            const completed = await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('hafta:product-tour:') && localStorage.getItem(key)?.includes('completed')));
            check(completed, 'patient-tour-completion-persists');
            await page.reload({ waitUntil: 'domcontentloaded' });
            check(await tour.count() === 0, 'patient-tour-refresh-does-not-repeat-completed-tour');
          }
        }
      } else check(false, 'patient-tour-replay-account-menu');
    }
    await context.close();
  }
  }
  }
} catch (error) {
  const rawMessage = error instanceof Error ? error.message : '';
  const sanitizedMessage = [mfaAccount?.email, mfaAccount?.password, mfaAccount?.secret, turnstileToken]
    .filter((value): value is string => Boolean(value))
    .reduce((message, secret) => message.replaceAll(secret, '[REDACTED]'), rawMessage)
    .replace(/https?:\/\/[^\s]+/g, '[URL]')
    .replace(/[\r\n\t]+/g, ' ').slice(0, 300);
  failures.push(`browser-execution-${stage}-${sanitizedMessage || (error instanceof Error ? error.name : 'unknown')}`);
} finally {
  clearInterval(progressTimer);
  await browser.close();
}

for (const result of results) process.stdout.write(`PASS ${result}\n`);
for (const failure of failures) process.stdout.write(`FAIL ${failure}\n`);
await new Promise<void>((resolve) => {
  process.stdout.write(`RESULT ${results.length} PASS ${failures.length} FAIL\n`, resolve);
});
process.exit(failures.length ? 1 : 0);
