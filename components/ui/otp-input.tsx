'use client';

import * as React from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

type OtpInputProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  error?: boolean;
  className?: string;
};

/** Shared accessible six-digit authenticator input. Recovery codes use a text input. */
export function OtpInput({
  id,
  label,
  value,
  onChange,
  disabled = false,
  required = false,
  autoFocus = true,
  error = false,
  className,
}: OtpInputProps) {
  const refs = React.useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: 6 }, (_, index) => value[index] ?? '');

  const updateDigit = (index: number, raw: string) => {
    const inserted = raw.replace(/\D/g, '');
    if (inserted.length > 1) {
      const next = [...digits];
      for (let offset = 0; offset < inserted.length && index + offset < 6; offset += 1) {
        next[index + offset] = inserted[offset];
      }
      onChange(next.join('').slice(0, 6));
      refs.current[Math.min(index + inserted.length, 5)]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = inserted;
    onChange(next.join('').slice(0, 6));
    if (inserted && index < 5) refs.current[index + 1]?.focus();
  };

  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
      </Label>
      <div
        role="group"
        aria-label={label}
        className="grid w-full min-w-0 grid-cols-6 gap-1.5"
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text').replace(/\D/g, '');
          if (!pasted) return;
          event.preventDefault();
          const start = Number((event.target as HTMLInputElement).dataset.otpIndex ?? 0);
          const next = [...digits];
          for (let offset = 0; offset < pasted.length && start + offset < 6; offset += 1) {
            next[start + offset] = pasted[offset];
          }
          onChange(next.join('').slice(0, 6));
          refs.current[Math.min(start + pasted.length, 5)]?.focus();
        }}
      >
        {digits.map((digit, index) => (
          <input
            key={`${id}-${index}`}
            ref={(element) => {
              refs.current[index] = element;
            }}
            id={index === 0 ? id : undefined}
            data-otp-index={index}
            type="text"
            inputMode="numeric"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            pattern="[0-9]*"
            aria-label={`${label}, digit ${index + 1} of 6`}
            aria-invalid={error || undefined}
            required={required && index === 0}
            value={digit}
            disabled={disabled}
            autoFocus={autoFocus && index === 0}
            onChange={(event) => updateDigit(index, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Backspace' && !digits[index] && index > 0) {
                refs.current[index - 1]?.focus();
              } else if (event.key === 'ArrowLeft' && index > 0) {
                event.preventDefault();
                refs.current[index - 1]?.focus();
              } else if (event.key === 'ArrowRight' && index < 5) {
                event.preventDefault();
                refs.current[index + 1]?.focus();
              }
            }}
            className={cn(
              'h-12 w-full min-w-0 rounded-xl border border-input bg-background text-center font-mono text-lg font-semibold text-foreground outline-none transition-colors',
              'focus-visible:border-input-focus focus-visible:ring-4 focus-visible:ring-input-ring',
              'disabled:pointer-events-none disabled:bg-input/50 disabled:opacity-50',
              error && 'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/20',
            )}
          />
        ))}
      </div>
    </div>
  );
}
