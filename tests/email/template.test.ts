import { describe, expect, it } from 'vitest';
import { renderHaftaEmail } from '@/lib/email/template';

describe('Hafta transactional email template', () => {
  it('renders consistent responsive branding and plain text action fallback', () => {
    const result = renderHaftaEmail({
      title: 'Verifikasi email',
      greeting: 'Halo Pasien',
      paragraphs: ['Amankan akun Anda.'],
      action: { label: 'Verifikasi', url: 'https://hafta.example/verify?token=abc&next=%2Fdashboard' },
    });

    expect(result.html).toContain('bgcolor="#ff951c"');
    expect(result.html).toContain('https://img.mailinblue.com/13020177/images/content_library/original/6b295d5dfa1b63b6ea1f4720.png');
    expect(result.html).toContain('max-width:600px');
    expect(result.html).toContain('&amp;next=');
    expect(result.text).toContain('Verifikasi: https://hafta.example/verify?token=abc&next=%2Fdashboard');
  });

  it('escapes user supplied content and excludes unsafe action schemes', () => {
    const result = renderHaftaEmail({
      title: '<script>alert(1)</script>',
      greeting: 'A & B',
      paragraphs: ['<img src=x onerror=alert(1)>'],
      action: { label: 'Buka', url: 'javascript:alert(1)' },
    });

    expect(result.html).not.toContain('<script>');
    expect(result.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(result.html).not.toContain('href="javascript:');
    expect(result.text).not.toContain('javascript:');
  });

  it('renders every existing event family with synthetic content and safe plain-text fallback', () => {
    const events = [
      { title: 'Reset kata sandi', body: 'Tautan reset sintetis.', label: 'Atur ulang kata sandi', url: 'https://hafta.example/reset?token=synthetic' },
      { title: 'Verifikasi email', body: 'Verifikasi akun sintetis.', label: 'Verifikasi email', url: 'https://hafta.example/verify?token=synthetic' },
      { title: 'Pembaruan insiden pemulihan', body: 'Insiden sintetis diperbarui.', label: null, url: null },
      { title: 'Otorisasi pemulihan tercatat', body: 'Otorisasi sintetis tercatat.', label: null, url: null },
    ];
    for (const event of events) {
      const rendered = renderHaftaEmail({
        title: event.title,
        paragraphs: [event.body],
        ...(event.label && event.url ? { action: { label: event.label, url: event.url } } : {}),
        ...(event.title.includes('pemulihan') ? { note: 'Pemberitahuan sintetis; bukan bukti cutover.' } : {}),
      });
      expect(rendered.html).toContain('Hafta Fisioterapi');
      expect(rendered.html).toContain(event.body);
      expect(rendered.text).toContain(event.title);
      expect(rendered.text).toContain(event.body);
      if (event.url) expect(rendered.text).toContain(event.url);
      if (event.title.includes('pemulihan')) expect(rendered.text).toContain('bukan bukti cutover');
    }
  });
});
