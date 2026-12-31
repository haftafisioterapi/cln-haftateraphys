'use client';

import * as React from 'react';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';

import { cn } from '@/lib/utils';
import {
  OVERLAY_COLLISION_AVOIDANCE,
  OverlayAnchorProvider,
  useOverlayPositioning,
  useOverlayTriggerRef,
  type OverlaySide,
} from '@/components/ui/overlay-positioning';

/**
 * Select global — shadcn/ui varian **Base UI** (`@base-ui/react/select`).
 *
 * Select adalah kontrol form (bukan menu aksi), jadi memakai primitif Select
 * resmi. Default `alignItemWithTrigger={false}` supaya panel terbuka di luar
 * tombol pemicu (bukan menutupi trigger seperti select native).
 *
 * Positioning memakai boundary aktif dari shell dan collision flip/shift
 * bersama; tinggi panel dibatasi `--available-height` + internal scroll.
 */

function Select<Value, Multiple extends boolean | undefined = false>(
  props: SelectPrimitive.Root.Props<Value, Multiple>,
) {
  return (
    <OverlayAnchorProvider>
      <SelectPrimitive.Root data-slot="select" {...props} />
    </OverlayAnchorProvider>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn('flex flex-col gap-1', className)}
      {...props}
    />
  );
}

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn('flex min-w-0 flex-1 items-center gap-1.5 truncate text-left', className)}
      {...props}
    />
  );
}

function SelectTrigger({ ref, className, children, ...props }: SelectPrimitive.Trigger.Props) {
  const handleRef = useOverlayTriggerRef(ref);

  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      ref={handleRef}
      className={cn(
        'group flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 py-2 text-left text-sm text-foreground transition-colors outline-none',
        'hover:border-input-hover/50 focus-visible:border-input-focus focus-visible:ring-4 focus-visible:ring-input-ring',
        'aria-expanded:border-input-focus aria-expanded:ring-4 aria-expanded:ring-input-ring',
        'data-disabled:cursor-not-allowed data-disabled:opacity-60 data-placeholder:text-muted-foreground',
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon className="shrink-0 text-stone-400 transition-transform group-data-[popup-open]:rotate-180">
        <ChevronDown aria-hidden="true" className="h-4 w-4" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

type SelectContentProps = SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    'align' | 'alignOffset' | 'side' | 'sideOffset' | 'alignItemWithTrigger'
  > & {
    collisionPadding?: number | Partial<Record<OverlaySide, number>>;
    container?: SelectPrimitive.Portal.Props['container'];
    contentHeader?: React.ReactNode;
  };

function SelectContent({
  className,
  children,
  side,
  sideOffset = 6,
  align = 'start',
  alignOffset = 0,
  alignItemWithTrigger = false,
  collisionPadding,
  container,
  contentHeader,
  ...props
}: SelectContentProps) {
  const positioning = useOverlayPositioning({
    layer: 'popover',
    collisionPadding,
    requestedSide: side ?? null,
    sideOffset: typeof sideOffset === 'number' ? sideOffset : 0,
  });
  const resolvedSide = positioning.side;
  const padding = positioning.collisionPadding;

  return (
    <SelectPrimitive.Portal container={container}>
      <SelectPrimitive.Positioner
        side={resolvedSide}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        positionMethod={positioning.positionMethod}
        collisionPadding={padding}
        collisionBoundary={positioning.collisionBoundary ?? undefined}
        collisionAvoidance={OVERLAY_COLLISION_AVOIDANCE}
        className="isolate z-[70] outline-none data-[anchor-hidden]:invisible"
        style={{ zIndex: positioning.zIndex }}
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger}
          style={{ maxHeight: 'var(--available-height)', boxSizing: 'border-box' }}
          className={cn(
            'hafta-scrollbar-inset relative isolate max-h-(--available-height) w-(--anchor-width) min-w-[var(--anchor-width)] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-2xl border border-stone-200/90 bg-white p-1.5 text-[var(--hafta-ink)] shadow-[0_12px_32px_rgba(24,23,0,0.14)] outline-none data-[align-trigger=true]:animate-none data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 duration-100',
            className,
          )}
          {...props}
        >
          {contentHeader}
          <SelectScrollUpButton />
          <SelectPrimitive.List className="flex flex-col gap-1">{children}</SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn('px-2.5 pb-0.5 pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-stone-400', className)}
      {...props}
    />
  );
}

type SelectItemProps = SelectPrimitive.Item.Props & { itemTextClassName?: string };

function SelectItem({ className, children, itemTextClassName, ...props }: SelectItemProps) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        'relative flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-3 py-2.5 pr-8 text-left text-xs font-medium text-stone-600 transition-colors outline-none sm:text-[13px]',
        'focus:bg-stone-100 focus:text-[var(--hafta-ink)] data-highlighted:bg-stone-100 data-highlighted:text-[var(--hafta-ink)]',
        'data-selected:border-[var(--hafta-300)] data-selected:bg-[var(--hafta-50)] data-selected:font-bold data-selected:text-[var(--hafta-ink)]',
        'data-disabled:cursor-not-allowed data-disabled:opacity-40',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText className={cn('min-w-0 flex-1 truncate', itemTextClassName)}>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator
        render={<span className="pointer-events-none absolute right-2.5 flex h-3.5 w-3.5 items-center justify-center" />}
      >
        <Check className="h-3.5 w-3.5 shrink-0" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({ className, ...props }: SelectPrimitive.Separator.Props) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn('pointer-events-none -mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        'top-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*="size-"])]:size-4',
        className,
      )}
      {...props}
    >
      <ChevronUp />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        'bottom-0 z-10 flex w-full cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*="size-"])]:size-4',
        className,
      )}
      {...props}
    >
      <ChevronDown />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
