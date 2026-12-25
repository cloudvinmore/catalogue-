import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { MEDIA_ACCESS, effectivePermissions, type Permission } from '@/lib/auth/permissions';
import { BRAND_COOKIE, parseBrandView } from '@/lib/catalogue-shared';
import { VISIT_COOKIE } from '@/lib/customer-shared';
import { safeNextPath } from '@/lib/utils';
import { contentSecurityPolicy } from '@/lib/csp';
import { forgetGate, gateKey, recallGate, rememberGate, type GateFacts } from '@/lib/gate-cache';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { PRESENT_COOKIE, PRESENT_EXPIRED_PATH, parsePresentCookie, presentAllows, presentHomePath } from '@/lib/present-shared';
import { OPS_LOGIN_PATH, OPS_MANIFEST_PATH, OWNER_LOGIN_PATH, OWNER_MANIFEST_PATH, STAFF_LOGIN_PATH, staffDoorInstead } from '@/lib/auth/portal';
import { DEVICE_COOKIE } from '@/lib/device/device-cookie';
import { sharedTabletState } from '@/lib/device/shared-tablet';

/** A picture file at the root of public/ (never a page or an API path). */
const PUBLIC_PICTURE = /^\/[^/]+\.(jpe?g|png|webp)$/i;

// Public on purpose: the sign-in doors (/owner/login is unlisted and matched exactly; /ops/login is the staff door under the
// INDFURN Team app's name), the pre-login greeting, the passkey
// sign-in endpoints (they verify a signed WebAuthn assertion themselves) and /id/<token> = /I/<TOKEN> (public ID card). Everything else needs a session;
// /admin/* and /team/* also need the right role or flag. (The dev-only local Supabase proxy never reaches middleware: see `config`.)
// /auth/device-check signs out a session the device lock refused; /api/devices/pair checks a one-time code itself (029).
// The dealer door, invite link and activation check their own codes and the registered phone (030).
// /api/cron/sla is called by the scheduler and checks its own bearer secret (CRON_SECRET, fail closed) (047).
// /api/mcp answers AI assistants and checks its own bearer key on every request (066, fail closed): exact address, no cookie is read.
// /api/ai/oauth/token takes a one-time code from ChatGPT and /api/ai/photo/* a sealed one-hour photo address (067): each checks itself.
// /dealer/legal/* is the partner contract text only (no session, no database), read before the first sign-in too.
const PUBLIC_PATHS = ['/login', '/owner/login', '/ops/login', '/api/auth/employee-lookup', '/api/webauthn/login/', '/api/id-card/event', '/id/', '/I/', '/auth/device-check', '/api/devices/pair', '/api/cron/sla', '/api/mcp', '/api/ai/oauth/token', '/api/ai/photo/', '/dealer/login', '/dealer/join/', '/dealer/activate', '/dealer/legal/'];

/** What ChatGPT reads before a person signs in (067): addresses only, no data. */
const AI_SIGN_IN_DOCUMENTS = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server'];

/**
 * Installable-app files a browser fetches without the session (they hold no data: names, colours, icons, a static offline page and
 * the service worker that caches only static files). Most never reach middleware (see `config.matcher`); listed here too so a
 * matcher change cannot turn them into a /login redirect. The owner manifest is reached only from the owner door's own HTML.
 */
const PUBLIC_APP_FILES = ['/manifest.webmanifest', '/owner/manifest.webmanifest', '/ops/manifest.webmanifest', '/dealer/manifest.webmanifest', '/sw.js', '/offline.html', '/favicon.ico', '/icon.png', '/apple-icon.png', '/apple-touch-icon.png', '/icons/', '/id-card/', '/brands/'];

/**
 * Role / flag gates, checked here as well as in the server layouts, pages and actions (defence in depth). First match wins, so
 * the narrower prefixes come before /admin: a catalogue editor (manage_products, never Digital Marketing: SQL
 * ceiling) opens products, bulk import, Home banners and QR stickers; media rights open products, banners, QR stickers and
 * staff photos; every other /admin page (staff, leads, settings, anything added later) stays the owner's. Layouts also check manage_team for /team.
 */
type Gate = {
  prefix: string;
  roles: readonly string[];
  permission?: readonly Permission[];
  /** Strict role + permission conjunction (e.g. only `manager` holding `manage_products`, never `sales_staff`). */
  rolePermission?: { roles: readonly string[]; permission: readonly Permission[] };
};
const ROLE_GATES: Gate[] = [
  // Promotions & live stock workspace: Owner or Managers holding manage_products ONLY (strictly blocked for sales, marketing, ops, dealers).
  { prefix: '/admin/promotions', roles: ['super_admin'], rolePermission: { roles: ['manager'], permission: ['manage_products'] } },
  // Bulk import / update admits media rights too (051): a Manager writes directly, Digital Marketing sends drafts and change
  // requests that a Manager approves (039). The page and every action check the flags again.
  { prefix: '/admin/products/import', roles: ['super_admin'], permission: MEDIA_ACCESS },
  // The made-to-order shade library (057). Before '/admin/products': the first matching prefix wins.
  { prefix: '/admin/products/shades', roles: ['super_admin'], permission: ['manage_products'] },
  { prefix: '/admin/products', roles: ['super_admin'], permission: MEDIA_ACCESS },
  { prefix: '/admin/qr-studio', roles: ['super_admin'], permission: MEDIA_ACCESS },
  // Staff portraits and card details (023): anyone with media rights, and the owner. Every other /admin/* page below stays the owner's.
  { prefix: '/admin/staff-media', roles: ['super_admin'], permission: MEDIA_ACCESS },
  // Dealer approvals (030): the owner and managers; the page also requires manage_customers for a manager.
  { prefix: '/admin/dealers', roles: ['super_admin', 'manager'] },
  // Expo Scoreboard and the B2B price audit log (026): the owner only.
  { prefix: '/admin/scoreboard', roles: ['super_admin'] },
  { prefix: '/admin', roles: ['super_admin'] },
  { prefix: '/team', roles: ['super_admin', 'manager'] },
  // What dealers are saving (059): the owner and anyone who handles customers. The page and the function check again.
  { prefix: '/demand', roles: ['super_admin'], permission: ['manage_customers'] },
  // AI assistant access (067): the owner, managers and the warehouse desk. The pages, the actions and Postgres check again.
  { prefix: '/account/ai-access', roles: ['super_admin', 'manager'], permission: ['ops_warehouse'] },
  // INDFURN Team app (045). Its door and manifest are public and never reach the gate.
  { prefix: '/ops', roles: ['super_admin', 'ops_staff'] },
];

/** The public ID card: /id/<token>, and /I/<TOKEN> as printed in the QR. Every rule for one is a rule for the other. */
const isPublicCardPath = (pathname: string) => pathname.startsWith('/id/') || pathname.startsWith('/I/');

function gateFor(pathname: string) {
  return ROLE_GATES.find((g) => pathname === g.prefix || pathname.startsWith(`${g.prefix}/`));
}

/**
 * Redirect to a path on the address the BROWSER used. Next builds request.nextUrl from the address it listens on, which behind a
 * tunnel or proxy is http://localhost:3000 and not https://<tunnel>; a redirect built from it would send the phone to localhost.
 * (Middleware cannot return a relative Location: Next requires an absolute URL there.) Falls back to nextUrl when no proxy headers.
 */
function redirectTo(request: NextRequest, target: string) {
  const host = forwarded(request, 'x-forwarded-host') || request.headers.get('host') || request.nextUrl.host;
  return NextResponse.redirect(new URL(target, `${protocolOf(request)}://${host}`));
}

/** x-forwarded-* is believed only when a proxy we run sets it (TRUSTED_PROXY_HOPS, default 1; 0 = no proxy). */
function forwarded(request: NextRequest, name: 'x-forwarded-host' | 'x-forwarded-proto') {
  return Number(process.env.TRUSTED_PROXY_HOPS ?? '1') > 0 ? request.headers.get(name)?.split(',')[0].trim() : undefined;
}

function protocolOf(request: NextRequest) {
  return forwarded(request, 'x-forwarded-proto') || request.nextUrl.protocol.replace(':', '');
}

function isPublic(pathname: string) {
  return [...PUBLIC_PATHS, ...PUBLIC_APP_FILES].some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p));
}

/**
 * Refreshes the Supabase session cookie on every request and sends signed-out users to /login (never to the owner door,
 * whatever they asked for). This covers /p/<SKU>: a phone camera scanning a sticker never sees product data.
 * /admin/* (owner; products and QR stickers also catalogue editors) and /team/* (owner, managers) are gated here; everything else is checked in layouts/actions
 * (requireRole / requirePermission / authorize*) and in Postgres RLS.
 */
export async function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy({
    nonce,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    isDev: process.env.NODE_ENV !== 'production',
    https: protocolOf(request) === 'https',
  });
  request.headers.set('x-nonce', nonce);
  // The root layout drops every trace of the app (manifest, install prompt, service worker) on a public ID card.
  const publicCard = isPublicCardPath(request.nextUrl.pathname);
  if (publicCard) request.headers.set('x-public-card', '1');
  else request.headers.delete('x-public-card');
  request.headers.set('content-security-policy', csp);
  // A dealer who scans a sticker lands on the staff address /p/<SKU>; the staff layout needs it to send them to their own
  // page (030/031). Set here only, so a client cannot supply it.
  if (request.nextUrl.pathname.startsWith('/p/')) request.headers.set('x-sku-path', request.nextUrl.pathname);
  else request.headers.delete('x-sku-path');
  const response = await handle(request);
  if (publicCard) response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  response.headers.set(process.env.CSP_REPORT_ONLY === 'true' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy', csp);
  return response;
}

async function handle(request: NextRequest): Promise<NextResponse> {
  // A public ID card never reads or refreshes a session.
  if (isPublicCardPath(request.nextUrl.pathname)) {
    const limit = rateLimit(`id-card:${clientIp(request.headers)}`, 30, 60_000);
    if (!limit.ok) {
      return new NextResponse('Too many attempts. Please wait a minute.', {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSec), 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    const card = NextResponse.next({ request });
    card.headers.set('Cache-Control', 'private, no-store');
    return card;
  }
  // AI assistants (066): the route refuses everything without a valid key. A browser session is neither read nor refreshed here.
  if (request.nextUrl.pathname === '/api/mcp' || request.nextUrl.pathname === '/api/ai/oauth/token') {
    const mcp = NextResponse.next({ request });
    mcp.headers.set('Cache-Control', 'private, no-store');
    mcp.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return mcp;
  }
  // The sealed photo address and the two sign-in documents (067) set their own headers. Any other /.well-known address is simply not here.
  if (request.nextUrl.pathname.startsWith('/api/ai/photo/') || AI_SIGN_IN_DOCUMENTS.includes(request.nextUrl.pathname)) return NextResponse.next({ request });
  if (request.nextUrl.pathname.startsWith('/.well-known/')) return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  // A paired showroom tablet never sees the owner door or its installable app, whoever is signed in on it. Besides the role gate
  // below this is the one database read middleware makes, and only on these two paths. A POST goes on to the sign-in action, which refuses with words.
  const path = request.nextUrl.pathname;
  // The INDFURN Team manifest is refused there too (the Team door itself stays open).
  const manifest = path === OWNER_MANIFEST_PATH || path === OPS_MANIFEST_PATH;
  if ((path === OWNER_LOGIN_PATH && (request.method === 'GET' || request.method === 'HEAD')) || manifest) {
    const tablet = await sharedTabletState(request.cookies.get(DEVICE_COOKIE)?.value);
    // Cannot tell: the manifest fails closed (a browser simply asks again later), the page is left to its own check.
    if (manifest && tablet !== false) return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
    // Let allowed manifests pass straight to their route handlers without refreshing auth or forcing `private, no-store`.
    if (manifest) return NextResponse.next({ request });
    if (path === OWNER_LOGIN_PATH && tablet) {
      const redirect = redirectTo(request, staffDoorInstead((name) => request.nextUrl.searchParams.get(name)));
      redirect.headers.set('Cache-Control', 'private, no-store');
      return redirect;
    }
  }
  if (path === '/dealer/manifest.webmanifest') return NextResponse.next({ request });
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    console.error('Supabase environment variables are missing. See .env.example.');
    return new NextResponse('The service is not configured. Contact technical support.', { status: 500 });
  }

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getClaims() refreshes an expiring session and verifies the token's signature here against the project's cached public
  // key (ES256), so most clicks cost no Auth round trip (a symmetric-key project falls back to asking Auth). A ban or a
  // sign-out elsewhere is caught by the page / action / route, which all call getUser() and read is_active.
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims.sub;

  const { pathname, search } = request.nextUrl;
  if (!userId && !isPublic(pathname)) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    // Dealers have their own door and no `next`: their app always opens at its Home.
    const dealerArea = pathname === '/dealer' || pathname.startsWith('/dealer/');
    const target = !dealerArea && pathname !== '/' ? safeNextPath(`${pathname}${search}`, '') : '';
    // A signed-out INDFURN Team app comes back to its own door.
    const door = pathname === '/ops' || pathname.startsWith('/ops/') ? OPS_LOGIN_PATH : STAFF_LOGIN_PATH;
    const redirect = redirectTo(request, dealerArea ? '/dealer/login' : target ? `${door}?next=${encodeURIComponent(target)}` : door);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  // Present mode: a screen facing a customer opens the catalogue, product pages and the search behind them, nothing else. The
  // signature is checked where it counts (getViewer, on the server); here the cookie can only close doors, so its shape, its
  // person (it names the user id it was made for) and its expiry are enough. Sign-in doors and pictures are public and skip this.
  const cookie = userId ? parsePresentCookie(request.cookies.get(PRESENT_COOKIE)?.value) : null;
  const presented = cookie && cookie.uid === userId ? cookie : null;
  if (presented && !isPublic(pathname) && !PUBLIC_PICTURE.test(pathname)) {
    // A Server Action is a POST to the page it was called from: allowed pages let it through, any other page refuses it as JSON.
    const answersJson = pathname.startsWith('/api/') || request.headers.has('next-action');
    if (presented.expiry <= Date.now() / 1000 && pathname !== PRESENT_EXPIRED_PATH) {
      // Fail closed: a presentation past its 4 hours ends the session (the handler signs out) instead of unlocking the staff screens.
      if (answersJson) return NextResponse.json({ error: 'The presentation has ended. Please sign in again.' }, { status: 401 });
      const redirect = redirectTo(request, PRESENT_EXPIRED_PATH);
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
    if (!presentAllows(pathname, presented.brand)) {
      if (answersJson) return NextResponse.json({ error: 'End the presentation to continue.' }, { status: 403 });
      const redirect = redirectTo(request, presentHomePath(presented.brand));
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }

  const gate = userId && !isPublic(pathname) ? gateFor(pathname) : undefined;
  if (gate) {
    const admits = (who: GateFacts | null) =>
      !!who &&
      (gate.roles.includes(who.role) ||
        !!gate.permission?.some((p) => who.flags[p]) ||
        Boolean(gate.rolePermission && gate.rolePermission.roles.includes(who.role) && gate.rolePermission.permission.some((p) => who.flags[p])));
    // An answer read for this very token in the last 30 s may open the door, never close it (gate-cache.ts): anything else is
    // read live here, and the page behind the door checks the session, the device and the rights live either way.
    const key = gateKey(auth);
    if (!admits(recallGate(key))) {
      const askedAt = Date.now();
      // Own row through my_profile() (034): permissions are not readable from the table itself.
      const { data: me } = await supabase.rpc('my_profile').select('role, department, permissions, is_active, approval_status').maybeSingle();
      // Effective flags: stored flags with the role / department ceilings applied (same rules as app.effective_permissions).
      const who: GateFacts | null =
        me && me.is_active === true && me.approval_status === 'APPROVED' ? { role: me.role, flags: effectivePermissions(me.role, me.department, me.permissions) } : null;
      if (!who || !admits(who)) {
        forgetGate(key);
        const redirect = redirectTo(request, '/?denied=1');
        response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
        return redirect;
      }
      rememberGate(key, who, askedAt);
    }
  }

  // Remember the browsed catalogue so search/category links keep it, but ONLY when nothing locks it. A presented screen, and any
  // screen with a customer visit open (the visit cookie is present; the server then reads the visit's own brand), never lets
  // `?brand=` rewrite the remembered brand.
  if (pathname === '/catalogue' && !presented && !request.cookies.has(VISIT_COOKIE)) {
    const brand = parseBrandView(request.nextUrl.searchParams.get('brand')); // also takes ?brand=vesla / wonderwud; stored as the enum value
    if (brand && request.cookies.get(BRAND_COOKIE)?.value !== brand) {
      response.cookies.set(BRAND_COOKIE, brand, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
    }
  }

  // The stock pictures in public/ are the same files for everyone signed in: the browser may keep them, a shared cache may not.
  response.headers.set('Cache-Control', PUBLIC_PICTURE.test(pathname) ? 'private, max-age=86400' : 'private, no-store');
  return response;
}

// api/local-supabase/* is the dev-only proxy to a local Supabase (a rewrite that exists only with a local URL). It carries its
// own bearer token, so middleware (a session refresh per proxied photo) is skipped there. Its body limit for claim videos is
// raised in next.config.ts. With a real Supabase the path is simply a 404. The app-install files (staff manifest, service worker,
// offline page, icons) skip middleware too; /owner/manifest.webmanifest goes through it and is let in by PUBLIC_APP_FILES.
// cursors/ holds the two desktop cursor images, which the sign-in doors need before there is a session.
// id-card/ holds the static pass hardware and company logos used on the public /id/* card and /account preview.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|manifest.webmanifest|sw.js|offline.html|apple-touch-icon.png|icons/|id-card/|brands/|cursors/|robots.txt|api/local-supabase/).*)'],
};
