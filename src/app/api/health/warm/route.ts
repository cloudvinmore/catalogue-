import { clientIp, rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const empty = (status: 204 | 401) => new Response(null, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' } });

/**
 * Wakes the path every page takes (Supabase Auth and the database API) after a pause. The answer has no body, whoever asks:
 * what the calls return is thrown away. Middleware has already refused anyone without a verified session.
 *
 * Read only, on the person's own session. NOT `requireSession()` on purpose: its `my_device_status` stamps "last seen", and a
 * phone taken out of a pocket is not use of the app. These functions are STABLE and are sent as GET, which the database API
 * runs in a read-only transaction. No password, no attempt counter and no service role is involved.
 */
export async function GET(request: Request) {
  // Everyone behind one showroom address shares this. Past it the connection is awake anyway, so there is nothing left to do.
  if (!rateLimit(`warm:${clientIp(request.headers)}`, 12, 60_000).ok) return empty(204);
  try {
    const supabase = await createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return empty(401);
    // Side by side, as a page does: one call would wake only one of the connections the next page needs.
    const [{ data }] = await Promise.all([
      supabase.auth.getUser(),
      supabase.rpc('my_profile', {}, { get: true }).select('id'),
      supabase.rpc('my_permissions', {}, { get: true }),
      supabase.rpc('can_self_approve_dealers', {}, { get: true }),
    ]);
    return empty(data.user ? 204 : 401);
  } catch {
    return empty(204); // a wake-up that failed changes nothing: the next page asks for itself
  }
}
