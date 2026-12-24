import { escapeHtml } from './escape-html';

type HaftaEmailInput = {
  title: string;
  greeting?: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  code?: string;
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
  const code = input.code ? escapeHtml(input.code) : null;
  const logoUrl = 'https://img.mailinblue.com/13020177/images/content_library/original/6b295d5dfa1b63b6ea1f4720.png';
  const text = [
    input.title,
    greeting,
    ...input.paragraphs,
    code ? `Kode verifikasi: ${input.code}` : null,
    input.action && validatedActionUrl ? `${input.action.label}: ${validatedActionUrl}` : null,
    input.note,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    text,
    html: `<!doctype html><html lang="id"><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${title}</title></head><body style="margin:0;padding:0;background-color:#fafaf8;color:#181700;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;line-height:1.6;-webkit-text-size-adjust:100%;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${title} · Hafta Fisioterapi</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#fafaf8"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e7e5e4;border-radius:14px"><tr><td align="center" style="padding:22px 24px 18px;border-bottom:4px solid #ff951c"><img src="${escapeHtml(logoUrl)}" width="170" alt="Hafta Fisioterapi" style="display:block;width:170px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none"></td></tr><tr><td style="padding:30px 28px 26px"><h1 style="margin:0 0 18px;font-size:24px;line-height:1.3;font-weight:700;color:#181700">${title}</h1>${greeting ? `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#374151">${greeting}</p>` : ''}${paragraphs.map((paragraph) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#374151">${paragraph}</p>`).join('')}${code ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0"><tr><td align="center" style="padding:14px 24px;border:1px solid #fed7aa;border-radius:10px;background-color:#fff7ed;color:#181700;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:8px">${code}</td></tr></table>` : ''}${actionUrl && actionLabel ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0"><tr><td align="center" bgcolor="#ff951c" style="border-radius:8px"><a href="${actionUrl}" target="_blank" style="display:inline-block;padding:13px 20px;border:1px solid #ff951c;border-radius:8px;background-color:#ff951c;color:#181700;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:15px;font-weight:700;line-height:1.25;text-decoration:none">${actionLabel}</a></td></tr></table><p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#6b7280;word-break:break-all">Jika tombol tidak dapat digunakan, salin tautan ini ke browser:<br><a href="${actionUrl}" style="color:#374151;text-decoration:underline">${actionUrl}</a></p>` : ''}${note ? `<p style="margin:18px 0 0;padding:14px 16px;border-left:3px solid #ffd093;background-color:#fff5e5;color:#57534e;font-size:14px;line-height:1.55">${note}</p>` : ''}</td></tr><tr><td style="padding:18px 28px;border-top:1px solid #e7e5e4;color:#6b7280;font-size:12px;line-height:1.5">Pesan otomatis dari Hafta Fisioterapi.<br>Jangan membagikan kode verifikasi atau kata sandi kepada siapa pun.</td></tr></table><p style="margin:14px 0 0;color:#78716c;font-size:11px;line-height:1.5">&copy; Hafta Fisioterapi</p></td></tr></table></body></html>`,
  };
}
