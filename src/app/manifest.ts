import type { MetadataRoute } from 'next';

/**
 * Staff app manifest, served at /manifest.webmanifest and linked from every page except the owner door (which links its own,
 * see src/app/owner/login/layout.tsx). Installing from /login, /account or any staff screen gives the "INDFURN" home-screen app,
 * which opens at "/" (signed out: /login). This file never names the owner door.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'INDFURN Catalogue',
    short_name: 'INDFURN',
    description: 'INDFURN showroom catalogue for staff',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#EAE7E0',
    theme_color: '#EAE7E0',
    lang: 'en-IN',
    dir: 'ltr',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
