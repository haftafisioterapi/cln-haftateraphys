import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuditLog } from '@/lib/audit';
vi.mock('@/lib/audit', () => ({ createAuditLog: vi.fn() }));
import {
  BREVO_TRANSACTIONAL_TEMPLATE_IDS,
  checkBrevoDelivery,
  getEmailConfigurationStatus,
  getEmailProvider,
  isEmailConfigured,
  sendEmail,
  sendEmailWithResult,
} from '@/lib/email/send-email';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const baseMessage = {
  to: 'test@example.test',
  subject: 'Synthetic',
  fallback: { html: '<p>Test</p>', text: 'Test' },
};

describe('transactional email provider routing', () => {
  it('defaults to Resend and keeps the local HTML/text fallback', async () => {
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-key');
    vi.stubEnv('EMAIL_FROM', 'sender@example.test');
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const input = { ...baseMessage, template: { name: 'recoveryIncident' as const, params: { INCIDENT_MESSAGE: 'Synthetic incident.' } } };

    expect(getEmailConfigurationStatus()).toMatchObject({ provider: 'resend', configured: true });
    expect(await sendEmail(input)).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      from: 'sender@example.test', to: [input.to], subject: input.subject, html: '<p>Test</p>', text: 'Test',
    });
  });

  it('uses all four centralized Brevo template IDs with params and anonymized open tracking', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-brevo-key');
    vi.stubEnv('EMAIL_FROM', 'Hafta Fisioterapi <noreply@haftafisioterapi.web.id>');
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const cases = [
      { name: 'resetPassword' as const, params: { USER_NAME: 'Pasien', OTP_CODE: '123456', EXPIRES_IN: '5 menit' } },
      { name: 'verifyEmail' as const, params: { USER_NAME: 'Pasien', OTP_CODE: '234567', EXPIRES_IN: '5 menit' } },
      { name: 'recoveryIncident' as const, params: { INCIDENT_MESSAGE: 'Synthetic incident.' } },
      { name: 'recoveryAuthorized' as const, params: { AUTHORIZATION_MESSAGE: 'Synthetic authorization.' } },
    ];

    for (const template of cases) {
      expect(await sendEmail({ ...baseMessage, template })).toBe(true);
    }

    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (let index = 0; index < cases.length; index += 1) {
      const [url, init] = fetchMock.mock.calls[index];
      const body = JSON.parse(String(init?.body));
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      expect(new Headers(init?.headers).get('api-key')).toBe('synthetic-brevo-key');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
      expect(body).toEqual({
        sender: { name: 'Hafta Fisioterapi', email: 'noreply@haftafisioterapi.web.id' },
        to: [{ email: baseMessage.to, contactPixelTrackingConsent: false }],
        subject: baseMessage.subject,
        templateId: BREVO_TRANSACTIONAL_TEMPLATE_IDS[cases[index].name],
        params: cases[index].params,
      });
      expect(body).not.toHaveProperty('htmlContent');
      expect(body).not.toHaveProperty('textContent');
      if (index < 2) {
        expect(body.params).toHaveProperty('OTP_CODE');
        expect(JSON.stringify(body)).not.toMatch(/https?:\/\/[^\s"']*(?:token|reset-password|verify-email)/i);
      }
    }
  });

  it('keeps authentication messages code-only and never includes URL token fields', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-key');
    vi.stubEnv('EMAIL_FROM', 'sender@example.test');
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await sendEmail({ ...baseMessage, template: {
      name: 'resetPassword', params: { USER_NAME: 'Pasien', OTP_CODE: '123456', EXPIRES_IN: '5 menit' },
    } })).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.params).toEqual({ USER_NAME: 'Pasien', OTP_CODE: '123456', EXPIRES_IN: '5 menit' });
    expect(body.params).not.toHaveProperty('RESET_URL');
    expect(body.params).not.toHaveProperty('VERIFICATION_URL');
  });

  it.each(['Name <broken>', 'Name\n<sender@example.test>', 'Name <sender@example.test>>'])(
    'rejects malformed Brevo sender %j before requesting delivery', async (sender) => {
      vi.stubEnv('EMAIL_PROVIDER', 'brevo');
      vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic');
      vi.stubEnv('EMAIL_FROM', sender);
      const fetcher = vi.fn();
      vi.stubGlobal('fetch', fetcher);

      const result = await sendEmailWithResult({ ...baseMessage, template: {
        name: 'recoveryIncident', params: { INCIDENT_MESSAGE: 'Synthetic.' },
      } });
      expect(result).toMatchObject({ accepted: false, failureCode: 'sender_invalid' });
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it('rejects invalid provider and blocks recipients outside sandbox allowlist', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'other');
    expect(isEmailConfigured()).toBe(false);
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-key');
    vi.stubEnv('EMAIL_FROM', 'sender@example.test');
    vi.stubEnv('EMAIL_SANDBOX_MODE', 'true');
    vi.stubEnv('EMAIL_SANDBOX_ALLOWED_RECIPIENTS', 'approved@example.test');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const sent = await sendEmail({ ...baseMessage, template: { name: 'recoveryIncident', params: { INCIDENT_MESSAGE: 'Synthetic.' } } });
    expect(sent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('bounds provider requests to ten seconds and does not retry ambiguous delivery', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic-key');
    vi.stubEnv('EMAIL_FROM', 'sender@example.test');
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('request aborted', 'AbortError')), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);
    const delivery = sendEmail({ ...baseMessage, template: { name: 'recoveryIncident', params: { INCIDENT_MESSAGE: 'Synthetic.' } } });

    expect(timeout).toHaveBeenCalledWith(10_000);
    controller.abort();
    await expect(delivery).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses only the configured provider endpoint for sending and health checks', () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    expect(getEmailConfigurationStatus().endpoints).toEqual({
      sendUrl: 'https://api.brevo.com/v3/smtp/email',
      healthUrl: 'https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1',
    });
    vi.stubEnv('EMAIL_PROVIDER', 'invalid');
    expect(getEmailProvider()).toBeNull();
    expect(getEmailConfigurationStatus().endpoints).toBeNull();
  });
});

describe('Brevo delivery evidence', () => {
  it('keeps only a provider receipt and never resends when audit fails', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic');
    vi.stubEnv('EMAIL_FROM', 'sender@example.test');
    vi.stubEnv('EMAIL_SANDBOX_MODE', 'false');
    const messageId = '<receipt@example.test>';
    const fetcher = vi.fn(async () => Response.json({ messageId }, { status: 201 }));
    vi.stubGlobal('fetch', fetcher);
    vi.mocked(createAuditLog).mockRejectedValueOnce(new Error('unavailable'));
    expect(await sendEmail({ ...baseMessage, template: {
      name: 'recoveryIncident', params: { INCIDENT_MESSAGE: 'Synthetic.' },
    } })).toBe(true);
    expect(createAuditLog).toHaveBeenCalledWith({ action: 'email.provider-accepted',
      meta: { provider: 'brevo', providerMessageId: messageId, emailSent: true } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(['delivered', 'deferred', 'blocked', 'hard_bounce', 'rejected'] as const)('correlates %s by exact message ID', async (event) => {
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
    vi.stubEnv('EMAIL_PROVIDER_API_KEY', 'synthetic');
    const id = '<' + event + '@example.test>';
    const date = '2026-01-01T00:00:00Z';
    const fetcher = vi.fn(async () => Response.json({ events: [
      { messageId: id, event, date, email: 'private@example.test' },
      { messageId: '<other@example.test>', event: 'delivered', date: '2026-01-02T00:00:00Z' },
    ] }));
    vi.stubGlobal('fetch', fetcher);
    const evidence = await checkBrevoDelivery(id);
    expect(evidence.outcome).toBe(event === 'hard_bounce' ? 'bounced' : event);
    expect(JSON.stringify(evidence)).not.toContain('example.test');
    expect(await checkBrevoDelivery(id)).toEqual(evidence);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
