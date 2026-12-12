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
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className="isolate outline-none"
        style={{ zIndex: OVERLAY_Z_INDEX.tooltip }}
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
            className="relative block h-1.5 w-3 overflow-clip data-[side=bottom]:top-[-6px] data-[side=left]:right-[-9px] data-[side=left]:rotate-90 data-[side=right]:left-[-9px] data-[side=right]:-rotate-90 data-[side=top]:bottom-[-6px] data-[side=top]:rotate-180 before:absolute before:bottom-0 before:left-1/2 before:h-[calc(6px*sqrt(2))] before:w-[calc(6px*sqrt(2))] before:translate-x-[-50%] before:translate-y-[50%] before:rotate-45 before:border before:border-[var(--hafta-800)] before:bg-[var(--hafta-900)] before:content-['']"
          />
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
