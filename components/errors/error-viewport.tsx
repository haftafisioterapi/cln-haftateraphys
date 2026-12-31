import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type ErrorViewportContext = 'dashboard' | 'public' | 'auth' | 'standalone';

const VIEWPORT_CLASS: Record<ErrorViewportContext, string> = {
  // Centering dihitung dari ruang yang tersisa di <main> dashboard:
  // topbar 68px + padding main (pt-2, pb 6rem mobile / 2.5rem desktop) dan
  // baris tombol kembali mobile (~56px). Bukan dari 100vh penuh.
  dashboard:
    'flex w-full items-center justify-center py-10 md:py-12 min-h-[max(18rem,calc(100svh-14.5rem))] md:min-h-[max(20rem,calc(100svh-7.5rem))]',
  public: 'flex w-full flex-1 items-center justify-center',
  auth: 'flex w-full flex-1 items-center justify-center py-2',
  standalone: 'flex w-full flex-1 items-center justify-center',
};

export function ErrorViewport({
  context = 'standalone',
  className,
  children,
}: {
  context?: ErrorViewportContext;
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn(VIEWPORT_CLASS[context], className)}>{children}</div>;
}

/**
 * Kerangka standalone untuk halaman error yang tidak berada di dalam dashboard
 * atau auth shell (401, 403 publik, 503). Brand ditampilkan minimal; tidak ada
 * navbar/footer aplikasi agar fokus pada recovery.
 */
export function StandaloneErrorScreen({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-error-surface className={cn('flex min-h-svh flex-col bg-background', className)}>
      <header className="flex items-center px-5 pt-6 sm:px-8 sm:pt-8">
        <Link
          href="/"
          aria-label="Hafta Fisioterapi"
          className="inline-flex rounded-lg focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring"
        >
          <Image
            src="/images/logos/logos-text.png"
            alt="Hafta Fisioterapi"
            width={128}
            height={85}
            priority
            className="h-10 w-auto"
          />
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-5 pb-14 pt-6 sm:px-6 sm:pb-16">
        <ErrorViewport context="standalone">{children}</ErrorViewport>
      </main>
    </div>
  );
}
