import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { safeNextPath } from '@/lib/utils';

// Public on purpose: both sign-in doors (/owner/login is unlisted and matched exactly), the pre-login greeting, the passkey
// sign-in endpoints (they verify a signed WebAuthn assertion themselves), payment webhooks, and the dev-only local Supabase
// proxy (rewrite exists only when local). Everything else needs a session; /admin/* and /team/* also need the right role.
const PUBLIC_PATHS = ['/login', '/owner/login', '/api/auth/employee-lookup', '/api/webauthn/login/', '/api/webhooks/', '/api/local-supabase/'];

/** Role gates checked here as well as in the server layouts (defence in depth; layouts also check the manage_team flag). */
const ROLE_GATES: { prefix: string; roles: readonly string[] }[] = [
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

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p));
}

/**
 * Refreshes the Supabase session cookie on every request and sends signed-out users to /login (never to the owner door,
 * whatever they asked for). This covers /p/<SKU>: a phone camera scanning a sticker never sees product data.
 * /admin/* (owner) and /team/* (owner, managers) are role-gated here; everything else is checked in layouts/actions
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

  const gate = user ? gateFor(pathname) : undefined;
  if (gate) {
    const { data: me } = await supabase.from('profiles').select('role, is_active, approval_status').eq('id', user!.id).maybeSingle();
    const allowed = !!me && me.is_active && me.approval_status === 'APPROVED' && gate.roles.includes(me.role);
    if (!allowed) {
      const redirect = redirectTo(request, '/?denied=1');
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }

  // Remember the presented brand pool so search/category links keep it (M4 sets it per customer).
  if (pathname === '/catalogue') {
    const brand = request.nextUrl.searchParams.get('brand')?.toUpperCase();
    if (brand && ['WESTLA', 'WONDERWOOD', 'BOTH', 'GENERAL'].includes(brand) && request.cookies.get('indfurn_brand')?.value !== brand) {
      response.cookies.set('indfurn_brand', brand, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
    }
  }

  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|robots.txt).*)'],
};
