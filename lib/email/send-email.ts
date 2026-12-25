import 'server-only';
import { escapeHtml } from './escape-html';

type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export type EmailProvider = 'resend' | 'brevo';
export type EmailProviderConfiguration = { sendUrl: string; healthUrl: string };
export type EmailSendFailureCode =
  | 'provider_not_configured'
  | 'configuration_missing'
  | 'sender_invalid'
  | 'sandbox_recipient_blocked'
  | 'provider_rejected'
  | 'provider_rate_limited'
  | 'provider_unavailable'
  | 'timeout'
  | 'network_error';
export type EmailSendResult = {
  provider: EmailProvider | null;
  accepted: boolean;
  httpStatus: number | null;
  providerMessageId: string | null;
  failureCode: EmailSendFailureCode | null;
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
 * Escape HTML special characters so user-controlled values (e.g. user.name)
 * cannot inject markup into email bodies.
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

function failedEmailSend(input: {
  provider: EmailProvider | null;
  failureCode: EmailSendFailureCode;
  httpStatus?: number;
}): EmailSendResult {
  return {
    provider: input.provider,
    accepted: false,
    httpStatus: input.httpStatus ?? null,
    providerMessageId: null,
    failureCode: input.failureCode,
  };
}

type EmailSender = { name: string; email: string };

function parseEmailSender(value: string): EmailSender | null {
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;

  const hasAngleBracket = value.includes('<') || value.includes('>');
  const match = value.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/);
  if (hasAngleBracket && !match) return null;

  const email = (match?.[2] ?? value).trim();
  const name = (match?.[1] ?? 'Hafta Fisioterapi').trim().replace(/^"(.*)"$/, '$1')
    || 'Hafta Fisioterapi';
  const validEmail = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i;

  if (!validEmail.test(email) || name.length > 100 || /[<>\u0000-\u001f\u007f]/.test(name)) {
    return null;
  }

  return { name, email };
}

function readProviderMessageId(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const candidate = record.messageId ?? record.id;
  if (typeof candidate !== 'string') return null;
  const messageId = candidate.trim();
  return messageId.length > 0 && messageId.length <= 255 && !/[\u0000-\u001f\u007f]/.test(messageId)
    ? messageId
    : null;
}

export async function sendEmailWithResult(input: SendEmailInput): Promise<EmailSendResult> {
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  const provider = getEmailProvider();

  if (!provider) {
    console.error('[email] EMAIL_PROVIDER tidak valid.');
    return failedEmailSend({ provider: null, failureCode: 'provider_not_configured' });
  }

  if (!apiKey || !from) {
    console.warn('[email] EMAIL_PROVIDER_API_KEY / EMAIL_FROM belum dikonfigurasi.');
    return failedEmailSend({ provider, failureCode: 'configuration_missing' });
  }

  const parsedSender = parseEmailSender(from);
  if (!parsedSender) {
    console.warn('[email] EMAIL_FROM tidak valid.');
    return failedEmailSend({ provider, failureCode: 'sender_invalid' });
  }

  if (!isSandboxRecipientAllowed(input.to)) {
    console.warn('[email] penerima diblokir oleh allowlist sandbox.');
    return failedEmailSend({ provider, failureCode: 'sandbox_recipient_blocked' });
  }

  try {
    const response = await fetch(EMAIL_PROVIDER_CONFIG[provider].sendUrl, {
      method: 'POST',
      headers: {
        ...(provider === 'brevo' ? { 'api-key': apiKey } : { Authorization: `Bearer ${apiKey}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(provider === 'brevo' ? {
        sender: parsedSender,
        to: [{ email: input.to }],
        subject: input.subject,
        htmlContent: input.html,
        textContent: input.text,
      } : { from, to: [input.to], subject: input.subject, html: input.html, text: input.text }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      console.error('[email] gagal mengirim email:', response.status);
      const failureCode: EmailSendFailureCode = response.status === 429
        ? 'provider_rate_limited'
        : response.status >= 500
          ? 'provider_unavailable'
          : 'provider_rejected';
      return failedEmailSend({ provider, failureCode, httpStatus: response.status });
    }
    let providerMessageId: string | null = null;
    try {
      providerMessageId = readProviderMessageId(await response.json());
    } catch {
      // Provider acceptance is independent from optional response metadata.
    }
    return { provider, accepted: true, httpStatus: response.status, providerMessageId, failureCode: null };
  } catch (error) {
    console.error('[email] gagal menghubungi provider email.');
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return failedEmailSend({ provider, failureCode: timedOut ? 'timeout' : 'network_error' });
  }
}

/** Backward-compatible boolean interface for existing non-auth callers. */
export async function sendEmail(input: SendEmailInput): Promise<boolean> {
  return (await sendEmailWithResult(input)).accepted;
}
