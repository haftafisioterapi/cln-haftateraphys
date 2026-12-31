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

export type EmailFailureCode = 'configuration_missing' | 'sender_invalid' | 'sandbox_recipient_blocked'
  | 'provider_rejected' | 'provider_rate_limited' | 'provider_unavailable' | 'transport_error';

type EmailSendResult = {
  accepted: boolean;
  provider: EmailProvider | null;
  httpStatus: number | null;
  providerMessageId: string | null;
  failureCode: EmailFailureCode | null;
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
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return null;
  }
  const match = value.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  const email = (match?.[2] ?? value).trim();
  const name = match?.[1].trim().replace(/^"(.*)"$/, '$1') || 'Hafta Fisioterapi';
  const address = /^[a-z\d.!#$%&'*+/=?^_\x60{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)+$/i;
  if (!address.test(email)
    || email.length > 254 || name.length > 100 || /[<>]/.test(name)) return null;
  return { name, email };
}

function getBrevoTemplateParams(template: BrevoTemplate) {
  return { templateId: BREVO_TRANSACTIONAL_TEMPLATE_IDS[template.name], params: template.params };
}

export async function sendEmail(input: SendEmailInput): Promise<boolean> {
  return (await sendEmailWithResult(input)).accepted;
}

export async function sendEmailWithResult(input: SendEmailInput): Promise<EmailSendResult> {
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const from = process.env.EMAIL_FROM;
  const provider = getEmailProvider();
  const failure = (failureCode: EmailFailureCode, httpStatus: number | null = null): EmailSendResult => ({
    accepted: false, provider, httpStatus, providerMessageId: null, failureCode,
  });

  if (!provider || !apiKey || !from?.trim()) return failure('configuration_missing');
  const sender = provider === 'brevo' ? parseSender(from) : null;
  if (provider === 'brevo' && !sender) return failure('sender_invalid');
  if (!isSandboxRecipientAllowed(input.to)) {
    return failure('sandbox_recipient_blocked');
  }

  const template = provider === 'brevo' ? getBrevoTemplateParams(input.template) : null;

  try {
    const response = await fetch(EMAIL_PROVIDER_CONFIG[provider].sendUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...(provider === 'brevo' ? { 'api-key': apiKey } : { Authorization: `Bearer ${apiKey}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(provider === 'brevo' ? {
        sender,
        to: [{ email: input.to, contactPixelTrackingConsent: false }],
        subject: input.subject,
        templateId: template?.templateId,
        params: template?.params,
      } : { from: from.trim(), to: [input.to], subject: input.subject, html: input.fallback.html, text: input.fallback.text }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const code = response.status === 429 ? 'provider_rate_limited'
        : response.status >= 500 ? 'provider_unavailable' : 'provider_rejected';
      if (provider === 'brevo') {
        try {
          const { createAuditLog } = await import('@/lib/audit');
          await createAuditLog({ action: 'email.provider-rejected', meta: {
            provider, httpStatus: response.status, failureCode: code, emailSent: false,
          } });
        } catch {
          // The provider response remains authoritative if the audit sink fails.
        }
      }
      console.error('[email] gagal mengirim email:', response.status);
      return failure(code, response.status);
    }
    let providerMessageId: string | null = null;
    if (provider === 'brevo') {
      try {
        const id: unknown = (await response.json()).messageId;
        if (validMessageId(id)) providerMessageId = id;
      } catch {
        // A successful response can omit a usable receipt.
      }
      try {
        const { createAuditLog } = await import('@/lib/audit');
        const recorded = await createAuditLog({ action: 'email.provider-accepted', meta: {
          provider, providerMessageId, emailSent: true,
        } });
        if (recorded === false) console.error('[email] audit penerimaan Brevo tidak tersimpan.');
      } catch {
        console.error('[email] audit penerimaan Brevo tidak tersimpan.');
      }
    }
    return { accepted: true, provider, httpStatus: response.status, providerMessageId, failureCode: null };
  } catch {
    console.error('[email] gagal menghubungi provider email.');
    return failure('transport_error');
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
