import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

/**
 * The web app (also the Telegram Mini App, ADR-0011) talks to the API on the same origin:
 * /api/* is proxied to API_URL, so session cookies stay first-party.
 */
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3000';

const config: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          // Telegram embeds the Mini App; allow only Telegram web clients to frame it.
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org" },
        ],
      },
    ];
  },
};

export default createNextIntlPlugin('./i18n/request.ts')(config);
