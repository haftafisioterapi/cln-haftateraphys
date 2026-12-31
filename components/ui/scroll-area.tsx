'use client';

import * as React from 'react';
import { ScrollArea as ScrollAreaPrimitive } from '@base-ui/react/scroll-area';
import { cn } from '@/lib/utils';

/**
 * Global ScrollArea (shadcn/ui, Base UI — style `base-nova`).
 *
 * Satu-satunya implementasi scroll area di Hafta. Komponen ini:
 * - memakai viewport native milik Base UI (wheel, trackpad, touch, drag,
 *   keyboard) dan scrollbar kustom yang hanya muncul saat konten overflow;
 * - membuat viewport fokusabel hanya ketika benar-benar dapat di-scroll
 *   (Base UI mengatur `tabIndex` = 0/-1), sehingga keyboard dapat menggulir
 *   daftar tanpa menambah tab stop saat konten pas;
 * - menyembunyikan scrollbar native (`styleDisableScrollbar` dari Base UI),
 *   sehingga tidak ada scrollbar ganda dengan styling global Hafta.
 *
 * Ekstensi lokal: `viewportProps`/`viewportClassName` agar konsumen dapat
 * memberi nama aksesibel (aria-label) pada region yang dapat digulir. Tidak
 * ada perubahan perilaku untuk konsumen yang tidak memakainya.
 */
function ScrollArea({
  className,
  children,
  viewportClassName,
  viewportProps,
  ...props
}: ScrollAreaPrimitive.Root.Props & {
  viewportClassName?: string;
  viewportProps?: ScrollAreaPrimitive.Viewport.Props;
}) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  /**
   * Status overflow diukur sendiri agar `tabIndex` viewport tidak bergantung
   * pada timing kalkulasi internal Base UI (yang hanya dipicu resize/scroll).
   * Nilai ini hanya mengatur fokus keyboard; scrollbar visual tetap milik Base UI.
   */
  const [overflowing, setOverflowing] = React.useState(false);

  /**
   * Base UI hanya menghitung ulang status overflow saat viewport berubah ukuran
   * atau saat ada event scroll. Perubahan tinggi konten (font swap, <details>
   * yang terbuka, daftar yang bertambah) tidak memicu keduanya, sehingga
   * scrollbar dan `tabIndex` viewport bisa tetap pada keadaan lama: daftar
   * terlihat dapat digulir tetapi tanpa scrollbar dan tidak fokusabel.
   *
   * Observer memantau kotak konten lalu memicu perhitungan ulang lewat event
   * scroll sintetis (tidak mengubah posisi scroll dan tidak memicu handler
   * konsumen, karena ScrollArea tidak mengekspos onScroll).
   */
  React.useEffect(() => {
    const root = rootRef.current;
    const viewport = root?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;

    const content = viewport.firstElementChild;
    let frame = 0;
    const remeasure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!viewport.isConnected) return;
        const next =
          viewport.scrollHeight > viewport.clientHeight + 1 || viewport.scrollWidth > viewport.clientWidth + 1;
        setOverflowing((previous) => (previous === next ? previous : next));
        viewport.dispatchEvent(new Event('scroll'));
      });
    };

    const observer = new ResizeObserver(remeasure);
    observer.observe(viewport);
    if (content) observer.observe(content);

    // Perubahan teks/atribut (mis. <details> terbuka) tidak selalu mengubah
    // kotak konten secara langsung; mutation juga memicu pengukuran ulang.
    const mutationObserver = content ? new MutationObserver(remeasure) : null;
    if (content && mutationObserver) {
      mutationObserver.observe(content, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
    }

    // Beberapa pemeriksaan setelah mount menutup celah saat pengukuran pertama
    // Base UI terjadi sebelum font/layout stabil.
    const timers = [0, 120, 400, 900].map((delay) => window.setTimeout(remeasure, delay));
    document.fonts?.ready.then(remeasure).catch(() => undefined);

    return () => {
      observer.disconnect();
      mutationObserver?.disconnect();
      for (const timer of timers) window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <ScrollAreaPrimitive.Root ref={rootRef} data-slot="scroll-area" className={cn('relative', className)} {...props}>
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        className={cn(
          // Viewport adalah container native yang menggulir. `max-height:
          // inherit` meneruskan batas tinggi dari Root (jika ada) sehingga
          // Root tidak perlu tinggi tetap: konten pendek tetap content-driven,
          // konten panjang menjadi scroll area.
          'size-full max-h-[inherit] rounded-[inherit] outline-none transition-[color,box-shadow]',
          // Fokus ring mengikuti token Hafta dan dibuat inset agar tidak
          // terpotong oleh `overflow-hidden` pada Card.
          'focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-input-ring',
          viewportClassName,
        )}
        tabIndex={viewportProps?.tabIndex ?? (overflowing ? 0 : -1)}
        {...viewportProps}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

function ScrollBar({ className, orientation = 'vertical', ...props }: ScrollAreaPrimitive.Scrollbar.Props) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      data-orientation={orientation}
      orientation={orientation}
      className={cn(
        'my-4 mx-0 flex touch-none select-none transition-colors data-horizontal:mx-4 data-horizontal:my-0 data-horizontal:h-2.5 data-horizontal:flex-col data-vertical:w-2.5',
        className,
      )}
      {...props}
    >
      {/* Thumb 6px terlihat (10px track − 2px border tiap sisi), pil penuh,
          warna token netral dengan hover oranye — identik dengan scrollbar
          native global di app/globals.css. */}
      <ScrollAreaPrimitive.Thumb
        data-slot="scroll-area-thumb"
        className="relative min-h-6 flex-1 rounded-full border-2 border-transparent bg-[var(--hafta-200)] bg-clip-content transition-colors hover:bg-[var(--hafta-300)] data-horizontal:min-h-0 data-horizontal:min-w-6"
      />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

export { ScrollArea, ScrollBar };
