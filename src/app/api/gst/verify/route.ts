import { NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { getGstProfile, GstProviderError } from '@/lib/gst/adapter';
import { gstinField } from '@/lib/validation/customer';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import type { GstVerifyResult } from '@/lib/gst/types';
import { authErrorStatus } from '@/lib/auth/messages';

const noStore = { 'Cache-Control': 'no-store' };
const Body = z.object({ gstin: gstinField, refresh: z.boolean().optional() });
const reply = (body: GstVerifyResult, status = 200) => NextResponse.json(body, { status, headers: noStore });

/**
 * GST health check for a GSTIN: sales/admin only, rate limited, 30-day Postgres cache (cached: true), provider or mock on a miss.
 * Never blocks saving a visitor: the UI treats any failure as "check later".
 */
export async function POST(req: Request) {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return reply({ ok: false, error: auth.error }, authErrorStatus(auth.error));

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, error: parsed.error.issues[0]?.message ?? 'Enter a valid GSTIN.' }, 400);
  const { gstin, refresh } = parsed.data;

  const ip = clientIp(req.headers);
  if (!rateLimit(`gst:${auth.profile.id}:${ip}`, 20, 60_000).ok) return reply({ ok: false, error: 'Too many checks. Wait a minute.' }, 429);
  if (refresh && !rateLimit(`gst-refresh:${auth.profile.id}`, 5, 60_000).ok) return reply({ ok: false, error: 'Too many refreshes. Wait a minute.' }, 429);

  try {
    const result = await getGstProfile(gstin, { refresh });
    return reply({ ok: true, ...result });
  } catch (e) {
    if (e instanceof GstProviderError) return reply({ ok: false, error: e.message }, 502);
    return reply({ ok: false, error: 'GST check is not available right now. You can still save the visitor.' }, 502);
  }
}
