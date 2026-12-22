import { NextResponse } from 'next/server';
import { z } from 'zod';
import { hashDeviceKey, mintDeviceKey } from '@/lib/device/device-key';
import { readDeviceKey, setDeviceCookie } from '@/lib/device/lock';
import { hashPairingCode, normalizePairingCode } from '@/lib/device/pairing';
import { summarizeUserAgent } from '@/lib/device/ua';
import { clientIp, rateLimit, rateLimitPeek, recordHit } from '@/lib/rate-limit';
import { createAdminClient } from '@/lib/supabase/admin';

const noStore = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });
const BAD_CODE = 'This code is no longer valid. Contact the owner for a new one.';
const FAILED = 'Unable to set up this tablet. Please try again with a new code.';

const Body = z.object({ code: z.string().min(1).max(32), deviceHint: z.string().max(120).optional() });
const PAIR_WINDOW_MS = 10 * 60_000;
const PAIR_ALL = 'pair:all-failures';

/**
 * Public on purpose: the tablet has no session yet. The authority is the owner's one-time code (10 minutes, single use),
 * sent in the body. It marks THIS browser as a shared showroom tablet; it signs nobody in.
 */
export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  // Per address (every attempt), and a ceiling across all addresses that counts WRONG codes only, so nobody can use it up
  // to stop the owner pairing a tablet (SEC-09). Guessing the 8-character code inside 10 minutes is hopeless either way.
  if (!rateLimit(`pair:${ip}`, 8, PAIR_WINDOW_MS).ok || !rateLimitPeek(PAIR_ALL, 60, PAIR_WINDOW_MS).ok) {
    return json({ ok: false, error: 'Too many attempts. Please wait a few minutes.' }, 429);
  }
  // A cross-site form cannot send JSON.
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json({ ok: false, error: 'Unable to process this request. Please try again.' }, 415);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    recordHit(PAIR_ALL);
    return json({ ok: false, error: BAD_CODE }, 400);
  }
  const code = normalizePairingCode(parsed.data.code);
  if (!code) {
    recordHit(PAIR_ALL);
    return json({ ok: false, error: BAD_CODE }, 400);
  }

  const admin = createAdminClient();
  const now = new Date().toISOString();
  // One atomic update claims the code, so two tablets can never use the same one.
  const { data: claimed, error: claimError } = await admin
    .from('device_pairing_codes')
    .update({ used_at: now })
    .eq('code_hash', hashPairingCode(code))
    .is('used_at', null)
    .gt('expires_at', now)
    .select('label, created_by')
    .maybeSingle();
  if (claimError) {
    console.error('[device] pairing', claimError.message);
    return json({ ok: false, error: FAILED }, 500);
  }
  if (!claimed) {
    recordHit(PAIR_ALL);
    return json({ ok: false, error: BAD_CODE }, 400);
  }

  let key = await readDeviceKey();
  if (key) {
    const { data: existing } = await admin.from('staff_devices').select('id').eq('key_hash', hashDeviceKey(key)).maybeSingle();
    if (existing) {
      // This browser was already bound (often: the first person to sign in on the tablet). The owner's code releases it.
      await admin.from('auth_device_sessions').delete().eq('device_id', existing.id);
      await admin.from('staff_devices').update({ revoked_at: now }).eq('id', existing.id).is('revoked_at', null);
      key = null;
    }
  }
  key ??= mintDeviceKey();

  const { error } = await admin.from('staff_devices').insert({
    kind: 'shared',
    key_hash: hashDeviceKey(key),
    label: claimed.label,
    ua_summary: summarizeUserAgent(req.headers.get('user-agent'), parsed.data.deviceHint),
    created_by: claimed.created_by,
  });
  if (error) {
    console.error('[device] pairing', error.message);
    return json({ ok: false, error: FAILED }, 500);
  }
  await setDeviceCookie(key);
  return json({ ok: true, label: claimed.label });
}
