import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { effectivePermissions, type Permission } from '@/lib/auth/permissions';
import { BRAND_COOKIE, parseBrandView } from '@/lib/catalogue-shared';
import { safeNextPath } from '@/lib/utils';

// Same name as PRESENT_COOKIE in src/lib/present-cookie.ts (that module needs node:crypto, which middleware does not have).
const PRESENT_COOKIE = 'indfurn_present';

// Public on purpose: both sign-in doors (/owner/login is unlisted and matched exactly), the pre-login greeting, the passkey
// sign-in endpoints (they verify a signed WebAuthn assertion themselves) and payment webhooks. Everything else needs a session;
// /admin/* and /team/* also need the right role or flag. (The dev-only local Supabase proxy never reaches middleware: see `config`.)
const PUBLIC_PATHS = ['/login', '/owner/login', '/api/auth/employee-lookup', '/api/webauthn/login/', '/api/webhooks/'];

/**
 * Installable-app files a browser fetches without the session (they hold no data: names, colours, icons, a static offline page and
 * the service worker that caches only static files). Most never reach middleware (see `config.matcher`); listed here too so a
 * matcher change cannot turn them into a /login redirect. The owner manifest is reached only from the owner door's own HTML.
 */
const PUBLIC_APP_FILES = ['/manifest.webmanifest', '/owner/manifest.webmanifest', '/sw.js', '/offline.html', '/icon.svg', '/favicon.ico', '/apple-touch-icon.png', '/icons/'];

/**
 * Role / flag gates, checked here as well as in the server layouts, pages and actions (defence in depth). First match wins, so
 * the two catalogue prefixes come before /admin: a catalogue editor (manage_products, never warehouse or production: SQL
 * ceiling) opens products, bulk import, Home banners and QR stickers, and every other /admin page (staff, leads, claims,
 * settings, anything added later) stays the owner's. Layouts also check the manage_team flag for /team.
 */
type Gate = { prefix: string; roles: readonly string[]; permission?: Permission };
const ROLE_GATES: Gate[] = [
  { prefix: '/admin/products', roles: ['super_admin'], permission: 'manage_products' },
  { prefix: '/admin/qr-studio', roles: ['super_admin'], permission: 'manage_products' },
  { prefix: '/admin', roles: ['super_admin'] },
  { prefix: '/team', roles: ['super_admin', 'manager'] },
];

function gateFor(pathname: string) {
  return ROLE_GATES.find((g) => pathname === g.prefix || pathname.startsWith(`${g.prefix}/`));
}

/**
 * Redirect to a path on the address the BROWSER used. Next builds request.nextUrl from the address it listens on, which behind a
 * tunnel or proxy is http://localhost:3000 and not https://<tunnel>; a redirect built from it would send the phone to localhost.
 * (Middleware cannot return a relative Location: Next requires an absolute URL there.) Falls back to nextUrl when no proxy headers.
 */
function redirectTo(request: NextRequest, target: string) {
  const h = request.headers;
  const host = h.get('x-forwarded-host')?.split(',')[0].trim() || h.get('host') || request.nextUrl.host;
  const proto = h.get('x-forwarded-proto')?.split(',')[0].trim() || request.nextUrl.protocol.replace(':', '');
  return NextResponse.redirect(new URL(target, `${proto}://${host}`));
}

/** What a customer holding the tablet (customer view) may reach. */
function allowedWhilePresenting(pathname: string) {
  return ['/catalogue', '/products', '/p', '/api/search'].some((p) => pathname === p || pathname.startsWith(`${p}/`)) || isPublic(pathname);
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
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return new NextResponse('Supabase environment variables are missing. See .env.example.', { status: 500 });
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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  if (!user && !isPublic(pathname)) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const target = pathname !== '/' ? safeNextPath(`${pathname}${search}`, '') : '';
    const redirect = redirectTo(request, target ? `/login?next=${encodeURIComponent(target)}` : '/login');
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  // Customer view. Presence of the cookie is enough because it can only RESTRICT (the PIN signature is checked server-side).
  // A cookie left by another account is dropped, so it never traps the next person on a shared tablet.
  const present = user ? request.cookies.get(PRESENT_COOKIE)?.value : undefined;
  if (present && present.split('.')[0] !== user!.id) {
    response.cookies.delete(PRESENT_COOKIE);
  } else if (present && !allowedWhilePresenting(pathname)) {
    if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Exit customer view first.' }, { status: 403 });
    const redirect = redirectTo(request, '/catalogue');
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }

  const gate = user ? gateFor(pathname) : undefined;
  if (gate) {
    const { data: me } = await supabase.from('profiles').select('role, department, permissions, is_active, approval_status').eq('id', user!.id).maybeSingle();
    // Effective flags: stored flags with the role / department ceilings applied (same rules as app.effective_permissions).
    const allowed =
      !!me &&
      me.is_active &&
      me.approval_status === 'APPROVED' &&
      (gate.roles.includes(me.role) || (!!gate.permission && effectivePermissions(me.role, me.department, me.permissions)[gate.permission]));
    if (!allowed) {
      const redirect = redirectTo(request, '/?denied=1');
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }

  // Remember the presented brand pool so search/category links keep it (M4 sets it per customer).
  if (pathname === '/catalogue') {
    const brand = parseBrandView(request.nextUrl.searchParams.get('brand')); // also takes ?brand=vesla / wonderwud; stored as the enum value
    if (brand && request.cookies.get(BRAND_COOKIE)?.value !== brand) {
      response.cookies.set(BRAND_COOKIE, brand, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
    }
  }

  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

// api/local-supabase/* is the dev-only proxy to a local Supabase (a rewrite that exists only with a local URL). It carries its
// own bearer token, so middleware (a session refresh per proxied photo) is skipped there. Its body limit for claim videos is
// raised in next.config.ts. With a real Supabase the path is simply a 404. The app-install files (staff manifest, service worker,
// offline page, icons) skip middleware too; /owner/manifest.webmanifest goes through it and is let in by PUBLIC_APP_FILES.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|sw.js|offline.html|apple-touch-icon.png|icons/|robots.txt|api/local-supabase/).*)'],
};
