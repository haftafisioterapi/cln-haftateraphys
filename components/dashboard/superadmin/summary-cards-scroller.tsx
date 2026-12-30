'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Hanya desktop: pointer halus (mouse/trackpad), bukan jari pada layar sentuh. */
const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';
/** Toleransi px sebelum posisi scroll dianggap sudah di ujung. */
const EDGE_TOLERANCE_PX = 2;

type ScrollState = {
  scrollable: boolean;
  atStart: boolean;
  atEnd: boolean;
};

const BUTTON_CLASS =
  'absolute top-1/2 z-10 inline-flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-[var(--hafta-200)] bg-card/90 text-[var(--hafta-700)] shadow-sm backdrop-blur-sm transition-colors hover:bg-[var(--hafta-50)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring disabled:cursor-not-allowed disabled:opacity-40 lg:size-8';

/**
 * Scroller kartu ringkasan (Status sistem, Keamanan, Backup, Pengguna).
 *
 * Di bawah 1280px kartu disusun satu baris yang bisa digeser (snap), bukan
 * grid. Dua tombol panah ditambahkan hanya untuk pointer halus — jendela
 * desktop yang dikecilkan ke lebar tablet/laptop — karena tablet dan mobile
 * sudah bisa digeser dengan jari sehingga panah tidak diperlukan.
 *
 * Posisi panah memakai offset negatif yang sama dengan bleed `-mx-*` section,
 * sehingga panah berada di gutter (tidak menutupi teks kartu) dan ikut
 * berhenti saat section kembali jadi grid pada ≥1280px.
 */
export function SummaryCardsScroller({ children }: { children: ReactNode }) {
  const scrollerRef = useRef<HTMLElement | null>(null);
  const [finePointer, setFinePointer] = useState(false);
  const [scroll, setScroll] = useState<ScrollState>({
    scrollable: false,
    atStart: true,
    atEnd: false,
  });

  useEffect(() => {
    const media = window.matchMedia(FINE_POINTER_QUERY);
    const syncPointer = () => setFinePointer(media.matches);
    syncPointer();
    media.addEventListener('change', syncPointer);
    return () => media.removeEventListener('change', syncPointer);
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const syncScrollState = () => {
      const max = scroller.scrollWidth - scroller.clientWidth;
      setScroll({
        scrollable: max > 1,
        atStart: scroller.scrollLeft <= EDGE_TOLERANCE_PX,
        atEnd: scroller.scrollLeft >= max - EDGE_TOLERANCE_PX,
      });
    };

    syncScrollState();
    scroller.addEventListener('scroll', syncScrollState, { passive: true });
    window.addEventListener('resize', syncScrollState);
    return () => {
      scroller.removeEventListener('scroll', syncScrollState);
      window.removeEventListener('resize', syncScrollState);
    };
  }, []);

  const moveByCard = (direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const card = scroller.firstElementChild as HTMLElement | null;
    const gap = Number.parseFloat(window.getComputedStyle(scroller).columnGap) || 0;
    const step = (card?.getBoundingClientRect().width ?? scroller.clientWidth) + gap;
    scroller.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  const showArrows = finePointer && scroll.scrollable;

  return (
    <div className="relative">
      <section
        ref={scrollerRef}
        id="ringkasan-cepat-sistem"
        aria-label="Ringkasan cepat sistem"
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 pb-1 scroll-px-4 sm:-mx-6 sm:px-6 sm:scroll-px-6 lg:-mx-8 lg:px-8 lg:scroll-px-8 xl:mx-0 xl:grid xl:grid-cols-4 xl:gap-3 xl:overflow-visible xl:px-0 xl:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </section>

      {showArrows ? (
        <>
          <button
            type="button"
            aria-label="Geser kartu ringkasan ke kiri"
            aria-controls="ringkasan-cepat-sistem"
            disabled={scroll.atStart}
            onClick={() => moveByCard(-1)}
            className={`${BUTTON_CLASS} -left-4 sm:-left-6 lg:-left-8`}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Geser kartu ringkasan ke kanan"
            aria-controls="ringkasan-cepat-sistem"
            disabled={scroll.atEnd}
            onClick={() => moveByCard(1)}
            className={`${BUTTON_CLASS} -right-4 sm:-right-6 lg:-right-8`}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </>
      ) : null}
    </div>
  );
}
