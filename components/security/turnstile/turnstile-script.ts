'use client';

import { TURNSTILE_SCRIPT_SRC } from '@/lib/security/turnstile/config';

/**
 * Loader script Turnstile tunggal.
 *
 * Satu promise per dokumen memastikan `api.js` tidak pernah dimuat ganda saat
 * beberapa form/halaman memakai widget atau saat Strict Mode menjalankan efek
 * dua kali. Bila load gagal, promise direset agar percobaan berikutnya bisa
 * memuat ulang.
 */

let scriptPromise: Promise<void> | null = null;

function findExistingScript(): HTMLScriptElement | null {
  return document.querySelector<HTMLScriptElement>('script[data-hafta-turnstile="true"]');
}

function readNonce(): string | undefined {
  const script = document.querySelector<HTMLScriptElement>('script[nonce]');
  // `.nonce` tetap terbaca oleh script yang sudah ada, sedangkan atribut
  // `nonce` disembunyikan browser setelah parsing.
  return script?.nonce || undefined;
}

export function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('turnstile_unavailable_on_server'));
  }

  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = findExistingScript();

    const attach = (script: HTMLScriptElement) => {
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener(
        'error',
        () => {
          script.remove();
          scriptPromise = null;
          reject(new Error('turnstile_script_load_failed'));
        },
        { once: true },
      );
    };

    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      attach(existing);
      return;
    }

    const script = document.createElement('script');
    script.src = `${TURNSTILE_SCRIPT_SRC}?render=explicit`;
    script.async = true;
    script.defer = true;
    script.dataset.haftaTurnstile = 'true';

    // CSP aplikasi memakai nonce + strict-dynamic. Meneruskan nonce membuat
    // script tepercaya tanpa perlu melonggarkan kebijakan.
    const nonce = readNonce();
    if (nonce) script.nonce = nonce;

    attach(script);
    document.head.appendChild(script);
  });

  return scriptPromise;
}
