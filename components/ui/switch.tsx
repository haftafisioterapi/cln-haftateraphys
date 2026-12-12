'use client';

import { Switch as SwitchPrimitive } from '@base-ui/react/switch';

import { cn } from '@/lib/utils';

/**
 * Switch global Hafta (shadcn/ui varian Base UI, `@base-ui/react/switch`).
 *
 * - Satu-satunya implementasi switch aplikasi; jangan membuat toggle lokal.
 * - Warna mengikuti token form Hafta: track nonaktif netral, track aktif
 *   oranye 300, thumb putih.
 * - `tap-target` menjaga area sentuh minimum 44px tanpa memperbesar visual.
 * - Selalu beri `aria-label` atau `<Label>` terasosiasi di consumer.
 */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'tap-target relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-[var(--hafta-200)] p-0.5 transition-colors outline-none',
        'hover:bg-[var(--hafta-300)]/70 focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35',
        'data-checked:bg-[var(--hafta-300)] data-checked:hover:bg-[var(--hafta-400)]',
        'data-disabled:cursor-not-allowed data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="block size-5 rounded-full bg-card shadow-[0_1px_2px_rgba(28,25,23,0.18)] transition-transform duration-150 data-checked:translate-x-5 motion-reduce:transition-none"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
