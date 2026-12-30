'use client';

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronRight, Info, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { OtpInput } from '@/components/ui/otp-input';
import { setAuthShellMfaActive } from '@/components/auth/auth-shell';
import { PasswordField } from '@/components/auth/password-field';
import { AuthAlert, FieldError } from '@/components/auth/auth-alert';
import { TurnstileWidget, useTurnstile } from '@/components/security/turnstile';
import { authClient, signIn } from '@/lib/auth/client';
import { TURNSTILE_TOKEN_HEADER } from '@/lib/security/turnstile/config';
import { getTurnstileClientMessage } from '@/lib/security/turnstile/errors';
import { TURNSTILE_ACTIONS } from '@/lib/security/turnstile/types';
import { cn } from '@/lib/utils';

type FieldErrors = {
  email?: string;
  password?: string;
};

const REMEMBER_EMAIL_KEY = 'hafta_remembered_email';
const REMEMBER_ME_KEY = 'hafta_remember_me';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type LoginFormProps = {
  reason?: string | null;
};

export function LoginForm({ reason }: LoginFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const submittingRef = useRef(false);
  const verificationSubmittingRef = useRef(false);
  const turnstile = useTurnstile({ action: TURNSTILE_ACTIONS.login });
  const turnstileReady = turnstile.status === 'verified' && Boolean(turnstile.token);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // `null` berarti pengguna belum menyentuh field; selama itu email tersimpan
  // dipakai sebagai prefill. Setelah diubah (termasuk dikosongkan), nilai state
  // yang menang — sehingga menghapus email tidak memunculkannya kembali.
  const [email, setEmail] = useState<string | null>(null);
  // Simpan "ingat email" di localStorage; baca via useSyncExternalStore agar
  // konsisten antara render server (snapshot '') dan client, mencegah error hidrasi.
  const savedEmail = useSyncExternalStore(
    () => () => {},
    () => (typeof window === 'undefined' ? '' : (window.localStorage.getItem(REMEMBER_EMAIL_KEY) ?? '')),
    () => '',
  );
  // Email yang tersimpan hanya dipakai untuk prefill. Persetujuan menyimpan
  // diminta ulang tiap kunjungan agar tidak ada pemakaian perangkat bersama
  // yang mengira emailnya akan selalu diingat.
  const [remember, setRemember] = useState(false);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);

  // Sesi berakhir saat browser ditutup, tanpa opsi "pertahankan sesi".
  // Bersihkan flag lama agar pengguna yang pernah mengaktifkannya tidak tetap
  // dikecualikan dari pemeriksaan penutupan browser.
  useEffect(() => {
    window.localStorage.removeItem(REMEMBER_ME_KEY);
  }, []);

  const reasonBanner =
    reason === 'idle'
      ? 'Sesi Anda dikunci otomatis karena tidak ada aktivitas, untuk melindungi kerahasiaan data medis. Silakan masuk kembali.'
      : reason === 'closed'
        ? 'Sesi sebelumnya berakhir saat browser ditutup. Silakan masuk kembali untuk melanjutkan.'
        : reason === 'suspended'
          ? 'Akun Anda sedang ditangguhkan. Hubungi admin Hafta untuk informasi lebih lanjut.'
          : null;

  const persistEmail = (value: string) => {
    if (remember) {
      window.localStorage.setItem(REMEMBER_EMAIL_KEY, value);
    } else {
      window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
    }
  };

  const clearFieldError = (field: keyof FieldErrors) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submittingRef.current) return;
    setGeneralError(null);

    const formData = new FormData(e.currentTarget);
    const submittedEmail = String(formData.get('email') ?? '').trim();
    const password = String(formData.get('password') ?? '');

    const errors: FieldErrors = {};

    if (!submittedEmail) {
      errors.email = 'Alamat email wajib diisi.';
    } else if (!EMAIL_REGEX.test(submittedEmail)) {
      errors.email = 'Format alamat email tidak valid, misalnya nama@email.com.';
    }

    if (!password) {
      errors.password = 'Kata sandi wajib diisi.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      const firstField = Object.keys(errors)[0];
      document.getElementById(firstField)?.focus();
      return;
    }

    setFieldErrors({});

    if (!turnstile.token) {
      setGeneralError(
        turnstile.status === 'error'
          ? 'Verifikasi keamanan belum dapat dilakukan. Silakan coba kembali.'
          : 'Verifikasi keamanan sedang berlangsung. Tunggu sebentar, lalu coba lagi.',
      );
      if (turnstile.status === 'error') turnstile.retry();
      return;
    }

    const turnstileToken = turnstile.token;
    submittingRef.current = true;

    startTransition(async () => {
      try {
        const result = await signIn.email({
          email: submittedEmail,
          password,
          callbackURL: '/dashboard',
          fetchOptions: {
            headers: { [TURNSTILE_TOKEN_HEADER]: turnstileToken },
          },
        });

        if (result?.error) {
          const errData = result.error as { message?: string; code?: string; status?: number };

          const turnstileMessage = getTurnstileClientMessage(errData?.code);
          if (turnstileMessage) {
            setGeneralError(turnstileMessage);
            return;
          }

          if (errData?.status === 429 || errData?.code === 'RATE_LIMIT_EXCEEDED') {
            setGeneralError('Terlalu banyak percobaan masuk. Tunggu sebentar, lalu coba lagi.');
            return;
          }

          if (errData?.code === 'EMAIL_NOT_VERIFIED') {
            setGeneralError(
              'Email Anda belum diverifikasi. Periksa kotak masuk atau folder spam untuk tautan verifikasi.',
            );
            return;
          }

          if (errData?.code === 'ACCOUNT_SUSPENDED') {
            setGeneralError('Akun Anda sedang ditangguhkan. Hubungi admin Hafta untuk informasi lebih lanjut.');
            return;
          }

          // Error kredensial memakai pesan generik (tidak membedakan email
          // terdaftar atau password salah) sesuai spesifikasi auth.
          setGeneralError('Email atau kata sandi tidak sesuai. Silakan periksa kembali.');
          return;
        }

        if ((result.data as { twoFactorRedirect?: boolean } | undefined)?.twoFactorRedirect) {
          setAuthShellMfaActive(true);
          setTwoFactorRequired(true);
          return;
        }

        persistEmail(submittedEmail);
        router.push('/dashboard');
        router.refresh();
      } catch {
        setGeneralError('Kami tidak dapat menghubungkan ke server saat ini. Periksa koneksi Anda lalu coba lagi.');
      } finally {
        submittingRef.current = false;
        // Token Turnstile bersifat single-use. Selalu minta token baru agar
        // percobaan berikutnya (termasuk setelah kredensial salah) tidak
        // mengirim token yang sudah terpakai.
        turnstile.reset();
      }
    });
  }

  function verifyTwoFactor(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verificationSubmittingRef.current || isPending) return;
    if (!useBackupCode && !/^\d{6}$/.test(twoFactorCode)) {
      setGeneralError('Masukkan 6 digit kode verifikasi.');
      return;
    }
    if (useBackupCode && !twoFactorCode.trim()) {
      setGeneralError('Masukkan kode cadangan.');
      return;
    }
    verificationSubmittingRef.current = true;
    const submittedCode = twoFactorCode.trim();
    setTwoFactorCode('');
    startTransition(async () => {
      try {
        const result = useBackupCode
          ? await authClient.twoFactor.verifyBackupCode({ code: submittedCode })
          : await authClient.twoFactor.verifyTotp({ code: submittedCode });

        if (result.error) {
          setGeneralError(
            useBackupCode
              ? 'Kode cadangan tidak valid atau tidak dapat digunakan.'
              : 'Kode verifikasi tidak valid. Periksa kembali kode Anda.',
          );
          return;
        }

        router.push('/dashboard');
        router.refresh();
      } catch {
        setGeneralError('Koneksi mengalami kendala. Silakan coba kembali.');
      } finally {
        verificationSubmittingRef.current = false;
      }
    });
  }

  if (twoFactorRequired) {
    return (
      <section className="mx-auto w-full max-w-md" aria-labelledby="mfa-title">
        <button
          type="button"
          onClick={() => {
            setAuthShellMfaActive(false);
            setTwoFactorRequired(false);
            setTwoFactorCode('');
            setGeneralError(null);
          }}
          className="mb-6 inline-flex min-h-11 items-center gap-2 rounded-lg pr-2 text-sm font-medium text-stone-600 transition-colors hover:text-[var(--hafta-950)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
        >
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          Kembali ke halaman masuk
        </button>
        <header className="mb-7">
          <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-[var(--hafta-org-50)] text-[var(--hafta-500)]">
            {useBackupCode ? (
              <KeyRound className="size-6" aria-hidden="true" />
            ) : (
              <ShieldCheck className="size-6" aria-hidden="true" />
            )}
          </span>
          <h1
            id="mfa-title"
            className="text-2xl font-bold tracking-tight text-balance text-[var(--hafta-950)] sm:text-3xl"
          >
            {useBackupCode ? 'Gunakan Kode Cadangan' : 'Verifikasi Dua Faktor'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-stone-600">
            {useBackupCode
              ? 'Masukkan salah satu kode cadangan yang Anda simpan saat mengaktifkan verifikasi dua faktor.'
              : 'Masukkan 6 digit kode dari aplikasi authenticator Anda untuk melanjutkan masuk.'}
          </p>
        </header>

        <form onSubmit={verifyTwoFactor} method="post" className="space-y-5" noValidate>
          {useBackupCode ? (
            <div className="space-y-1.5">
              <Label htmlFor="twoFactorCode" className="text-sm font-medium">
                Kode cadangan
              </Label>
              <input
                id="twoFactorCode"
                value={twoFactorCode}
                onChange={(event) => {
                  setTwoFactorCode(event.target.value);
                  setGeneralError(null);
                }}
                inputMode="text"
                autoComplete="one-time-code"
                autoCapitalize="off"
                spellCheck={false}
                required
                disabled={isPending}
                aria-invalid={Boolean(generalError)}
                aria-describedby={generalError ? 'two-factor-error recovery-code-note' : 'recovery-code-note'}
                className="h-12 w-full rounded-xl border border-input bg-white px-4 font-mono text-base text-[var(--hafta-950)] transition-colors focus-visible:border-input-focus focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring disabled:opacity-50"
              />
              <p
                id="recovery-code-note"
                className="flex items-center gap-2 pt-1 text-xs leading-relaxed text-stone-600"
              >
                <Info className="size-4 shrink-0 text-[var(--hafta-500)]" aria-hidden="true" />
                Setiap kode cadangan hanya dapat digunakan satu kali.
              </p>
            </div>
          ) : (
            <OtpInput
              id="twoFactorCode"
              label="Kode verifikasi"
              value={twoFactorCode}
              onChange={(value) => {
                setTwoFactorCode(value);
                setGeneralError(null);
              }}
              required
              disabled={isPending}
              error={Boolean(generalError)}
              errorId={generalError ? 'two-factor-error' : undefined}
            />
          )}
          {generalError ? (
            <p id="two-factor-error" role="alert" className="text-sm font-medium text-[var(--hafta-red-600)]">
              {generalError}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={
              isPending || (!useBackupCode && twoFactorCode.length !== 6) || (useBackupCode && !twoFactorCode.trim())
            }
            className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--hafta-300)] text-sm font-bold text-[var(--hafta-950)] transition-colors hover:bg-[var(--hafta-400)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isPending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
            <span>{isPending ? 'Memverifikasi…' : useBackupCode ? 'Verifikasi kode cadangan' : 'Verifikasi'}</span>
          </button>
        </form>

        <div className="my-5 flex items-center gap-3 text-xs text-stone-400" aria-hidden="true">
          <span className="h-px flex-1 bg-stone-200" />
          atau
          <span className="h-px flex-1 bg-stone-200" />
        </div>
        <button
          type="button"
          onClick={() => {
            setUseBackupCode((value) => !value);
            setTwoFactorCode('');
            setGeneralError(null);
          }}
          className="group flex min-h-[68px] w-full items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-left transition-colors hover:border-[var(--hafta-org-300)] hover:bg-[var(--hafta-org-50)]/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--hafta-org-50)] text-[var(--hafta-500)]">
            {useBackupCode ? (
              <ShieldCheck className="size-5" aria-hidden="true" />
            ) : (
              <KeyRound className="size-5" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-[var(--hafta-950)]">
              {useBackupCode ? 'Gunakan aplikasi authenticator' : 'Gunakan kode cadangan'}
            </span>
            <span className="mt-0.5 block text-xs leading-relaxed text-stone-600">
              {useBackupCode
                ? 'Kembali menggunakan kode verifikasi 6 digit.'
                : 'Masuk menggunakan salah satu kode cadangan yang telah Anda simpan.'}
            </span>
          </span>
          <ChevronRight
            className="size-5 shrink-0 text-stone-400 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </button>
      </section>
    );
  }

  return (
    <div>
      {/* ── HEADER FORM RATA KIRI (BERSIH & HUMANIZE) ── */}
      <div className="mb-6 sm:mb-7">
        <h1 className="text-2xl font-bold tracking-tight text-balance text-[var(--hafta-950)] sm:text-3xl">
          Masuk ke Akun Anda
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          Pantau jadwal sesi, catatan perkembangan terapi, dan program latihan mandiri Anda.
        </p>
      </div>

      {reasonBanner ? (
        <div className="mb-5">
          <AuthAlert type="info" message={reasonBanner} />
        </div>
      ) : null}

      {generalError ? (
        <div className="mb-5">
          <AuthAlert type="error" message={generalError} />
        </div>
      ) : null}

      {/* ── FORM INPUT ── */}
      <form onSubmit={handleSubmit} method="post" className="space-y-4" noValidate>
        {/* Email */}
        <div className="space-y-1.5">
          <Label htmlFor="email" className="text-xs font-semibold text-stone-700">
            Email
            <span className="ml-0.5 text-[var(--hafta-red-600)]" aria-hidden="true">
              *
            </span>
          </Label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="nama@email.com"
            required
            autoComplete="email"
            value={email ?? savedEmail}
            onChange={(event) => {
              setEmail(event.target.value);
              clearFieldError('email');
            }}
            disabled={isPending}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'email-error' : undefined}
            className={cn(
              'h-12 w-full rounded-xl border bg-white px-4 text-base text-[var(--hafta-950)] placeholder:text-sm placeholder:text-stone-400 transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm',
              fieldErrors.email
                ? 'border-[var(--hafta-red-400)] bg-[var(--hafta-red-50)]/40 focus:border-[var(--hafta-red-500)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-red-200)]/50'
                : 'border-stone-300 hover:border-stone-400 focus:border-input-focus focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring',
            )}
          />
          <FieldError id="email-error">{fieldErrors.email}</FieldError>
        </div>

        {/* Password + Lupa kata sandi pada baris label */}
        <PasswordField
          id="password"
          name="password"
          label="Kata Sandi"
          placeholder="Masukkan kata sandi"
          autoComplete="current-password"
          disabled={isPending}
          error={fieldErrors.password}
          onChange={() => clearFieldError('password')}
          hint={
            <Link
              href="/forgot-password"
              className="rounded text-xs font-semibold text-stone-600 underline-offset-2 transition-colors hover:text-[var(--hafta-950)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hafta-org-300)]"
            >
              Lupa kata sandi?
            </Link>
          }
        />

        {/* Opsi sesi — preferensi tampilan utama, opsi durasi sesi sekunder. */}
        <fieldset className="space-y-2 pt-1" disabled={isPending}>
          <legend className="sr-only">Opsi sesi masuk</legend>
          <label
            htmlFor="rememberLogin"
            className="flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-lg text-xs text-stone-700"
          >
            <input
              id="rememberLogin"
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
              className="h-4 w-4 shrink-0 cursor-pointer rounded border-stone-400 accent-[var(--hafta-950)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hafta-org-300)]"
            />
            <span>Ingat email saya di perangkat ini</span>
          </label>
        </fieldset>

        {/* Verifikasi keamanan Cloudflare — berjalan otomatis tanpa interaksi. */}
        <TurnstileWidget controller={turnstile} statusId="login-turnstile-status" />

        {/* Tombol Masuk Utama */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={isPending || !turnstileReady}
            aria-busy={isPending}
            aria-describedby={!turnstileReady ? 'login-turnstile-status' : undefined}
            className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--hafta-300)] text-sm font-bold text-[var(--hafta-950)] transition-colors duration-200 hover:bg-[var(--hafta-400)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-org-300)]/50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Memproses...</span>
              </>
            ) : (
              'Masuk'
            )}
          </button>
        </div>

        {/* Link Buat Akun Berkontras Jelas */}
        <p className="pt-2 text-center text-xs text-stone-600 sm:text-sm">
          Belum punya akun?{' '}
          <Link
            href="/register"
            className="rounded px-1 py-0.5 font-bold text-[var(--hafta-950)] underline decoration-[var(--hafta-org-300)] decoration-2 underline-offset-4 transition-colors hover:bg-[var(--hafta-org-100)]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--hafta-org-300)]"
          >
            Buat akun
          </Link>
        </p>
      </form>
    </div>
  );
}
