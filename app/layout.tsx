import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Inter, Poppins, Satisfy } from 'next/font/google';
import { FloatingWhatsApp } from '@/components/ui/floating-whatsapp';
import { BaseUiScrollLock } from '@/components/ui/base-ui-scroll-lock';
import { ToastProvider } from '@/components/ui/toast';
import { Sonner } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const satisfy = Satisfy({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-satisfy',
  display: 'swap',
});

const poppins = Poppins({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-poppins',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Hafta Fisioterapi',
    template: '%s | Hafta Fisioterapi',
  },
  description:
    'Klinik fisioterapi profesional di Kabupaten Sidoarjo. Layanan rehabilitasi, terapi nyeri, dan pemulihan cedera oleh fisioterapis berpengalaman dan berijazah.',
  metadataBase: new URL('https://www.haftafisioterapi.web.id'),
  keywords: [
    'fisioterapi',
    'fisioterapi sidoarjo',
    'klinik fisioterapi',
    'fisioterapi Kabupaten Sidoarjo',
    'rehabilitasi fisioterapi',
    'terapi nyeri',
    'pemulihan cedera',
    'hafta fisioterapi',
    'fisioterapis berijazah',
  ],
  authors: [{ name: 'Hafta Fisioterapi', url: 'https://www.haftafisioterapi.web.id' }],
  creator: 'Hafta Fisioterapi',
  publisher: 'Hafta Fisioterapi',
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  alternates: {
    canonical: 'https://www.haftafisioterapi.web.id',
  },
  openGraph: {
    title: 'Hafta Fisioterapi',
    description:
      'Klinik fisioterapi profesional di Kabupaten Sidoarjo. Rehabilitasi, terapi nyeri, dan pemulihan cedera oleh fisioterapis berpengalaman.',
    url: 'https://www.haftafisioterapi.web.id',
    siteName: 'Hafta Fisioterapi',
    images: [
      {
        url: 'https://www.haftafisioterapi.web.id/images/og/open-graph-hafta-fisioterapi.webp',
        width: 1200,
        height: 630,
        alt: 'Hafta Fisioterapi – Klinik Fisioterapi Profesional di Kabupaten Sidoarjo',
      },
    ],
    locale: 'id_ID',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Hafta Fisioterapi',
    description:
      'Klinik fisioterapi profesional di Kabupaten Sidoarjo. Rehabilitasi, terapi nyeri, dan pemulihan cedera.',
    images: ['https://www.haftafisioterapi.web.id/images/og/open-graph-hafta-fisioterapi.webp'],
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Nonce CSP hanya dapat disuntikkan ke HTML yang dirender per-request, jadi
  // seluruh halaman dipaksa dinamis (aplikasi ini sudah bergantung pada sesi).
  await connection();

  return (
    <html
      lang="id"
      className={`${inter.variable} ${satisfy.variable} ${poppins.variable} bg-background`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background font-sans antialiased">
        <TooltipProvider>
          <ToastProvider>{children}</ToastProvider>
        </TooltipProvider>
        <Sonner />
        <FloatingWhatsApp />
        <BaseUiScrollLock />
      </body>
    </html>
  );
}
