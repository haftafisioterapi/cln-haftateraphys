export type EmailProvider = 'resend' | 'brevo';
export type EmailProviderConfiguration = { sendUrl: string; healthUrl: string };

export const BREVO_TRANSACTIONAL_TEMPLATE_IDS = {
  resetPassword: 3,
  verifyEmail: 4,
  recoveryIncident: 5,
  recoveryAuthorized: 6,
} as const;

type BrevoTemplate =
  | { name: 'resetPassword'; params: { USER_NAME: string; OTP_CODE: string; EXPIRES_IN: string } }
  | { name: 'verifyEmail'; params: { USER_NAME: string; OTP_CODE: string; EXPIRES_IN: string } }
  | { name: 'recoveryIncident'; params: { INCIDENT_MESSAGE: string } }
  | { name: 'recoveryAuthorized'; params: { AUTHORIZATION_MESSAGE: string } };

type SendEmailInput = {
  to: string;
  subject: string;
  template: BrevoTemplate;
  fallback: { html: string; text: string };
};

const EMAIL_PROVIDER_CONFIG: Record<EmailProvider, EmailProviderConfiguration> = {
  resend: { sendUrl: 'https://api.resend.com/emails', healthUrl: 'https://api.resend.com/domains' },
  brevo: {
    sendUrl: 'https://api.brevo.com/v3/smtp/email',
    healthUrl: 'https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1',
  },
};

export function getEmailProvider(): EmailProvider | null {
  const value = process.env.EMAIL_PROVIDER?.trim().toLowerCase() || 'resend';
  return value === 'resend' || value === 'brevo' ? value : null;
}

export function getEmailConfigurationStatus() {
  const provider = getEmailProvider();
  return {
    provider,
    endpoints: provider ? EMAIL_PROVIDER_CONFIG[provider] : null,
    configured: Boolean(provider && process.env.EMAIL_PROVIDER_API_KEY?.trim() && process.env.EMAIL_FROM?.trim()),
  };
}

/**
 * Escape HTML special characters for values inserted into the local email
 * fallback. Brevo transactional template variables are auto-escaped by Brevo.
 */
export { escapeHtml } from './escape-html';

export function isEmailConfigured() {
  return getEmailConfigurationStatus().configured;
}

function isSandboxRecipientAllowed(recipient: string) {
  if (process.env.EMAIL_SANDBOX_MODE?.trim().toLowerCase() !== 'true') return true;
  const allowed = (process.env.EMAIL_SANDBOX_ALLOWED_RECIPIENTS ?? '')
    .split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(recipient.trim().toLowerCase());
}

function parseSender(value: string) {
  const match = value.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  if (match) return { name: match[1].trim() || 'Hafta Fisioterapi', email: match[2].trim() };
  return { name: 'Hafta Fisioterapi', email: value.trim() };
}

function getBrevoTemplateParams(template: BrevoTemplate) {
  return { templateId: BREVO_TRANSACTIONAL_TEMPLATE_IDS[template.name], params: template.params };
}

export async function sendEmail(input: SendEmailInput): Promise<boolean> {
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  const provider = getEmailProvider();

  if (!provider) {
    console.error('[email] EMAIL_PROVIDER tidak valid.');
    return false;
  }

  if (!apiKey || !from) {
    console.warn('[email] EMAIL_PROVIDER_API_KEY / EMAIL_FROM belum dikonfigurasi.');
    return false;
  }

  if (!isSandboxRecipientAllowed(input.to)) {
    console.warn('[email] penerima diblokir oleh allowlist sandbox.');
    return false;
  }

  const template = provider === 'brevo' ? getBrevoTemplateParams(input.template) : null;
  if (provider === 'brevo' && !template) {
    console.error('[email] URL template autentikasi tidak valid.');
    return false;
  }

  try {
    const response = await fetch(EMAIL_PROVIDER_CONFIG[provider].sendUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...(provider === 'brevo' ? { 'api-key': apiKey } : { Authorization: `Bearer ${apiKey}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(provider === 'brevo' ? {
        sender: parseSender(from),
        to: [{ email: input.to, contactPixelTrackingConsent: false }],
        subject: input.subject,
        templateId: template?.templateId,
        params: template?.params,
      } : { from, to: [input.to], subject: input.subject, html: input.fallback.html, text: input.fallback.text }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      if (provider === 'brevo') {
        try {
          const { createAuditLog } = await import('@/lib/audit');
          await createAuditLog({ action: 'email.provider-rejected', meta: {
            provider, httpStatus: response.status, emailSent: false,
          } });
        } catch {
          // The provider response remains authoritative if the audit sink fails.
        }
      }
      console.error('[email] gagal mengirim email:', response.status);
      return false;
    }
    if (provider === 'brevo') {
      try {
        const id: unknown = (await response.json()).messageId;
        if (validMessageId(id)) {
          const { createAuditLog } = await import('@/lib/audit');
          await createAuditLog({ action: 'email.provider-accepted', meta: {
            provider: 'brevo', providerMessageId: id, emailSent: true,
          } });
        }
      } catch {
        // A missing receipt or audit failure must never cause a resend.
      }
    }
    return true;
  } catch {
    console.error('[email] gagal menghubungi provider email.');
    return false;
  }
}

function validMessageId(value: unknown): value is string {
  return typeof value === 'string' && /^<?[a-z0-9._+-]+@[a-z0-9.-]+>?$/i.test(value) && value.length <= 254;
}

export type BrevoEvidence = {
  outcome: 'delivered' | 'deferred' | 'blocked' | 'bounced' | 'rejected' | 'unknown';
  eventAt: string | null;
  checkedAt: number;
  httpStatus: number | null;
};

let lastLookup: { id: string; until: number; request: Promise<BrevoEvidence> } | undefined;

export async function checkBrevoDelivery(id: string): Promise<BrevoEvidence> {
  const key = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  if (!key || getEmailProvider() !== 'brevo' || !validMessageId(id)) {
    return { outcome: 'unknown', eventAt: null, checkedAt: Date.now(), httpStatus: null };
  }
  if (lastLookup?.id === id && lastLookup.until > Date.now()) return lastLookup.request;
  const request = readDelivery(id, key);
  lastLookup = { id, until: Date.now() + 60_000, request };
  const evidence = await request;
  if (lastLookup.request === request && evidence.httpStatus === 429) lastLookup.until = Date.now() + 300_000;
  return evidence;
}

async function readDelivery(id: string, key: string): Promise<BrevoEvidence> {
  const url = new URL('https://api.brevo.com/v3/smtp/statistics/events');
  url.searchParams.set('messageId', id);
  url.searchParams.set('days', '30');
  url.searchParams.set('limit', '50');
  const outcomes = new Map<string, BrevoEvidence['outcome']>([
    ['delivered', 'delivered'], ['deferred', 'deferred'], ['blocked', 'blocked'],
    ['hardbounce', 'bounced'], ['softbounce', 'bounced'], ['hardbounces', 'bounced'],
    ['softbounces', 'bounced'], ['bounces', 'bounced'], ['invalid', 'rejected'],
    ['rejected', 'rejected'], ['error', 'rejected'],
  ]);
  const result: BrevoEvidence = { outcome: 'unknown', eventAt: null, checkedAt: Date.now(), httpStatus: null };
  try {
    const response = await fetch(url, { headers: { 'api-key': key }, cache: 'no-store',
      redirect: 'error', signal: AbortSignal.timeout(10_000) });
    result.httpStatus = response.status;
    if (response.ok) {
      const { events } = await response.json();
      if (Array.isArray(events)) for (const event of events) {
        if (event?.messageId !== id || typeof event.date !== 'string') continue;
        const outcome = outcomes.get(String(event.event).toLowerCase().replace(/[_-]/g, ''));
        const at = Date.parse(event.date);
        if (!outcome || !Number.isFinite(at) || at > Date.now() || (result.eventAt && at <= Date.parse(result.eventAt))) continue;
        result.eventAt = new Date(at).toISOString();
        result.outcome = outcome;
      }
    }
  } catch {
    result.httpStatus = null;
  }
  result.checkedAt = Date.now();
  return result;
}
