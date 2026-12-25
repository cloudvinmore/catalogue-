import os from 'node:os';
import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), xr-spatial-tracking=(self), geolocation=()' },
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
// localhost is trusted in development only: in production a page served from someone's own localhost:3000 must not be
// able to post to this app's Server Actions (a same-host request needs no entry here anyway).
const actionOrigins = new Set<string>(process.env.NODE_ENV !== 'production' ? ['localhost:3000', '127.0.0.1:3000'] : []);
// Quick Tunnels are anyone's: trusted in dev, and in a production build only when asked for.
if (process.env.NODE_ENV !== 'production' || process.env.WEBAUTHN_ALLOW_TUNNELS === 'true') actionOrigins.add('*.trycloudflare.com');
try {
  if (process.env.NEXT_PUBLIC_APP_URL) actionOrigins.add(new URL(process.env.NEXT_PUBLIC_APP_URL).host);
} catch {
  // not a URL: ignore
}
for (const h of (process.env.WEBAUTHN_ALLOWED_HOSTS ?? '').split(',')) if (h.trim()) actionOrigins.add(h.trim());

/**
 * Dev only: a phone on the same Wi-Fi opens http://<LAN-IP>:3000. Next blocks /_next/* (and HMR) from unknown hosts and Server
 * Actions from unknown Origins, so this machine's own private addresses (and the private ranges, for the dev server) are trusted.
 */
const isDev = process.env.NODE_ENV !== 'production';
const lanIps = isDev
  ? Object.values(os.networkInterfaces()).flatMap((l) => (l ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address))
  : [];
if (isDev) {
  for (const ip of lanIps) for (let port = 3000; port < 3010; port++) actionOrigins.add(`${ip}:${port}`);
}

const nextConfig: NextConfig = {
  output: 'standalone',
  // Render metadata (<link rel="manifest">, icons, title) directly in <head> instead of streaming into <body> on dynamic layouts.
  htmlLimitedBots: /.*/,
  serverExternalPackages: ['sharp'],
  // The lookbooks draw from public/ (brand wordmarks; on staff the Staff ID QR emblem), which a serverless function only has
  // when the files are traced in.
  outputFileTracingIncludes: {
    '/api/docs/lookbook-pdf': ['./public/icons/qr-emblem-*.png', './public/brands/*-white.png'],
    '/api/dealer/lookbook-pdf': ['./public/brands/*-white.png'],
  },
  // Dev server only: let phones using a Cloudflare Quick Tunnel load /_next/* chunks and HMR (blocked as cross-origin otherwise).
  allowedDevOrigins: ['*.trycloudflare.com', 'localhost', '127.0.0.1', ...lanIps, '192.168.*.*', '10.*.*.*', ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`)],
  poweredByHeader: false,
  experimental: {
    serverActions: { bodySizeLimit: '4mb', allowedOrigins: [...actionOrigins] },
    // Local proxy only: Next buffers a proxied request body and cuts it at 10 MB, which would truncate a 15 MB claim video or a
    // 25 MB hero banner video on its way to the local Supabase. Real Supabase is reached directly by the browser, so production keeps the default.
    ...(localSupabase ? { middlewareClientMaxBodySize: '26mb' as const } : {}),
  },
  // The partner legal framework was three pages before it became one agreement in three parts; old links still land.
  async redirects() {
    return [
      { source: '/dealer/legal/terms', destination: '/dealer/legal/agreement#part-1', permanent: false },
      { source: '/dealer/legal/nda', destination: '/dealer/legal/agreement#part-2', permanent: false },
      { source: '/dealer/legal/privacy', destination: '/dealer/legal/agreement#part-3', permanent: false },
    ];
  },
  async rewrites() {
    return localSupabase ? [{ source: '/api/local-supabase/:path*', destination: `${localSupabase}/:path*` }] : [];
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // The service worker must be re-checked on every load so a fix reaches tablets at once (browsers also cap this at 24 h).
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, max-age=0, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        ],
      },
      { source: '/offline.html', headers: [{ key: 'Cache-Control', value: 'no-cache, max-age=0' }] },
    ];
  },
};

export default nextConfig;
