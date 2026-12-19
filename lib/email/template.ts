import { escapeHtml } from './escape-html';

type HaftaEmailInput = {
  title: string;
  greeting?: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  note?: string;
};

function safeActionUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return url.href;
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname)) return url.href;
  } catch {
    return null;
  }
  return null;
}

/** Shared responsive, text-safe email shell for transactional Hafta messages. */
export function renderHaftaEmail(input: HaftaEmailInput) {
  const title = escapeHtml(input.title);
  const greeting = input.greeting ? escapeHtml(input.greeting) : null;
  const paragraphs = input.paragraphs.map(escapeHtml);
  const note = input.note ? escapeHtml(input.note) : null;
  const validatedActionUrl = input.action ? safeActionUrl(input.action.url) : null;
  const actionUrl = validatedActionUrl ? escapeHtml(validatedActionUrl) : null;
  const actionLabel = input.action && validatedActionUrl ? escapeHtml(input.action.label) : null;
  const text = [
    input.title,
    greeting,
    ...input.paragraphs,
    input.action && validatedActionUrl ? `${input.action.label}: ${validatedActionUrl}` : null,
    input.note,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    text,
    html: `<!doctype html><html lang="id"><body style="margin:0;background:#fafaf8;color:#181700;font-family:Inter,Arial,sans-serif;line-height:1.6"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${title}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fafaf8;padding:24px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #e7e5e4;border-radius:16px;overflow:hidden"><tr><td style="padding:18px 24px;background:#181700;color:#fff;font-size:14px;font-weight:700;letter-spacing:.02em">Hafta Fisioterapi</td></tr><tr><td style="padding:24px"><h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#181700">${title}</h1>${greeting ? `<p style="margin:0 0 14px">${greeting}</p>` : ''}${paragraphs.map((paragraph) => `<p style="margin:0 0 14px">${paragraph}</p>`).join('')}${actionUrl && actionLabel ? `<p style="margin:22px 0"><a href="${actionUrl}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:#ff951c;color:#181700;font-size:14px;font-weight:700;text-decoration:none">${actionLabel}</a></p>` : ''}${note ? `<p style="margin:18px 0 0;color:#57534e;font-size:13px">${note}</p>` : ''}</td></tr><tr><td style="padding:14px 24px;border-top:1px solid #e7e5e4;color:#78716c;font-size:12px">Pesan otomatis dari Hafta Fisioterapi. Jangan membagikan kode verifikasi atau kata sandi.</td></tr></table></td></tr></table></body></html>`,
  };
}
