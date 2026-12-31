'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { FieldError } from '@/components/auth/auth-alert';
import { cn } from '@/lib/utils';
import {
  evaluatePasswordStrength,
  shouldShowPasswordStrength,
  type PasswordStrengthTone,
} from '@/lib/auth/password-strength';

interface PasswordFieldProps {
  id: string;
  name: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  autoComplete?: string;
  /** Tautan "Lupa kata sandi?" pada baris label. */
  hint?: React.ReactNode;
  /** Teks bantuan di bawah input, disembunyikan saat ada error. */
  description?: string;
  className?: string;
  disabled?: boolean;
  error?: string;
  onChange?: () => void;
  defaultValue?: string;
  /**
   * Tampilkan indikator kekuatan kata sandi di bawah input. Hanya untuk
   * pembuatan kata sandi baru (register, reset); jangan dipakai di form login
   * agar kebijakan kata sandi tidak bocor ke halaman masuk.
   */
  showStrength?: boolean;
}

const TONE_SEGMENT: Record<PasswordStrengthTone, string> = {
  danger: 'bg-[var(--hafta-red-500)]',
  warning: 'bg-[var(--hafta-500)]',
  success: 'bg-[var(--hafta-grn-500)]',
};

const TONE_TEXT: Record<PasswordStrengthTone, string> = {
  danger: 'text-[var(--hafta-red-600)]',
  warning: 'text-[var(--hafta-700)]',
  success: 'text-[var(--hafta-grn-700)]',
};

const TOTAL_SEGMENTS = 4;

export function PasswordField({
  id,
  name,
  label,
  placeholder = 'Masukkan kata sandi',
  required = true,
  autoComplete = 'current-password',
  hint,
  description,
  className,
  disabled,
  error,
  onChange,
  defaultValue,
  showStrength = false,
}: PasswordFieldProps) {
  const [value, setValue] = useState(defaultValue ?? '');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const descriptionId = useId();
  const strengthId = useId();
  const errorId = `${id}-error`;

  const strength = showStrength ? evaluatePasswordStrength(value) : null;
  const indicatorVisible = shouldShowPasswordStrength(showStrength, value);
  // Checklist syarat baru muncul setelah pengguna mengetik supaya tinggi form
  // di layar 320px tidak berubah saat fokus pertama.
  const showStrengthHints = Boolean(
    indicatorVisible && strength && strength.pendingHints.length > 0,
  );

  const describedBy = [
    error ? errorId : null,
    indicatorVisible ? strengthId : null,
    !error && description ? descriptionId : null,
  ]
    .filter(Boolean)
    .join(' ');

  const syncValue = (input: HTMLInputElement) => {
    if (showStrength) setValue(input.value);
  };

  /**
   * Reset form native mengubah DOM input tanpa memicu onChange React.
   * Autofill Chromium mengisi nilai tanpa event `input`; animasi penanda di
   * globals.css memicu `animationstart`. Keduanya disinkronkan lewat listener
   * native agar tidak bergantung pada event delegation React untuk elemen
   * non-form.
   */
  useEffect(() => {
    if (!showStrength) return;
    const root = rootRef.current;
    const form = root?.closest('form');
    if (!root || !form) return;

    const syncFromDom = () => {
      requestAnimationFrame(() => {
        const input = root.querySelector('input');
        if (input) setValue(input.value);
      });
    };

    const handleAnimationStart = (event: AnimationEvent) => {
      if (event.animationName === 'hafta-autofill-detect') syncFromDom();
    };

    form.addEventListener('reset', syncFromDom);
    root.addEventListener('animationstart', handleAnimationStart);
    return () => {
      form.removeEventListener('reset', syncFromDom);
      root.removeEventListener('animationstart', handleAnimationStart);
    };
  }, [showStrength]);

  return (
    <div ref={rootRef} data-slot="password-field" className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id} className="text-xs font-semibold text-stone-700">
          {label}
          {required ? (
            <span className="ml-0.5 text-[var(--hafta-red-600)]" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
        {hint}
      </div>
      <div>
        <PasswordInput
          id={id}
          name={name}
          placeholder={placeholder}
          required={required}
          autoComplete={autoComplete}
          disabled={disabled}
          defaultValue={defaultValue}
          onChange={(event) => {
            syncValue(event.currentTarget);
            onChange?.();
          }}
          onBlur={(event) => syncValue(event.currentTarget)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy || undefined}
          aria-errormessage={error ? errorId : undefined}
          className={cn(
            'h-12 rounded-xl pl-4 pr-12 text-base placeholder:text-sm placeholder:text-stone-400 sm:text-sm',
            error
              ? 'bg-[var(--hafta-red-50)]/40 aria-invalid:border-[var(--hafta-red-400)] aria-invalid:focus-visible:border-[var(--hafta-red-500)] aria-invalid:ring-4 aria-invalid:ring-[var(--hafta-red-200)]/50'
              : 'border-stone-300 hover:border-stone-400',
          )}
        />

        {strength ? (
          <div
            id={strengthId}
            data-slot="password-strength"
            data-visible={indicatorVisible ? 'true' : 'false'}
            aria-hidden={!indicatorVisible}
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none',
              indicatorVisible
                ? 'grid-rows-[1fr] opacity-100'
                : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="overflow-hidden">
              <div className="space-y-1.5 pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-1 gap-1" aria-hidden="true">
                    {Array.from({ length: TOTAL_SEGMENTS }, (_, index) => (
                      <span
                        key={index}
                        className={cn(
                          'h-1.5 flex-1 rounded-full transition-colors duration-200 motion-reduce:transition-none',
                          index < strength.filledSegments
                            ? TONE_SEGMENT[strength.tone]
                            : 'bg-stone-200',
                        )}
                      />
                    ))}
                  </div>
                  <p
                    role="status"
                    aria-live="polite"
                    className="flex shrink-0 items-center gap-1 text-xs font-semibold"
                  >
                    {strength.tone === 'danger' ? (
                      <AlertCircle
                        className={cn('size-3.5', TONE_TEXT[strength.tone])}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className={TONE_TEXT[strength.tone]}>{strength.label}</span>
                  </p>
                </div>

                {showStrengthHints ? (
                  <ul className="space-y-1 text-xs text-stone-600">
                    {strength.pendingHints.map((pending) => (
                      <li key={pending} className="flex items-start gap-1.5">
                        <span
                          className="mt-1 size-1 shrink-0 rounded-full bg-stone-400"
                          aria-hidden="true"
                        />
                        <span>{pending}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {strength.label === 'Kuat' ? (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--hafta-grn-700)]">
                    <Check className="size-3.5" aria-hidden="true" />
                    Kata sandi sudah kuat.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {description && !error ? (
        <p id={descriptionId} className="pt-0.5 text-xs text-stone-500">
          {description}
        </p>
      ) : null}
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  );
}
