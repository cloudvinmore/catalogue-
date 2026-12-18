import { cookies } from 'next/headers';
import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { resolvePublicStaffCard } from '@/lib/staff-card';
import { extractScanMetadata, recordStaffCardScan } from '@/lib/staff-card-scans';

const NO_STORE = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
} as const;

const eventSchema = z.strictObject({
  token: z.string().regex(/^[0-9a-f]{48}$/i),
  event: z.enum(['CALL', 'WHATSAPP', 'VCARD', 'EMERGENCY_CALL', 'FLIP']),
});

/**
 * Public fire-and-forget endpoint for recording interaction events on an active staff pass
 * (`CALL`, `WHATSAPP`, `VCARD`, `EMERGENCY_CALL`, `FLIP`). Validated strictly server-side;
 * never delays dialing or navigation.
 */
export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  const limit = rateLimit(`id-card-event:${ip}`, 45, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests.' },
      { status: 429, headers: { ...NO_STORE, 'Retry-After': String(limit.retryAfterSec) } },
    );
  }

  let body: unknown = null;
  try {
    const raw = await req.text();
    if (raw.length > 512) {
      return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
  }

  const parsed = eventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
  }

  const meta = extractScanMetadata(req.headers, req.method);
  if (!meta) {
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }

  const token = parsed.data.token.toLowerCase();
  const eventType = parsed.data.event;
  const resolved = await resolvePublicStaffCard(token).catch(() => null);
  if (!resolved || !resolved.profileId) {
    return NextResponse.json({ ok: false }, { status: 404, headers: NO_STORE });
  }

  // Only active cards expose flip and action buttons.
  if (resolved.card.status !== 'ACTIVE') {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
  }
  if ((eventType === 'CALL' || eventType === 'WHATSAPP' || eventType === 'VCARD') && !resolved.card.phone) {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
  }
  if (eventType === 'EMERGENCY_CALL' && !resolved.card.emergencyPhone) {
    return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE });
  }

  const cookieList = (await cookies()).getAll().map(({ name, value }) => ({ name, value }));
  const profileId = resolved.profileId;
  after(async () => {
    await recordStaffCardScan({
      profileId,
      card: resolved.card,
      eventType,
      meta,
      cookieList,
    });
  });

  return new NextResponse(null, { status: 204, headers: NO_STORE });
}
