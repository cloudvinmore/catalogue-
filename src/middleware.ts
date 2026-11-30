import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

// Public on purpose: both sign-in portals, the pre-login greeting, the passkey sign-in endpoints (they verify a signed
// WebAuthn assertion themselves), payment webhooks, and the dev-only local Supabase proxy (rewrite exists only when local).
// Every OTHER /admin/* route stays protected: /admin/login is matched exactly, never by prefix.
const PUBLIC_PATHS = ['/login', '/admin/login', '/api/auth/employee-lookup', '/api/webauthn/login/', '/api/webhooks/', '/api/local-supabase/'];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p));
}

/**
 * Refreshes the Supabase session cookie on every request and sends signed-out users to /login.
 * This covers /p/<SKU>: a phone camera scanning a sticker never sees product data.
 * Role checks happen in layouts/actions (requireRole / authorize) and in Postgres RLS.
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
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = pathname.startsWith('/admin') ? '/admin/login' : '/login';
    loginUrl.search = '';
    if (pathname !== '/') loginUrl.searchParams.set('next', pathname + search);
    const redirect = NextResponse.redirect(loginUrl);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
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
