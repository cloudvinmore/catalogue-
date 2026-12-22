import { NextResponse } from 'next/server';
import { z } from 'zod';
import { loadDealerLookbookProducts } from '@/lib/dealer/catalogue';
import { authorizeDealerViewer } from '@/lib/dealer/viewer';
import { LOOKBOOK_MAX_PRODUCTS } from '@/lib/lookbook-shared';
import { buildLookbookPdf } from '@/lib/pdf/lookbook-pdf';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';

const noStore = { 'Cache-Control': 'private, no-store' };

const requestSchema = z.object({
  productIds: z
    .array(z.string().uuid('This product could not be found. Refresh the page and try again.'))
    .min(1, 'Select at least one product for the lookbook.')
    .max(LOOKBOOK_MAX_PRODUCTS, `Select at most ${LOOKBOOK_MAX_PRODUCTS} products per lookbook.`),
  customerName: z.string().trim().max(100).optional(),
  customerLocation: z.string().trim().max(120).optional(), // printed on the cover only, not stored
  note: z.string().trim().max(300).optional(),
});

/**
 * A dealer's lookbook PDF: strictly price-free (dealer views, no price column, assertPriceFree), so it carries no watermark
 * or trace code: those belong to priced screens. Numbered through log_lookbook_share before it is built.
 */
export async function POST(req: Request) {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: noStore });

  if (!(req.headers.get('content-type') ?? '').includes('application/json')) {
    return NextResponse.json({ ok: false, error: 'Unable to process this request. Please try again.' }, { status: 415, headers: noStore });
  }
  if (!rateLimit(`dealer-lookbook:${auth.profileId}:${clientIp(req.headers)}`, 20, 60_000).ok) {
    return NextResponse.json({ ok: false, error: 'Too many PDF requests. Please wait a moment.' }, { status: 429, headers: noStore });
  }
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? 'Unable to process this request. Please try again.' }, { status: 400, headers: noStore });
  }

  const products = await loadDealerLookbookProducts(parsed.data.productIds);
  if (products.length === 0) {
    return NextResponse.json({ ok: false, error: 'These products are not in your collection.' }, { status: 404, headers: noStore });
  }

  const { data: logged, error: logError } = await (await createClient()).rpc('log_lookbook_share', {
    p_product_ids: products.map((p) => p.id),
    p_customer: parsed.data.customerName ?? null,
    p_note: parsed.data.note ?? null,
  });
  const ref = (logged as { ref?: string } | null)?.ref;
  if (logError || !ref) {
    console.error('[dealer lookbook] log', logError?.message);
    return NextResponse.json({ ok: false, error: 'Unable to number this lookbook. Please try again.' }, { status: 500, headers: noStore });
  }

  const { me, org } = auth.viewer.context;
  const { bytes, filename } = await buildLookbookPdf(products, {
    ref,
    preparedBy: `${me.full_name}, ${org.firm}`,
    customerName: parsed.data.customerName,
    customerLocation: parsed.data.customerLocation,
    note: parsed.data.note,
    salespersonName: null,
    salespersonPhone: null,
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
