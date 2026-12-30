'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

type NumberInputProps = Omit<React.ComponentProps<'input'>, 'type' | 'inputMode' | 'pattern' | 'value'> & {
  min?: number;
  max?: number;
  value?: string | number;
};

export function NumberInput({
  className,
  min = 0,
  max = 10,
  value: valueProp,
  defaultValue,
  onChange,
  onBlur,
  ...props
}: NumberInputProps) {
  const [internalValue, setInternalValue] = React.useState(String(defaultValue ?? ''));
  const value = valueProp === undefined ? internalValue : String(valueProp);

  function isValidValue(candidate: string) {
    if (candidate === '') return true;
    if (!/^\d+$/.test(candidate)) return false;
    const number = Number(candidate);
    return Number.isSafeInteger(number) && number >= min && number <= max;
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const nextValue = event.target.value;
    if (!isValidValue(nextValue)) {
      event.target.value = value;
      return;
    }
    if (valueProp === undefined) setInternalValue(nextValue);
    onChange?.(event);
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text');
    const element = event.currentTarget;
    const next = `${value.slice(0, element.selectionStart ?? value.length)}${pasted}${value.slice(element.selectionEnd ?? value.length)}`;
    if (!isValidValue(next)) event.preventDefault();
  }

  function handleBlur(event: React.FocusEvent<HTMLInputElement>) {
    if (value !== '') {
      const clamped = String(Math.min(max, Math.max(min, Number(value))));
      if (valueProp === undefined) setInternalValue(clamped);
      event.target.value = clamped;
    }
    onBlur?.(event);
  }

  return (
    <input
      {...props}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={value}
      onChange={handleChange}
      onPaste={handlePaste}
      onBlur={handleBlur}
      className={cn(
        'h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-input-focus focus-visible:ring-4 focus-visible:ring-input-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50',
        className,
      )}
    />
  );
}
