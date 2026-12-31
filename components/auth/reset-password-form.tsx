'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { PasswordField } from '@/components/auth/password-field';
import { AuthAlert } from '@/components/auth/auth-alert';
import { OtpInput } from '@/components/ui/otp-input';
import { Label } from '@/components/ui/label';
import { authClient } from '@/lib/auth/client';
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password-strength';

export function ResetPasswordForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeRequested, setCodeRequested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  function requestCode() {
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setError('Alamat email wajib diisi.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await authClient.emailOtp.requestPasswordReset({ email: normalizedEmail });
      if (result?.error) {
        setError(result.error.message ?? 'Kode tidak dapat dikirim saat ini. Coba lagi beberapa saat lagi.');
        return;
      }
      setEmail(normalizedEmail);
      setCode('');
      setCodeRequested(true);
    });
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedEmail = email.trim();
    const formData = new FormData(event.currentTarget);
    const password = String(formData.get('password') ?? '');
    const confirmPassword = String(formData.get('confirmPassword') ?? '');

    if (!normalizedEmail || code.length !== 6) {
      setFieldError('Masukkan email dan kode 6 digit yang lengkap.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setFieldError(`Kata sandi minimal ${MIN_PASSWORD_LENGTH} karakter.`);
      return;
    }
    if (password !== confirmPassword) {
      setFieldError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setError(null);
    setFieldError(null);
    startTransition(async () => {
      const result = await authClient.emailOtp.resetPassword({
        email: normalizedEmail,
        otp: code,
        password,
      });
      if (result?.error) {
        setError(result.error.message ?? 'Kode tidak valid, sudah kedaluwarsa, atau sudah digunakan.');
        return;
      }
      setSuccess(true);
    });
  }

  if (success) {
    return (
      <div className="space-y-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--hafta-grn-50)] text-[var(--hafta-grn-700)]">
          <CheckCircle2 className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--hafta-ink)]">Kata Sandi Diperbarui</h1>
        <p className="text-sm leading-relaxed text-stone-600">Kata sandi Anda berhasil diubah. Silakan masuk kembali dengan kata sandi baru.</p>
        <button
          type="button"
          onClick={() => router.push('/login')}
          className="inline-flex h-11 items-center justify-center rounded-xl bg-[var(--hafta-300)] px-5 text-sm font-bold text-[var(--hafta-ink)] transition-colors hover:bg-[var(--hafta-400)]"
        >
          Masuk ke Akun
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-7">
        <h1 className="text-2xl font-bold tracking-tight text-[var(--hafta-ink)] sm:text-3xl">Atur Ulang Kata Sandi</h1>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          Masukkan email dan kode 6 digit dari Hafta, lalu buat kata sandi baru. Kode berlaku selama 5 menit.
        </p>
      </div>

      {error ? <div className="mb-5"><AuthAlert type="error" message={error} /></div> : null}

      <form onSubmit={onSubmit} method="post" className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="reset-email" className="text-xs font-semibold text-stone-700">Alamat Email</Label>
          <input
            id="reset-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            disabled={pending}
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            placeholder="nama@email.com"
            className="h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-sm text-[var(--hafta-ink)] transition-all duration-200 placeholder:text-stone-400 hover:border-stone-400 focus:border-input-focus focus:outline-none focus:ring-4 focus:ring-input-ring disabled:opacity-50"
          />
        </div>

        {codeRequested ? (
          <>
            <OtpInput id="reset-password-code" label="Kode reset 6 digit" value={code} onChange={setCode} disabled={pending} error={Boolean(fieldError)} errorId={fieldError ? 'reset-password-code-error' : undefined} />
            {fieldError ? <p id="reset-password-code-error" className="text-xs font-medium text-[var(--hafta-red-600)]">{fieldError}</p> : null}
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-stone-500">Kode hanya dapat digunakan satu kali.</p>
              <button type="button" onClick={requestCode} disabled={pending} className="shrink-0 text-xs font-bold text-[var(--hafta-700)] underline underline-offset-2 disabled:opacity-50">
                Kirim ulang kode
              </button>
            </div>
            <PasswordField id="password" name="password" label="Kata Sandi Baru" placeholder="Min. 8 karakter" autoComplete="new-password" disabled={pending} showStrength />
            <PasswordField id="confirm-password" name="confirmPassword" label="Konfirmasi Kata Sandi Baru" placeholder="Ulangi kata sandi" autoComplete="new-password" disabled={pending} error={fieldError ?? undefined} />
          </>
        ) : (
          <button type="button" onClick={requestCode} disabled={pending} className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--hafta-300)] text-sm font-bold text-[var(--hafta-ink)] transition-all duration-200 hover:bg-[var(--hafta-400)] disabled:pointer-events-none disabled:opacity-60">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Kirim Kode Reset
          </button>
        )}

        {codeRequested ? (
          <button type="submit" disabled={pending || code.length !== 6} className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--hafta-300)] text-sm font-bold text-[var(--hafta-ink)] transition-all duration-200 hover:bg-[var(--hafta-400)] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Simpan Kata Sandi Baru
          </button>
        ) : null}
      </form>

      <p className="mt-5 text-xs text-stone-500">
        Ingat kata sandi? <Link href="/login" className="font-bold text-[var(--hafta-ink)] underline underline-offset-2">Masuk di sini</Link>
      </p>
    </div>
  );
}
