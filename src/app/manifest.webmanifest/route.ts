/**
 * Staff app manifest, served at /manifest.webmanifest. Linked by the root layout's staff metadata only: the owner door links
 * its own, and the public ID card (/id/*) links none. (A route, not app/manifest.ts, because Next adds that file's link to
 * every page.) Installing from any staff screen gives the "INDFURN Staff" home-screen app, which opens at "/" (signed out: /login).
 * This file never names the owner door.
 */
const STAFF_MANIFEST = {
  id: '/',
  name: 'INDFURN Staff',
  short_name: 'INDFURN Staff',
  description: 'INDFURN showroom catalogue for staff',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#F4F1EB',
  theme_color: '#F4F1EB', // the app's light canvas, so the phone's status and navigation bars blend in
  lang: 'en-IN',
  dir: 'ltr',
  categories: ['business', 'productivity'],
  icons: [
    { src: '/icons/team-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/team-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/team-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: '/icons/team-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export const dynamic = 'force-static';

export function GET() {
  return new Response(JSON.stringify(STAFF_MANIFEST), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
