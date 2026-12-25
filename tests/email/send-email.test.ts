import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { sendEmailWithResult } from '@/lib/email/send-email';

const input = {
  to: 'qa-recipient@example.test',
  subject: 'Synthetic reset test',
  html: '<a href="https://example.invalid/reset?token=synthetic">Reset</a>',
  text: 'Synthetic reset test',
};

function providerResponse(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-api-key');
  vi.stubEnv('EMAIL_FROM', 'noreply@example.test');
  vi.stubEnv('EMAIL_SANDBOX_MODE', 'false');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('sendEmailWithResult', () => {
  it('normalizes a plain sender email to Brevo sender fields', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse(201, { messageId: 'synthetic-id' }));
    vi.stubGlobal('fetch', fetcher);

    await expect(sendEmailWithResult(input)).resolves.toMatchObject({ accepted: true, httpStatus: 201 });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.sender).toEqual({ name: 'Hafta Fisioterapi', email: 'noreply@example.test' });
  });

  it('splits a display name from its email address for Brevo', async () => {
    vi.stubEnv('EMAIL_FROM', 'Hafta Fisioterapi <noreply@haftafisioterapi.web.id>');
    const fetcher = vi.fn().mockResolvedValue(providerResponse(201, { messageId: 'synthetic-id' }));
    vi.stubGlobal('fetch', fetcher);

    await expect(sendEmailWithResult(input)).resolves.toMatchObject({ accepted: true, httpStatus: 201 });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.sender).toEqual({ name: 'Hafta Fisioterapi', email: 'noreply@haftafisioterapi.web.id' });
  });

  it('rejects malformed sender without calling Brevo or logging its value', async () => {
    const invalidSender = 'Hafta Fisioterapi <bad sender@example.test>';
    vi.stubEnv('EMAIL_FROM', invalidSender);
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);

    const result = await sendEmailWithResult(input);

    expect(result).toMatchObject({ provider: 'brevo', accepted: false, failureCode: 'sender_invalid' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).not.toContain(invalidSender);
    expect(JSON.stringify(result)).not.toContain(invalidSender);
  });

  it('records Brevo HTTP 201 as provider acceptance and extracts only a bounded message id', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(providerResponse(201, { messageId: '<provider-id-123>' })));

    const result = await sendEmailWithResult(input);

    expect(result).toEqual({
      provider: 'brevo', accepted: true, httpStatus: 201,
      providerMessageId: '<provider-id-123>', failureCode: null,
    });
    expect(JSON.stringify(result)).not.toContain(input.to);
    expect(JSON.stringify(result)).not.toContain('synthetic-api-key');
    expect(JSON.stringify(result)).not.toContain('private-reset-token');
  });

  it.each([
    [400, 'provider_rejected'],
    [401, 'provider_rejected'],
    [403, 'provider_rejected'],
    [429, 'provider_rate_limited'],
    [500, 'provider_unavailable'],
  ] as const)('returns a non-accepted result for provider HTTP %s', async (status, failureCode) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(providerResponse(status, { message: input.to })));

    const result = await sendEmailWithResult(input);

    expect(result).toMatchObject({ provider: 'brevo', accepted: false, httpStatus: status, failureCode });
    expect(result.providerMessageId).toBeNull();
    expect(JSON.stringify(result)).not.toContain(input.to);
  });

  it('distinguishes missing configuration, invalid provider, and sandbox rejection before provider access', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);

    vi.stubEnv('EMAIL_PROVIDER_API_KEY', '');
    await expect(sendEmailWithResult(input)).resolves.toMatchObject({ failureCode: 'configuration_missing' });
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-api-key');
    vi.stubEnv('EMAIL_PROVIDER', 'unknown');
    await expect(sendEmailWithResult(input)).resolves.toMatchObject({ provider: null, failureCode: 'provider_not_configured' });
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_SANDBOX_MODE', 'true');
    vi.stubEnv('EMAIL_SANDBOX_ALLOWED_RECIPIENTS', 'other@example.test');
    await expect(sendEmailWithResult(input)).resolves.toMatchObject({ failureCode: 'sandbox_recipient_blocked' });

    expect(fetcher).not.toHaveBeenCalled();
  });

  it('classifies timeout and network failures without exposing exception details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new DOMException('private network detail', 'TimeoutError'))
      .mockRejectedValueOnce(new Error(input.to)));

    const timeout = await sendEmailWithResult(input);
    const network = await sendEmailWithResult(input);

    expect(timeout).toMatchObject({ accepted: false, failureCode: 'timeout' });
    expect(network).toMatchObject({ accepted: false, failureCode: 'network_error' });
    expect(JSON.stringify([timeout, network])).not.toContain(input.to);
    expect(JSON.stringify([timeout, network])).not.toContain('private network detail');
  });

  it('uses Resend when EMAIL_PROVIDER is absent instead of claiming Brevo was attempted', async () => {
    const fetcher = vi.fn().mockResolvedValue(providerResponse(202, { id: 'synthetic-resend-id' }));
    vi.stubGlobal('fetch', fetcher);
    vi.stubEnv('EMAIL_PROVIDER', '');

    const result = await sendEmailWithResult(input);

    expect(result).toMatchObject({ provider: 'resend', accepted: true, httpStatus: 202 });
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://api.resend.com/emails');
  });
});
