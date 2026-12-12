'use client';

import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import { Check } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Checkbox global Hafta (shadcn/ui varian Base UI, `@base-ui/react/checkbox`).
 *
 * Selalu pasangkan dengan `<Label>` atau `aria-label`. Area sentuh minimum
 * 44px dijaga lewat `tap-target` tanpa memperbesar kotak visual 16px.
 */
function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'tap-target peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-input bg-background transition-colors outline-none',
        'hover:border-input-hover/60 focus-visible:border-input-focus focus-visible:ring-4 focus-visible:ring-input-ring',
        'data-checked:border-[var(--hafta-400)] data-checked:bg-[var(--hafta-300)] data-checked:text-[var(--hafta-950)]',
        'data-disabled:cursor-not-allowed data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="flex items-center justify-center">
        <Check className="size-3" strokeWidth={3} aria-hidden="true" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
