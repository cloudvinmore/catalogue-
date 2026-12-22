import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionProfile } from '@/lib/auth/session';
import { isPushEndpoint } from '@/lib/notifications/shared';
import { deviceKeyHash } from '@/lib/notifications/subscriptions';
import { rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import { dbMessage } from '@/lib/db-messages';

export const dynamic = 'force-dynamic';

const Endpoint = z.string().max(1000).refine(isPushEndpoint, 'This browser’s notification service is not supported.');
const Subscribe = z.object({
  endpoint: Endpoint,
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_=-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_=-]{16,32}$/) }),
});

/** Staff and dealers alike: any usable session, on its own rows only. */
async function session() {
  const profile = await getSessionProfile();
  if (!profile || profile.mustChangePassword) return { ok: false as const, response: NextResponse.json({ error: 'Sign in again.' }, { status: 401 }) };
  if (!rateLimit(`push:${profile.id}`, 20, 60_000).ok) return { ok: false as const, response: NextResponse.json({ error: 'Too many requests. Wait a minute.' }, { status: 429 }) };
  return { ok: true as const, profile };
}

export async function POST(request: Request) {
  const auth = await session();
  if (!auth.ok) return auth.response;
  const parsed = Subscribe.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });

  const { endpoint, keys } = parsed.data;
  const { error } = await (await createClient()).rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
    p_user_agent: request.headers.get('user-agent'),
    p_device_hash: await deviceKeyHash(),
  });
  if (error) {
    const message = dbMessage(error, 'Unable to turn on notifications. Please try again.', 'push subscribe');
    return NextResponse.json({ error: message }, { status: error.code === '22023' ? 409 : 500 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const auth = await session();
  if (!auth.ok) return auth.response;
  const parsed = z.object({ endpoint: Endpoint }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { error } = await (await createClient()).from('push_subscriptions').delete().eq('profile_id', auth.profile.id).eq('endpoint', parsed.data.endpoint);
  if (error) return NextResponse.json({ error: 'Unable to turn off notifications. Please try again.' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
