import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isShowroomClosed } from '@/lib/auth/permissions';
import { readMyCard } from '@/lib/my-card';
import { authorizePermission } from '@/lib/auth/session';
import { getViewer, lockedBrands } from '@/lib/catalogue';
import { loadLookbookProducts } from '@/lib/lookbook';
import { LOOKBOOK_MAX_PRODUCTS } from '@/lib/lookbook-shared';
import { buildLookbookPdf } from '@/lib/pdf/lookbook-pdf';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { staffLoginRef } from '@/lib/staff-trace';
import { createClient } from '@/lib/supabase/server';
import { authErrorStatus } from '@/lib/auth/messages';

const noStore = { 'Cache-Control': 'private, no-store' };

const requestSchema = z.object({
  productIds: z
    .array(z.string().uuid('This product could not be found. Refresh the page and try again.'))
    .min(1, 'Select at least one product for the lookbook.')
    .max(LOOKBOOK_MAX_PRODUCTS, `Select at most ${LOOKBOOK_MAX_PRODUCTS} products per Lookbook.`),
  customerName: z.string().trim().max(100).optional(),
  customerLocation: z.string().trim().max(120).optional(), // printed on the cover only, not stored
  note: z.string().trim().max(300).optional(),
});

/**
 * Generates a strictly price-free, magazine-style INDFURN Furniture Lookbook PDF (1–12 products).
 * Requires `view_catalogue`; fetches only `products_public` + `product_variants_public` and passes `assertPriceFree`.
 */
export async function POST(req: Request) {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: authErrorStatus(auth.error), headers: noStore },
    );
  }

  // A lookbook is sent to a customer: not part of the Digital Marketing workspace.
  if (isShowroomClosed(auth.profile)) {
    return NextResponse.json({ ok: false, error: 'Your account is not allowed to do this.' }, { status: 403, headers: noStore });
  }

  if (!(req.headers.get('content-type') ?? '').includes('application/json')) {
    return NextResponse.json({ ok: false, error: 'Unable to process this request. Please try again.' }, { status: 415, headers: noStore });
  }

  const limit = rateLimit(`lookbook-pdf:${auth.profile.id}:${clientIp(req.headers)}`, 40, 60_000);
  if (!limit.ok) {
    return NextResponse.json({ ok: false, error: 'Too many PDF requests. Please wait a moment.' }, { status: 429, headers: noStore });
  }

  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Unable to process this request. Please try again.' },
      { status: 400, headers: noStore },
    );
  }

  const dedupedIds: string[] = [];
  for (const id of parsed.data.productIds) {
    if (!dedupedIds.includes(id)) dedupedIds.push(id);
  }

  const supabase = await createClient();
  const brands = lockedBrands(await getViewer()); // an open visit's catalogue: another brand's id is simply not found
  const [products, { data: callerProfile }, contactCard] = await Promise.all([
    loadLookbookProducts(dedupedIds, brands),
    supabase.rpc('my_profile').select('full_name, phone').maybeSingle(), // phone is a private column (034)
    // The closing "Save my contact" QR: the caller's own card through my_profile(); null for the owner (no public card).
    readMyCard(supabase, auth.profile),
  ]);

  if (products.length === 0) {
    return NextResponse.json({ ok: false, error: 'No active catalogue products matched that selection.' }, { status: 404, headers: noStore });
  }

  // Log first: the reference is printed on the PDF, so every PDF handed out has a row.
  const { data: logged, error: logError } = await supabase.rpc('log_lookbook_share', {
    p_product_ids: products.map((p) => p.id),
    p_customer: parsed.data.customerName ?? null,
    p_note: parsed.data.note ?? null,
  });
  const ref = (logged as { ref?: string } | null)?.ref;
  if (logError || !ref) {
    console.error('[lookbook] log', logError?.message);
    return NextResponse.json({ ok: false, error: 'Unable to number this lookbook. Please try again.' }, { status: 500, headers: noStore });
  }

  const staffName = (callerProfile?.full_name as string | null) ?? auth.profile.full_name;
  const { bytes, filename } = await buildLookbookPdf(products, {
    ref,
    preparedBy: staffName,
    customerName: parsed.data.customerName,
    customerLocation: parsed.data.customerLocation,
    note: parsed.data.note,
    salespersonName: staffName,
    salespersonPhone: (callerProfile?.phone as string | null) ?? null,
    contactCardUrl: contactCard?.url ?? null,
    contactOrganisation: contactCard?.organisation ?? null,
    contactPhoto: contactCard ? auth.profile.avatarUrl : null,
    // Everyone but the owner: the maker's login code in every footer, so a leaked PDF can be traced (the dealer route sets none).
    staffRef: staffLoginRef(auth.profile) ?? null,
  });

  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(bytes.length),
      ...noStore,
    },
  });
}
