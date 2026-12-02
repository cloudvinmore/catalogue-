import 'server-only';
import { NextResponse } from 'next/server';
import { getPresenting } from '@/lib/customer-session';
import { authorizePermission } from '@/lib/auth/session';
import { OrderError } from '@/lib/orders';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import type { SessionProfile } from '@/lib/types';

export const noStore = { 'Cache-Control': 'private, no-store' };

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

/**
 * Money routes need create_orders or verify_stock (both imply view_mrp, so never warehouse/production). Others get 403 (signed-out callers 401) before anything is read.
 * Also requires a JSON body, so a cross-site form post can never reach a mutation.
 */
export async function guardSalesRoute(
  req: Request,
  opts: { bucket: string; limit: number; windowMs?: number; needsJson?: boolean },
): Promise<{ ok: true; profile: SessionProfile } | { ok: false; res: NextResponse }> {
  const auth = await authorizePermission(['create_orders', 'verify_stock']);
  if (!auth.ok) return { ok: false, res: json({ ok: false, error: auth.error }, auth.error.includes('session') ? 401 : 403) };
  // The customer is holding the tablet: no order, document or payment action until staff exit customer view.
  if (await getPresenting(auth.profile.id)) return { ok: false, res: json({ ok: false, error: 'Exit customer view first.' }, 403) };
  if (opts.needsJson !== false && !(req.headers.get('content-type') ?? '').includes('application/json')) {
    return { ok: false, res: json({ ok: false, error: 'Send JSON.' }, 415) };
  }
  if (!rateLimit(`${opts.bucket}:${auth.profile.id}:${clientIp(req.headers)}`, opts.limit, opts.windowMs ?? 60_000).ok) {
    return { ok: false, res: json({ ok: false, error: 'Too many requests. Wait a moment.' }, 429) };
  }
  return { ok: true, profile: auth.profile };
}

export function failure(e: unknown): NextResponse {
  if (e instanceof OrderError) return json({ ok: false, error: e.message }, e.status);
  console.error('[orders]', e);
  return json({ ok: false, error: 'Something went wrong. Try again.' }, 500);
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
