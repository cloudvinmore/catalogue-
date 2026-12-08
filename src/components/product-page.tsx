import Link from 'next/link';
import { ArrowLeft, EyeOff } from 'lucide-react';
import { payloadAccess, type Viewer } from '@/lib/catalogue';
import { categoryHref, type ProductDetail } from '@/lib/catalogue-shared';
import { InterestTracker } from '@/components/interest-tracker';
import type { NegotiationData } from '@/components/negotiation-strip';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { ProductShowcase } from '@/components/product-showcase';
import { Alert } from '@/components/ui/card';
import { isMrpOnlySegment } from '@/lib/customer-shared';
import { getDiscountCaps } from '@/lib/discounts';
import { discountCapFor } from '@/lib/discounts-shared';
import { draftLinesFor } from '@/lib/orders';
import { guardPricePayload } from '@/lib/price-guard';
import { canAccess, canRequestStockCheck } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { specRows } from '@/lib/specs';

/** Shared body for /products/[id] and /p/[sku]. `detail` is already role-projected. */
/**
 * What the add-to-draft strip may show. Sales and owner only: warehouse gets nothing, not even a key.
 * Dealer price is offered only for a B2B customer while the screen is in B2B view; retail and architects are MRP-only.
 */
async function negotiationFor(viewer: Viewer, productId: string, returnTo: string): Promise<NegotiationData | undefined> {
  if (!viewer.priced || !canAccess(viewer.profile, 'create_orders')) return undefined;
  const c = viewer.customer;
  if (!c) return canAccess(viewer.profile, 'manage_customers') ? { state: 'needs_customer', returnTo } : { state: 'no_visit_rights' };
  const name = c.business_name || c.full_name;
  const mrpOnly = isMrpOnlySegment(c.segment);
  if (!mrpOnly && viewer.priceMode !== 'dealer') return { state: 'dealer_hidden', customerName: name };
  const [draft, caps] = await Promise.all([draftLinesFor(c.customerId, productId), getDiscountCaps()]);
  const cap = discountCapFor(viewer.profile, caps);
  const limit = cap === null ? null : { cap, managerMaxPct: caps.managerMaxPct, role: viewer.profile.role };
  return { state: 'ready', tier: mrpOnly ? 'MRP' : 'DP', customerName: name, productId, draftId: draft.draftId, itemCount: draft.itemCount, lines: draft.lines, limit };
}

export async function ProductPage({ viewer, detail, initialSku, returnTo }: { viewer: Viewer; detail: ProductDetail; initialSku: string | null; returnTo?: string }) {
  // 'admin' adds the Edit product button: the owner and catalogue editors (manage_products always comes with prices).
  const mode = !viewer.priced ? 'warehouse' : canAccess(viewer.profile, 'manage_products') ? 'admin' : 'sales';
  // Structured specs first in a fixed order (frame, legs / base, size, finish, weight, warranty), then custom details A to Z.
  // The same table for every role: specs never hold prices (the product form refuses them).
  const specs = specRows(detail.specs);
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
  const negotiation = await negotiationFor(viewer, detail.id, returnTo ?? `/products/${detail.id}`);
  const showPriceToggle = Boolean(viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8">
      <div className="flex items-center justify-between gap-3">
        <Link href="/catalogue" className="-my-2.5 -ml-1 inline-flex h-11 items-center gap-1.5 rounded-full pr-3 pl-1 text-xs font-medium text-muted transition-colors hover:text-ink">
          <ArrowLeft className="size-4" /> Catalogue
        </Link>
        {showPriceToggle && viewer.priceMode ? (
          <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
        ) : null}
      </div>

      {!detail.is_active ? (
        <Alert tone="error" className="flex items-center gap-2">
          <EyeOff className="size-4" /> Hidden from the catalogue. Only admins can see this product.
        </Alert>
      ) : null}

      {viewer.customer ? <InterestTracker productId={detail.id} visitId={viewer.customer.visitId} /> : null}
      <ProductShowcase
        product={showcase}
        initialSku={initialSku}
        mode={mode}
        canClaim={canOpen(viewer.profile, '/claims/new')}
        canAskStock={detail.is_active && canRequestStockCheck(viewer.profile)}
        {...(negotiation ? { negotiation } : {})}
      />

      <section className="grid gap-8 border-t border-line pt-8 md:grid-cols-2 md:gap-12">
        <div>
          <h2 id="specs-h" className={panelTitle}>
            Specifications
          </h2>
          <table aria-labelledby="specs-h" className="w-full text-sm">
            <tbody className="divide-y divide-line border-t border-line">
              <SpecRow label="Product code">
                <span className="tracking-[0.04em] tabular-nums">{detail.sku_code}</span>
              </SpecRow>
              {detail.pieces_per_set > 1 ? (
                <SpecRow label="Pieces per set">
                  <span className="tabular-nums">{detail.pieces_per_set}</span>
                </SpecRow>
              ) : null}
              {specs.map((s) => (
                <SpecRow key={s.key} label={s.label}>
                  {s.value}
                </SpecRow>
              ))}
            </tbody>
          </table>
          {detail.categories.length ? (
            <div className="mt-5 flex flex-wrap gap-2">
              {detail.categories.map((c) => (
                <Link key={c} href={categoryHref(c)} className="press hit-44 rounded-full bg-tint px-3.5 py-1.5 text-xs font-medium text-ink hover:bg-soft">
                  {c}
                </Link>
              ))}
            </div>
          ) : null}
        </div>

        {detail.description || detail.manufacturer_info ? (
          <div className="flex flex-col gap-6">
            {detail.description ? (
              <div>
                <h2 className={panelTitle}>About this product</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{detail.description}</p>
              </div>
            ) : null}
            {detail.manufacturer_info ? (
              <div>
                <h2 className={panelTitle}>Manufacturer</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{detail.manufacturer_info}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
      {/* Room for the sticky quote bar on phones and tablets (see NegotiationStrip). */}
      {negotiation?.state === 'ready' ? <div className="h-24 lg:h-4" aria-hidden /> : null}
    </div>
  );
}

const panelTitle = 'mb-3 font-display text-xl font-bold tracking-[-0.02em] text-ink';

/** Spec sheet row: tracked caption on the left, the value in the body face on the right, hairline between rows. */
function SpecRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <tr>
      <th scope="row" className="w-[44%] py-3 pr-4 text-left align-top text-xs font-medium text-muted">
        {label}
      </th>
      <td className="py-3 align-top break-words text-ink">{children}</td>
    </tr>
  );
}
