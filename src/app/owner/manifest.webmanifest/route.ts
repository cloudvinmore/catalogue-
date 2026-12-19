/**
 * Owner app manifest, served at /owner/manifest.webmanifest. Linked ONLY from /owner/login (src/app/owner/login/layout.tsx), so
 * installing from the owner door gives a separate "indfurn admin" home-screen app whose icon always opens /owner/login: an
 * installed app has no address bar to type the unlisted door into. A signed-in owner is sent straight on to the owner console.
 *
 * Public (middleware allowlist) because the browser and Google's WebAPK minting server may fetch it without a session,
 * unlisted and never indexed (`X-Robots-Tag: noindex, nofollow`), and cacheable briefly (`public, max-age=300`) so Android Chrome
 * can mint a true standalone WebAPK. It holds no data: names, colours and icon paths only.
 *
 * 404 on a paired shared showroom tablet, so the Owner app can never be installed there. The owner layout links it with
 * crossOrigin="use-credentials": without that, browsers fetch a manifest with no cookies and the tablet could not be told apart.
 */
import { readDeviceKey } from '@/lib/device/lock';
import { sharedTabletState } from '@/lib/device/shared-tablet';

const OWNER_MANIFEST = {
  id: '/owner',
  name: 'indfurn admin',
  short_name: 'indfurn admin',
  description: 'INDFURN owner console',
  start_url: '/owner/login',
  scope: '/',
  display: 'standalone',
  background_color: '#F4F1EB',
  theme_color: '#F4F1EB', // the app's light canvas, so the phone's status and navigation bars blend in
  lang: 'en-IN',
  dir: 'ltr',
  icons: [
    { src: '/icons/admin-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/admin-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/admin-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: '/icons/admin-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;

export async function GET() {
  if ((await sharedTabletState(await readDeviceKey())) !== false) return new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  return new Response(JSON.stringify(OWNER_MANIFEST), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
      // the answer depends on the device cookie (404 on a shared tablet): never a shared cache
      'Cache-Control': 'private, max-age=300',
      Vary: 'Cookie',
    },
  });
}
