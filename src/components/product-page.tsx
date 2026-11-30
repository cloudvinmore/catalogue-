import Link from 'next/link';
import { ArrowLeft, EyeOff } from 'lucide-react';
import { payloadAccess, type Viewer } from '@/lib/catalogue';
import type { ProductDetail } from '@/lib/catalogue-shared';
import { categoryHref } from '@/components/category-chips';
import { InterestTracker } from '@/components/interest-tracker';
import type { NegotiationData } from '@/components/negotiation-strip';
import { ProductShowcase } from '@/components/product-showcase';
import { Alert } from '@/components/ui/card';
import { isMrpOnlySegment } from '@/lib/customer-shared';
import { draftLinesFor } from '@/lib/orders';
import { guardPricePayload } from '@/lib/price-guard';
import { canAccess } from '@/lib/auth/permissions';

/** Shared body for /products/[id] and /p/[sku]. `detail` is already role-projected. */
/**
 * What the add-to-draft strip may show. Sales and owner only: warehouse gets nothing, not even a key.
 * Dealer price is offered only for a B2B customer while the screen is in Dealer view; retail and architects are MRP-only.
 */
async function negotiationFor(viewer: Viewer, productId: string): Promise<NegotiationData | undefined> {
  if (!viewer.priced || !canAccess(viewer.profile, 'create_orders')) return undefined;
  const c = viewer.customer;
  if (!c) return { state: 'needs_customer' };
  const name = c.business_name || c.full_name;
  const mrpOnly = isMrpOnlySegment(c.segment);
  if (!mrpOnly && viewer.priceMode !== 'dealer') return { state: 'dealer_hidden', customerName: name };
  const draft = await draftLinesFor(c.customerId, productId);
  return { state: 'ready', tier: mrpOnly ? 'MRP' : 'DP', customerName: name, productId, draftId: draft.draftId, itemCount: draft.itemCount, lines: draft.lines };
}

export async function ProductPage({ viewer, detail, initialSku }: { viewer: Viewer; detail: ProductDetail; initialSku: string | null }) {
  const mode = !viewer.priced ? 'warehouse' : viewer.profile.role === 'super_admin' ? 'admin' : 'sales';
  const specs = Object.entries(detail.specs);
  const showcaseProps = {
    id: detail.id,
    sku_code: detail.sku_code,
    name: detail.name,
    brand: detail.brand,
    sub_brand: detail.sub_brand,
    variants: detail.variants,
    pieces_per_set: detail.pieces_per_set,
    // Spread only when present: an `undefined` key is still serialized into the RSC payload.
    ...(detail.gst_rate != null ? { gst_rate: detail.gst_rate } : {}),
  };
  // Last check at the client boundary: price-free viewers get no price key at all, MRP-only viewers no DP key.
  const showcase = guardPricePayload(showcaseProps, payloadAccess(viewer), 'showcase');
  const negotiation = await negotiationFor(viewer, detail.id);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Link href="/catalogue" className="inline-flex items-center gap-1.5 self-start rounded-full py-1 pr-3 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Catalogue
      </Link>

      {!detail.is_active ? (
        <Alert tone="error" className="flex items-center gap-2">
          <EyeOff className="size-4" /> Hidden from the catalogue. Only admins can see this product.
        </Alert>
      ) : null}

      {viewer.customer ? <InterestTracker productId={detail.id} visitId={viewer.customer.visitId} /> : null}
      <ProductShowcase product={showcase} initialSku={initialSku} mode={mode} {...(negotiation ? { negotiation } : {})} />

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-line bg-surface p-5">
          <h2 className="mb-3 text-base font-semibold">Details</h2>
          <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Product code</dt>
            <dd className="font-mono">{detail.sku_code}</dd>
            {detail.pieces_per_set > 1 ? (
              <>
                <dt className="text-muted">Pieces per set</dt>
                <dd>{detail.pieces_per_set}</dd>
              </>
            ) : null}
            {specs.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted capitalize">{k.replace(/_/g, ' ')}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {detail.categories.length ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {detail.categories.map((c) => (
                <Link key={c} href={categoryHref(c)} className="rounded-full border border-line px-3.5 py-1.5 text-sm font-medium hover:border-ink">
                  {c}
                </Link>
              ))}
            </div>
          ) : null}
        </div>

        {detail.description || detail.manufacturer_info ? (
          <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
            {detail.description ? (
              <div>
                <h2 className="mb-1 text-base font-semibold">About this product</h2>
                <p className="text-sm leading-relaxed whitespace-pre-line">{detail.description}</p>
              </div>
            ) : null}
            {detail.manufacturer_info ? (
              <div>
                <h2 className="mb-1 text-base font-semibold">Manufacturer</h2>
                <p className="text-sm leading-relaxed whitespace-pre-line">{detail.manufacturer_info}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
