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

/**
 * Server Actions compare the browser's Origin with the Host the app sees. Behind a tunnel or proxy those can differ, so the
 * hosts below are trusted explicitly: localhost, Cloudflare Quick Tunnels, the host of NEXT_PUBLIC_APP_URL, and any custom
 * tunnel / preview host listed in WEBAUTHN_ALLOWED_HOSTS (comma separated, same list the passkey code trusts).
 */
const actionOrigins = new Set<string>(['localhost:3000', '127.0.0.1:3000', '*.trycloudflare.com']);
try {
  if (process.env.NEXT_PUBLIC_APP_URL) actionOrigins.add(new URL(process.env.NEXT_PUBLIC_APP_URL).host);
} catch {
  // not a URL: ignore
}
for (const h of (process.env.WEBAUTHN_ALLOWED_HOSTS ?? '').split(',')) if (h.trim()) actionOrigins.add(h.trim());

const nextConfig: NextConfig = {
  output: 'standalone',
  // Dev server only: let phones using a Cloudflare Quick Tunnel load /_next/* chunks and HMR (blocked as cross-origin otherwise).
  allowedDevOrigins: ['*.trycloudflare.com', 'localhost', '127.0.0.1'],
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: '4mb', allowedOrigins: [...actionOrigins] },
    // Local proxy only: Next buffers a proxied request body and cuts it at 10 MB, which would truncate a 15 MB claim video on
    // its way to the local Supabase. Real Supabase is reached directly by the browser, so production keeps the default.
    ...(localSupabase ? { middlewareClientMaxBodySize: '16mb' as const } : {}),
  },
  async rewrites() {
    return localSupabase ? [{ source: '/api/local-supabase/:path*', destination: `${localSupabase}/:path*` }] : [];
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
