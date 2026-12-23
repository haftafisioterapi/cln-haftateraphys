import { escapeHtml } from './escape-html';

type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export type EmailProvider = 'resend' | 'brevo';
export type EmailProviderConfiguration = { sendUrl: string; healthUrl: string };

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

  try {
    const response = await fetch(EMAIL_PROVIDER_CONFIG[provider].sendUrl, {
      method: 'POST',
      headers: {
        ...(provider === 'brevo' ? { 'api-key': apiKey } : { Authorization: `Bearer ${apiKey}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(provider === 'brevo' ? {
        sender: { email: from },
        to: [{ email: input.to }],
        subject: input.subject,
        htmlContent: input.html,
        textContent: input.text,
      } : { from, to: [input.to], subject: input.subject, html: input.html, text: input.text }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      console.error('[email] gagal mengirim email:', response.status);
      return false;
    }
    return true;
  } catch {
    console.error('[email] gagal menghubungi provider email.');
    return false;
  }
}
