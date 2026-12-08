/*
 * INDFURN service worker. Security first: showroom tablets are shared between roles, and pages, RSC payloads and API answers
 * carry prices and customer data that differ per person. So this worker stores ONLY immutable static files:
 *
 *   cached (cache-first):   /_next/static/* (content-hashed JS, CSS, fonts), /icons/*, /icon.svg, the offline page
 *   never cached:           every page navigation, /api/*, RSC requests, /catalogue, /products/*, /p/*, /orders/*, /customers/*,
 *                           /admin/*, /team/*, /claims/*, /dealer/*, Supabase / storage URLs, anything cross-origin, anything not GET
 *
 * A navigation always goes to the network; only when that fails (no connection) does the offline page answer. Registered by
 * src/components/service-worker-register.tsx; `?mode=dev` (next dev, whose chunk names are not hashed) caches nothing.
 */
const DEV = new URL(self.location.href).searchParams.get('mode') === 'dev';
const STATIC_CACHE = 'indfurn-static-v1';
const OFFLINE_CACHE = 'indfurn-offline-v4'; // v4: warm alabaster palette (v3: light-only offline page) (v2: checks the connection before reloading)
const OFFLINE_URL = '/offline.html';
/** The offline page and the one image it shows, stored at install so they work with no connection (also in dev mode). */
const OFFLINE_ASSETS = [OFFLINE_URL, '/icons/icon-192.png'];
const MAX_STATIC_ENTRIES = 300;

/** Paths that must never be served from or written to a cache, whatever else matches. */
const NEVER = [/^\/api\//, /^\/catalogue/, /^\/products\//, /^\/p\//, /^\/orders/, /^\/customers/, /^\/admin/, /^\/team/, /^\/claims/, /^\/account/, /^\/scan/, /^\/login/, /^\/owner\//, /^\/dealer/];

function isStaticAsset(url) {
  return url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname === '/icon.svg';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(OFFLINE_CACHE)
      .then((cache) => cache.addAll(OFFLINE_ASSETS.map((path) => new Request(path, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = DEV ? [OFFLINE_CACHE] : [STATIC_CACHE, OFFLINE_CACHE];
      for (const key of await caches.keys()) if (!keep.includes(key)) await caches.delete(key);
      // The page request starts while this worker is still waking up, instead of after it.
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Pages: network only (never stored). The offline page answers only when the network itself fails.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return (await event.preloadResponse) || (await fetch(request));
        } catch {
          return (await caches.match(OFFLINE_URL)) || Response.error();
        }
      })(),
    );
    return;
  }

  if (OFFLINE_ASSETS.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
    return;
  }

  // Everything that is not an immutable static file goes straight to the network, untouched.
  if (DEV || NEVER.some((re) => re.test(url.pathname)) || request.headers.has('RSC') || !isStaticAsset(url)) return;
  event.respondWith(cacheFirst(request));
});

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  const cacheControl = response.headers.get('Cache-Control') || '';
  if (response.ok && response.type === 'basic' && !/no-store|private/.test(cacheControl)) {
    await cache.put(request, response.clone());
    trim(cache);
  }
  return response;
}

/** Old builds' hashed chunks pile up across deploys: keep the newest MAX_STATIC_ENTRIES. */
async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_STATIC_ENTRIES; i++) await cache.delete(keys[i]);
}
