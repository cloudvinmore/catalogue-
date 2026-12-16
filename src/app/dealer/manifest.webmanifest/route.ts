/**
 * Dealer app manifest, served at /dealer/manifest.webmanifest and linked only by the dealer layouts. Its own id and scope
 * make it a separate home-screen app, "INDFURN", that opens at the dealer door, with the ivory Partner icons (`npm run icons`).
 * A partner's customer may see their phone, so nothing here says "dealer". Never change `id`: installed apps are matched by it.
 */
const DEALER_MANIFEST = {
  id: '/dealer',
  name: 'INDFURN',
  short_name: 'INDFURN',
  description: 'INDFURN furniture catalogue',
  start_url: '/dealer/login',
  scope: '/dealer',
  display: 'standalone',
  background_color: '#F4F1EB',
  theme_color: '#F4F1EB',
  lang: 'en-IN',
  dir: 'ltr',
  categories: ['business'],
  icons: [
    { src: '/icons/partner-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/partner-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/partner-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export const dynamic = 'force-static';

export function GET() {
  return new Response(JSON.stringify(DEALER_MANIFEST), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } });
}
