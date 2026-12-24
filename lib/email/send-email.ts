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
      console.error('[email] gagal mengirim email:', response.status);
      return false;
    }
    return true;
  } catch {
    console.error('[email] gagal menghubungi provider email.');
    return false;
  }
}
