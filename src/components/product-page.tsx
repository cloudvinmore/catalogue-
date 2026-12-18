import Link from 'next/link';
import { EyeOff } from 'lucide-react';
import { payloadAccess, type Viewer } from '@/lib/catalogue';
import { categoryHref, type ProductDetail } from '@/lib/catalogue-shared';
import { PageBackLink } from '@/components/page-back-link';
import { InterestTracker } from '@/components/interest-tracker';
import { RecordRecentView } from '@/components/recently-viewed';
import type { QuoteTarget } from '@/components/add-to-quote';
import { RefTag } from '@/components/dealer/ref-tag';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { ProductShowcase } from '@/components/product-showcase';
import { StaffWatermark } from '@/components/staff/watermark';
import { Alert } from '@/components/ui/card';
import { isMrpOnlySegment } from '@/lib/customer-shared';
import { draftLinesFor } from '@/lib/orders';
import { guardPricePayload } from '@/lib/price-guard';
import { canAccess } from '@/lib/auth/permissions';
import { isOutOfStock, specRows } from '@/lib/specs';

/**
 * Where "Add to quote" would write. Order handlers with a customer in session only: everyone else gets nothing, not even a
 * key. A B2B customer is quoted at dealer price, so the button waits for the B2B view; retail and architects are MRP.
 */
async function quoteTargetFor(viewer: Viewer, productId: string): Promise<QuoteTarget | undefined> {
  const c = viewer.customer;
  if (viewer.present || !c || !viewer.priced || !canAccess(viewer.profile, 'create_orders')) return undefined;
  if (!isMrpOnlySegment(c.segment) && viewer.priceMode !== 'dealer') return undefined;
  const draft = await draftLinesFor(c.customerId, productId);
  return { productId, draftId: draft.draftId, inDraft: draft.variantIds };
}

/** Shared body for /products/[id] and /p/[sku]. `detail` is already role-projected. */
export async function ProductPage({ viewer, detail, initialSku }: { viewer: Viewer; detail: ProductDetail; initialSku: string | null }) {
  // 'admin' adds the Edit product button: the owner and catalogue editors (manage_products always comes with prices).
  const presenting = viewer.present !== null; // facing a customer: no product code, price switch or edit button
  const mode = !viewer.priced ? 'warehouse' : !presenting && canAccess(viewer.profile, 'manage_products') ? 'admin' : 'sales';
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
  const quote = await quoteTargetFor(viewer, detail.id);
  // Everyone but the owner (Present mode included): `ref` is set by the catalogue read for exactly those logins.
  const ref = detail.ref ?? '';
  const marked = ref !== '';
  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8">
      <div className="flex items-center justify-between gap-3">
        <PageBackLink href="/catalogue" label="Catalogue" preferHistoryBack className="mb-0 self-center" />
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
      {presenting || !detail.is_active ? null : <RecordRecentView userId={viewer.profile.id} scope="staff" id={detail.id} sku={detail.sku_code} name={detail.name} brand={detail.brand} />}
      <ProductShowcase
        product={showcase}
        initialSku={initialSku}
        mode={mode}
        outOfStock={isOutOfStock(detail.specs.availability)}
        {...(quote ? { quote } : {})}
        {...(presenting ? { presenting } : {})}
        {...(marked
          ? {
              protectPhotos: true,
              photoMark: true,
              photoTag: <RefTag code={ref} />,
              // Beside the figure, when this screen shows one.
              ...(viewer.priced ? { priceRef: ref } : {}),
              // The full-screen photos sit in the browser's top layer, above the page's own mark: they carry their own.
              overlay: (
                <>
                  <StaffWatermark profile={viewer.profile} place="lightbox" />
                  {/* Above the thumbnail strip, so it never covers a control. */}
                  <div className="absolute inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] flex justify-center">
                    <RefTag code={ref} tone="scrim" />
                  </div>
                </>
              ),
            }
          : {})}
      />

      <section className="grid gap-8 border-t border-line pt-8 md:grid-cols-2 md:gap-12">
        <div>
          <h2 id="specs-h" className={panelTitle}>
            Specifications
          </h2>
          <table aria-labelledby="specs-h" className="w-full text-sm">
            <tbody className="divide-y divide-line border-t border-line">
              {presenting ? null : (
                <SpecRow label="Product code">
                  <span className="tracking-[0.04em] tabular-nums">{detail.sku_code}</span>
                </SpecRow>
              )}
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
                <h2 className={panelTitle}>About the manufacturer</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{detail.manufacturer_info}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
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
