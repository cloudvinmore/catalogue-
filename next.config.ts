import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

/**
 * Local dev only: when Supabase runs on this machine (npm run dev:local) a phone behind a Cloudflare tunnel cannot reach
 * 127.0.0.1, so the app proxies /api/local-supabase/* to it. Real Supabase URLs add no rewrite at all.
 */
const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '');
const localSupabase = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(supabaseUrl) ? supabaseUrl : null;

const nextConfig: NextConfig = {
  output: 'standalone',
  // Dev server only: let phones using a Cloudflare Quick Tunnel load /_next/* chunks and HMR (blocked as cross-origin otherwise).
  allowedDevOrigins: ['*.trycloudflare.com', 'localhost', '127.0.0.1'],
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: '4mb' },
  },
  async rewrites() {
    return localSupabase ? [{ source: '/api/local-supabase/:path*', destination: `${localSupabase}/:path*` }] : [];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
