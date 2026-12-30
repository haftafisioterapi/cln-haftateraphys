'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { BadgeCheck, Mail, Loader2 } from 'lucide-react';
import { authClient } from '@/lib/auth/client';
import { useToast } from '@/components/ui/toast';
import { OtpInput } from '@/components/ui/otp-input';

export function EmailVerificationCard({
  email,
  verified,
}: {
  email: string;
  verified: boolean;
}) {
  const { showToast } = useToast();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');

  function resend() {
    startTransition(async () => {
      const result = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: 'email-verification',
      });

      if (result?.error) {
        showToast(
          'error',
          result.error.message ?? 'Email verifikasi tidak dapat dikirim saat ini.',
        );
        return;
      }

      setSent(true);
      setCode('');
      showToast('success', 'Kode verifikasi telah dikirim. Kode berlaku selama 5 menit.');
    });
  }

  function verify() {
    if (code.length !== 6) return;
    startTransition(async () => {
      const result = await authClient.emailOtp.verifyEmail({ email, otp: code });
      if (result?.error) {
        showToast('error', result.error.message ?? 'Kode tidak valid atau sudah kedaluwarsa.');
        return;
      }
      showToast('success', 'Email berhasil diverifikasi.');
      router.refresh();
    });
  }

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span
            className={
              verified
                ? 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-700)]'
                : 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--hafta-org-50)] text-[var(--hafta-ink)]'
            }
          >
            {verified ? <BadgeCheck className="h-5 w-5" /> : <Mail className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-[var(--hafta-ink)]">Verifikasi Email</p>
            <p className="mt-1 text-xs leading-relaxed text-stone-500">
              {verified
                ? `Email ${email} sudah terverifikasi.`
                : `Email ${email} belum diverifikasi. Verifikasi membantu mengamankan akun dan pemulihan kata sandi.`}
            </p>
          </div>
        </div>

        {!verified ? (
          <button
            type="button"
            onClick={resend}
            disabled={pending}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[var(--hafta-300)] px-4 text-[11px] font-bold text-[var(--hafta-ink)] transition-colors hover:bg-[var(--hafta-400)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {sent ? 'Kirim ulang kode' : 'Kirim kode verifikasi'}
          </button>
        ) : (
          <span className="inline-flex h-8 w-fit items-center gap-1 rounded-full border border-[var(--hafta-grn-200)] bg-[var(--hafta-grn-50)] px-3 text-[10px] font-bold text-[var(--hafta-grn-700)]">
            <BadgeCheck className="h-3.5 w-3.5" />
            Terverifikasi
          </span>
        )}
      </div>
      {!verified && sent ? (
        <div className="mt-5 space-y-4 border-t border-stone-100 pt-4">
          <p className="text-xs leading-relaxed text-stone-500">Masukkan kode 6 digit dari email. Kode berlaku 5 menit dan hanya dapat digunakan sekali.</p>
          <OtpInput id="email-verification-code" label="Kode verifikasi" value={code} onChange={setCode} disabled={pending} />
          <button
            type="button"
            onClick={verify}
            disabled={pending || code.length !== 6}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--hafta-300)] px-4 text-xs font-bold text-[var(--hafta-ink)] transition-colors hover:bg-[var(--hafta-400)] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Verifikasi email
          </button>
        </div>
      ) : null}
    </div>
  );
}
