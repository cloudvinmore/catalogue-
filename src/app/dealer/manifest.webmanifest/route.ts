/**
 * Dealer app manifest, served at /dealer/manifest.webmanifest and linked only by the dealer layouts. Its own id and scope
 * make "INDFURN Dealer" a separate home-screen app that opens at the dealer door. Reuses the staff icons for now.
 */
const DEALER_MANIFEST = {
  id: '/dealer',
  name: 'INDFURN Dealer',
  short_name: 'INDFURN Dealer',
  description: 'INDFURN catalogue for registered dealers',
  start_url: '/dealer/login',
  scope: '/dealer',
  display: 'standalone',
  background_color: '#F4F1EB',
  theme_color: '#F4F1EB',
  lang: 'en-IN',
  dir: 'ltr',
  categories: ['business'],
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export const dynamic = 'force-static';

export function GET() {
  return new Response(JSON.stringify(DEALER_MANIFEST), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } });
}
