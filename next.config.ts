import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs/config';

const nextConfig: NextConfig = {
  // The backup worker shells out to PostgreSQL CLI tools. Include the pinned
  // Linux x64 tools in the serverless function bundle; local macOS installs
  // remain selected by the package's os/cpu constraints.
  outputFileTracingIncludes: {
    '/api/backup/worker': ['./node_modules/@equin/pg-client-linux-x64/**/*'],
  },
  devIndicators: false,
  allowedDevOrigins: ['127.0.0.1'],
  images: {
    qualities: [100, 75],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
    // Keep prefetched dashboard shells in the client router cache so moving
    // between pages does not trigger a full server round-trip every click.
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
  async headers() {
    // CSP tidak lagi di sini: header CSP dibuat per-request di `proxy.ts` agar
    // memakai nonce. Header statis di sini akan bertabrakan (dua CSP = irisan)
    // dan mematikan nonce.
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()',
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          ...(process.env.NODE_ENV !== 'development'
            ? [
                {
                  key: 'Strict-Transport-Security',
                  value: 'max-age=31536000; includeSubDomains',
                },
              ]
            : []),
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: 'hafta-fisioterapi',
  project: 'hafta-fisioterapi',

  // Hanya cetak log upload source map di CI.
  silent: !process.env.CI,

  // Token auth untuk upload source map (jangan di-commit).
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Upload source map lebih luas agar stack trace produksi lebih terbaca.
  widenClientFileUpload: true,
});
