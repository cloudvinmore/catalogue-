/**
 * Owner app manifest, served at /owner/manifest.webmanifest. Linked ONLY from /owner/login (src/app/owner/login/layout.tsx), so
 * installing from the owner door gives a separate "INDFURN Owner" home-screen app whose icon always opens /owner/login: an
 * installed app has no address bar to type the unlisted door into. A signed-in owner is sent straight on to the owner console.
 *
 * Public (middleware allowlist) because the browser fetches it without the session, but unlisted, never indexed and never cached.
 * It holds no data: names, colours and icon paths only.
 */
const OWNER_MANIFEST = {
  id: '/owner',
  name: 'INDFURN Owner',
  short_name: 'INDFURN Owner',
  description: 'INDFURN owner console',
  start_url: '/owner/login',
  scope: '/',
  display: 'standalone',
  // The icon stays Obsidian (tells the owner app from the staff one); the launch screen and status bar are Alabaster, like the page.
  background_color: '#F4F4F2',
  theme_color: '#F4F4F2',
  lang: 'en-IN',
  dir: 'ltr',
  icons: [
    { src: '/icons/owner-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/owner-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/owner-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export function GET() {
  return new Response(JSON.stringify(OWNER_MANIFEST), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'private, no-store',
    },
  });
}
