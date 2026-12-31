'use client';

import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';

import { cn } from '@/lib/utils';
import {
  OVERLAY_COLLISION_AVOIDANCE,
  OverlayAnchorProvider,
  useOverlayAnchorState,
  useOverlayClamped,
  useOverlayPositioning,
  useOverlayTriggerRef,
  type OverlaySide,
} from '@/components/ui/overlay-positioning';

/**
 * Popover global — shadcn/ui varian **Base UI** (`@base-ui/react/popover`).
 *
 * Dipakai untuk panel interaktif (kalender/tanggal) yang bukan menu aksi.
 * Positioning mengikuti boundary aktif yang sama dengan DropdownMenu, termasuk
 * flip/shift saat ruang berubah. Ukuran dibatasi `--available-height` dan
 * panel disembunyikan saat anchor tidak lagi terlihat.
 */

function Popover({ ...props }: PopoverPrimitive.Root.Props) {
  return (
    <OverlayAnchorProvider>
      <PopoverPrimitive.Root data-slot="popover" {...props} />
    </OverlayAnchorProvider>
  );
}

function PopoverTrigger({ ref, ...props }: PopoverPrimitive.Trigger.Props) {
  const handleRef = useOverlayTriggerRef(ref);

  return <PopoverPrimitive.Trigger data-slot="popover-trigger" ref={handleRef} {...props} />;
}

type PopoverContentProps = PopoverPrimitive.Popup.Props &
  Pick<PopoverPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'> & {
    /** Padding collision viewport (default: token responsif HAFTA). */
    collisionPadding?: number | Partial<Record<OverlaySide, number>>;
    /** Elemen induk portal (mis. container fullscreen). */
    container?: PopoverPrimitive.Portal.Props['container'];
  };

function PopoverContent({
  className,
  align = 'center',
  alignOffset = 0,
  side,
  sideOffset = 4,
  collisionPadding,
  container,
  ...props
}: PopoverContentProps) {
  const { anchor } = useOverlayAnchorState();
  const positioning = useOverlayPositioning({
    layer: 'popover',
    collisionPadding,
    requestedSide: side ?? null,
    sideOffset: typeof sideOffset === 'number' ? sideOffset : 0,
  });
  const [popupElement, setPopupElement] = React.useState<HTMLDivElement | null>(null);
  const resolvedSide = positioning.side;
  const padding = positioning.collisionPadding;

  /**
   * Panel hanya tampil selama tidak dipotong oleh `size()` Base UI. Sinyal
   * "dipotong" datang dari DOM panel (scrollHeight > tinggi render), jadi
   * panel disembunyikan tepat saat ruang di sisinya tidak lagi cukup — bukan
   * mengecil jadi sliver dan bukan pindah sisi.
   *
   * Jika panel memang lebih tinggi dari ruang sejak dibuka (viewport sangat
   * pendek), panel tetap tampil dengan tinggi dibatasi engine + internal scroll.
   */
  const clamped = useOverlayClamped(popupElement);
  const [fitsAtOpen, setFitsAtOpen] = React.useState<boolean | null>(null);
  if (fitsAtOpen === null && anchor && popupElement) {
    const rect = anchor.getBoundingClientRect();
    const offset = typeof sideOffset === 'number' ? sideOffset : 0;
    const naturalHeight = Math.max(popupElement.scrollHeight, popupElement.getBoundingClientRect().height);
    const boundary = positioning.collisionBoundary;
    const space =
      resolvedSide === 'top'
        ? rect.top - (boundary?.top ?? 0) - padding.top
        : resolvedSide === 'bottom'
          ? (boundary?.bottom ?? window.innerHeight) - padding.bottom - rect.bottom
          : 0;
    setFitsAtOpen(naturalHeight + offset <= space);
  }
  // Sembunyikan hanya jika panel sempat muat penuh lalu terpotong oleh engine.
  // Saat `fitsAtOpen` belum diketahui / memang tidak muat sejak dibuka, panel
  // tetap tampil (engine membatasi tinggi + internal scroll).
  const hasRoom = !clamped || fitsAtOpen !== true;

  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Positioner
        side={resolvedSide}
        align={align}
        alignOffset={alignOffset}
        sideOffset={sideOffset}
        positionMethod={positioning.positionMethod}
        collisionPadding={padding}
        collisionBoundary={positioning.collisionBoundary ?? undefined}
        collisionAvoidance={OVERLAY_COLLISION_AVOIDANCE}
        className={cn(
          'isolate z-[70] outline-none data-[anchor-hidden]:invisible',
          !hasRoom && 'invisible pointer-events-none',
        )}
        style={{ zIndex: positioning.zIndex }}
      >
        <PopoverPrimitive.Popup
          ref={setPopupElement}
          data-slot="popover-content"
          // Menandai panel ini sebagai surface overlay: dropdown/select yang
          // dibuka DARI DALAM popover (mis. pemilih jam pada DatePicker)
          // memakai layer `insideOverlay`, sehingga tidak tertimbun panelnya
          // sendiri. Tidak ada efek untuk popover tanpa overlay bersarang.
          data-overlay-surface=""
          className={cn(
            'hafta-scrollbar-inset max-h-(--available-height) min-w-[8rem] origin-(--transform-origin) overflow-y-auto overflow-x-hidden rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-[0_1px_2px_rgba(28,25,23,0.06),0_12px_32px_-16px_rgba(28,25,23,0.18)] outline-none data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-open:duration-150 data-closed:duration-150',
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverContent, PopoverTrigger };
