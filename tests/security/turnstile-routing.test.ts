import { describe, expect, it } from 'vitest';
import {
  normalizeAuthApiPath,
  resolveProtectedAuthAction,
} from '@/lib/security/turnstile/protected-auth-actions';

describe('gerbang endpoint auth untuk Turnstile', () => {
  it('mewajibkan action login pada semua endpoint sign-in', () => {
    expect(
      resolveProtectedAuthAction('POST', 'https://app.test/api/auth/sign-in/email'),
    ).toBe('login');
    expect(
      resolveProtectedAuthAction('POST', 'https://app.test/api/auth/sign-in/username'),
    ).toBe('login');
    expect(resolveProtectedAuthAction('POST', 'https://app.test/api/auth/sign-in/social')).toBe(
      'login',
    );
  });

  it('mewajibkan action register pada endpoint sign-up', () => {
    expect(resolveProtectedAuthAction('POST', 'https://app.test/api/auth/sign-up/email')).toBe(
      'register',
    );
  });

  it('menormalkan trailing slash dan query string', () => {
    expect(
      resolveProtectedAuthAction('POST', 'https://app.test/api/auth/sign-in/email/?x=1'),
    ).toBe('login');
    expect(
      resolveProtectedAuthAction('POST', 'https://app.test/api/auth/sign-up/email///'),
    ).toBe('register');
  });

  it('tidak menyentuh endpoint non-kredensial', () => {
    expect(resolveProtectedAuthAction('POST', 'https://app.test/api/auth/two-factor/verify-totp')).toBe(
      null,
    );
    expect(resolveProtectedAuthAction('POST', 'https://app.test/api/auth/get-session')).toBe(null);
    expect(
      resolveProtectedAuthAction('GET', 'https://app.test/api/auth/sign-in/email'),
    ).toBe(null);
  });

  it('hanya menerapkan base path /api/auth', () => {
    expect(resolveProtectedAuthAction('POST', 'https://app.test/sign-in/email')).toBe(null);
    expect(normalizeAuthApiPath('https://app.test/api/auth/sign-in/email')).toBe('/sign-in/email');
    expect(normalizeAuthApiPath('https://app.test/api/auth')).toBe('/');
    expect(normalizeAuthApiPath('https://app.test/sign-in/email')).toBe(null);
  });
});
