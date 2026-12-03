import type { NextConfig } from 'next';
import path from 'node:path';
import { contentSecurityPolicy } from './lib/security/csp';
const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['mongodb'],
  webpack(config) {
    config.resolve.alias['@vladmandic/human$'] = path.resolve(
      'node_modules/@vladmandic/human/dist/human.esm.js',
    );
    return config;
  },
  async headers() {
    return [
      {
        source: '/ai-models/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy(process.env.CLOUDFLARE_WORKER_URL),
          },
        ],
      },
    ];
  },
};
export default config;
