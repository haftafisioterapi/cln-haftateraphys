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
  error?: boolean;
  errorId?: string;
  className?: string;
};

/** One controlled input with six visual slots for TOTP entry. */
export function OtpInput({
  id,
  label,
  value,
  onChange,
  disabled = false,
  required = false,
  error = false,
  errorId,
  className,
}: OtpInputProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [cursor, setCursor] = React.useState(value.length);
  const [focused, setFocused] = React.useState(false);
  const digits = Array.from({ length: 6 }, (_, index) => value[index] ?? '');

  function syncCursor() {
    setCursor(inputRef.current?.selectionStart ?? value.length);
  }

  function focusAt(index: number) {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(index, index);
    setCursor(index);
  }

  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
      </Label>
      <div className="relative mx-auto w-full max-w-[22rem]">
        <div aria-hidden="true" className="grid w-full grid-cols-6 gap-1.5 sm:gap-2">
          {digits.map((digit, index) => (
            <span
              key={index}
              className={cn(
                'flex aspect-square min-w-0 items-center justify-center rounded-xl border bg-background font-mono text-xl font-semibold text-foreground transition-colors sm:text-2xl',
                'border-input',
                focused && cursor === index && 'border-input-focus ring-4 ring-input-ring',
                error && 'border-destructive ring-destructive/20',
              )}
            >
              {digit}
            </span>
          ))}
        </div>
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="off"
          spellCheck={false}
          pattern="[0-9]{6}"
          aria-label={label}
          aria-invalid={error || undefined}
          aria-describedby={errorId}
          required={required}
          disabled={disabled}
          value={value}
          onChange={(event) => {
            const next = event.currentTarget.value.replace(/\D/g, '').slice(0, 6);
            onChange(next);
            setCursor(event.currentTarget.selectionStart ?? next.length);
          }}
          onSelect={syncCursor}
          onClick={syncCursor}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' && inputRef.current?.selectionStart === 0) {
              event.preventDefault();
              focusAt(0);
            }
            if (event.key === 'ArrowRight' && inputRef.current?.selectionStart === value.length) {
              event.preventDefault();
              focusAt(Math.min(value.length, 6));
            }
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text').replace(/\D/g, '');
            if (!pasted) return;
            event.preventDefault();
            const next = pasted.slice(0, 6);
            onChange(next);
            setCursor(next.length);
          }}
          className="absolute inset-0 h-full w-full cursor-text opacity-0"
        />
        <div className="sr-only" aria-live="polite">
          {value.length} of 6 digits entered.
        </div>
      </div>
    </div>
  );
}
