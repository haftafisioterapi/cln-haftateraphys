'use client';

import * as React from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';

import { cn } from '@/lib/utils';
import { OVERLAY_Z_INDEX } from '@/components/ui/overlay-positioning';

/**
 * Tooltip global Hafta — shadcn/ui varian **Base UI** (`@base-ui/react/tooltip`).
 *
 * Satu-satunya implementasi tooltip di aplikasi. Anatomi resmi:
 * `TooltipProvider` → `Tooltip` → `TooltipTrigger` → `TooltipContent`.
 *
 * - Provider dipasang sekali pada root layout; komponen ini tidak membuat
 *   provider sendiri (tidak ada remount saat pindah route).
 * - `TooltipContent` memakai portal + collision detection bawaan library,
 *   sehingga tidak terpotong ScrollArea dan tidak keluar viewport.
 * - Warna memakai token semantik Hafta (permukaan cokelat gelap + foreground
 *   terang), bukan warna hardcode per halaman.
 * - Trigger tetap wajib punya accessible name; tooltip bukan pengganti label.
 */

function TooltipProvider({ delay = 350, closeDelay = 80, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay} timeout={400} {...props} />;
}

function Tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function TooltipTrigger({ type = 'button', ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" type={type} {...props} />;
}

function TooltipContent({
  className,
  side = 'top',
  align = 'center',
  alignOffset,
  sideOffset = 7,
  collisionPadding = 8,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<TooltipPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset' | 'collisionPadding'>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        side={side}
        align={align}
        alignOffset={alignOffset}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        arrowPadding={8}
        className="isolate outline-none"
        style={{ zIndex: OVERLAY_Z_INDEX.insideOverlay }}
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            'max-w-[17rem] origin-(--transform-origin) rounded-lg border border-[var(--hafta-800)] bg-[var(--hafta-900)] px-2.5 py-1.5 text-xs leading-snug font-medium text-balance text-[var(--hafta-50)] shadow-[0_8px_24px_-12px_rgba(4,1,0,0.55)] outline-none',
            'transition-[transform,opacity] duration-100 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0 data-ending-style:[transform:scale(0.98)] data-starting-style:[transform:scale(0.98)] data-instant:transition-none',
            'motion-reduce:transition-none',
            className,
          )}
          {...props}
        >
          <TooltipPrimitive.Arrow
            data-slot="tooltip-arrow"
            className="flex data-[side=bottom]:-top-[6px] data-[side=left]:-right-[9px] data-[side=left]:rotate-90 data-[side=right]:-left-[9px] data-[side=right]:-rotate-90 data-[side=top]:-bottom-[6px] data-[side=top]:rotate-180"
          >
            <svg width="14" height="8" viewBox="0 0 14 8" aria-hidden="true">
              <path d="M0 8 7 1 14 8Z" className="fill-[var(--hafta-900)]" />
              <path d="m1 7 6-6 6 6" className="fill-none stroke-[var(--hafta-800)]" />
            </svg>
          </TooltipPrimitive.Arrow>
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
