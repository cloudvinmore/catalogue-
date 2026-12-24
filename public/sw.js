/*
 * INDFURN service worker. Security first: showroom tablets are shared between roles, and pages, RSC payloads and API answers
 * carry prices and customer data that differ per person. So this worker stores ONLY immutable static files:
 *
 *   cached (cache-first):   /_next/static/* (content-hashed JS, CSS, fonts), /icons/*, /favicon.ico, /icon.png, /apple-icon.png, the offline page
 *   never cached:           every page navigation, /api/*, RSC requests, /catalogue, /products/*, /p/*, /orders/*, /customers/*,
 *                           /admin/*, /team/*, /claims/*, /dealer/*, /ops/*, /complaints/*, /pickup/*, /pending/*, Supabase /
 *                           storage URLs, anything cross-origin, anything not GET
 *
 * A navigation always goes to the network; only when that fails (no connection) does the offline page answer. Registered by
 * src/components/service-worker-register.tsx; `?mode=dev` (next dev, whose chunk names are not hashed) caches nothing.
 */
const DEV = new URL(self.location.href).searchParams.get('mode') === 'dev';
const STATIC_CACHE = 'indfurn-static-v7'; // v7: new notification badge
const OFFLINE_CACHE = 'indfurn-offline-v6'; // v6: copy upgrade wording (v5: new Team icon-192) (v4: warm alabaster palette) (v3: light-only offline page) (v2: checks the connection before reloading)
const OFFLINE_URL = '/offline.html';
/** The offline page and the one image it shows, stored at install so they work with no connection (also in dev mode). */
const OFFLINE_ASSETS = [OFFLINE_URL, '/icons/icon-192.png'];
const MAX_STATIC_ENTRIES = 300;

/** Paths that must never be served from or written to a cache, whatever else matches. */
const NEVER = [/^\/api\//, /^\/catalogue/, /^\/products\//, /^\/p\//, /^\/orders/, /^\/customers/, /^\/admin/, /^\/team/, /^\/claims/, /^\/account/, /^\/scan/, /^\/login/, /^\/owner\//, /^\/dealer/, /^\/ops(\/|$)/, /^\/complaints/, /^\/pickup/, /^\/pending/];

function isStaticAsset(url) {
  return url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname === '/favicon.ico' || url.pathname === '/icon.png' || url.pathname === '/apple-icon.png';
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

/*
 * Web Push (040). The server sends { title, body, url, tag }: no prices, and nothing internal to a dealer. Every push shows a
 * notification (iOS requires it) and tells open windows to re-read their alerts.
 */
/** A path inside this app, else Home. */
const appPath = (value) => (typeof value === 'string' && /^\/[a-z0-9]/i.test(value) ? value : '/');

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // not JSON: show a plain notification rather than none
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title || 'INDFURN', {
        body: data.body || '',
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        tag: data.tag || undefined,
        renotify: Boolean(data.tag),
        data: { url: appPath(data.url) },
      });
      for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) client.postMessage({ type: 'indfurn:push' });
    })(),
  );
});

/** Which of the three apps on this origin a path belongs to. */
const appOf = (path) => (/^\/dealer(\/|$)/.test(path) ? 'dealer' : /^\/ops(\/|$)/.test(path) ? 'ops' : 'staff');

/* Tapping one focuses that app's window (dealer, INDFURN Team, or the staff app for everything else), else opens a new one. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = appPath(event.notification.data && event.notification.data.url);
  const url = new URL(path, self.location.origin).href;
  const app = appOf(new URL(url).pathname);
  event.waitUntil(
    (async () => {
      const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((client) => {
        const open = new URL(client.url).pathname;
        return !/^\/(id|I)\//.test(open) && appOf(open) === app;
      });
      const already = windows.find((client) => client.url === url);
      if (already) return already.focus();
      if (windows.length) {
        try {
          await windows[0].focus();
          if (await windows[0].navigate(url)) return;
        } catch {
          // a window this worker does not control cannot be moved: open one
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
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
