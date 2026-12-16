/**
 * INDFURN Team app manifest, served at /ops/manifest.webmanifest and linked only from /ops/* (045), so installing from the Team
 * door gives its own home-screen app that opens /ops/login. Scope is `/`: the catalogue, scanner and pickup pages are part of it.
 *
 * Public (middleware allowlist) because a browser may fetch it without a session; it holds names, colours and icon paths only.
 * 404 on a paired shared showroom tablet, like the owner manifest: the layouts link it with crossOrigin="use-credentials" so
 * the device cookie arrives here.
 */
import { readDeviceKey } from '@/lib/device/lock';
import { sharedTabletState } from '@/lib/device/shared-tablet';

const TEAM_MANIFEST = {
  id: '/ops',
  name: 'INDFURN Team',
  short_name: 'INDFURN Team',
  description: 'INDFURN warehouse, delivery and service',
  start_url: '/ops/login',
  scope: '/',
  display: 'standalone',
  // The icon is deep slate (tells it from the Sales app); the launch screen and status bar are the app's own canvas.
  background_color: '#F4F1EB',
  theme_color: '#F4F1EB',
  lang: 'en-IN',
  dir: 'ltr',
  icons: [
    { src: '/icons/team-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/team-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/team-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export async function GET() {
  if ((await sharedTabletState(await readDeviceKey())) !== false) return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  return new Response(JSON.stringify(TEAM_MANIFEST), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'private, no-store',
    },
  });
}
