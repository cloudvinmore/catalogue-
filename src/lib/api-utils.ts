import 'server-only';
import { NextResponse } from 'next/server';
import { authorizePermission } from '@/lib/auth/session';
import type { Permission } from '@/lib/auth/permissions';
import { OrderError } from '@/lib/orders';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import type { SessionProfile } from '@/lib/types';
import { authErrorStatus } from '@/lib/auth/messages';

export const noStore = { 'Cache-Control': 'private, no-store' };

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

/**
 * Money routes need create_orders (which implies view_mrp, so never Digital Marketing). Others get 403 (signed-out callers 401) before anything is read.
 * Also requires a JSON body, so a cross-site form post can never reach a mutation.
 */
export async function guardSalesRoute(
  req: Request,
  opts: { bucket: string; limit: number; windowMs?: number; needsJson?: boolean; permissions?: readonly Permission[] },
): Promise<{ ok: true; profile: SessionProfile } | { ok: false; res: NextResponse }> {
  const auth = await authorizePermission(opts.permissions ?? ['create_orders']);
  if (!auth.ok) return { ok: false, res: json({ ok: false, error: auth.error }, authErrorStatus(auth.error)) };
  if (opts.needsJson !== false && !(req.headers.get('content-type') ?? '').includes('application/json')) {
    return { ok: false, res: json({ ok: false, error: 'Unable to process this request. Please try again.' }, 415) };
  }
  if (!rateLimit(`${opts.bucket}:${auth.profile.id}:${clientIp(req.headers)}`, opts.limit, opts.windowMs ?? 60_000).ok) {
    return { ok: false, res: json({ ok: false, error: 'Too many attempts. Please wait a moment.' }, 429) };
  }
  return { ok: true, profile: auth.profile };
}

export function failure(e: unknown): NextResponse {
  if (e instanceof OrderError) return json({ ok: false, error: e.message }, e.status);
  console.error('[orders]', e);
  return json({ ok: false, error: 'Unable to complete the request. Please try again.' }, 500);
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
