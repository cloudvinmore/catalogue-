import Link from 'next/link';
import { EnquiryActions } from '@/components/dealer/enquiry-actions';
import { DealerWatermark } from '@/components/dealer/watermark';
import { PageBackLink } from '@/components/page-back-link';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { RefTag } from '@/components/dealer/ref-tag';
import { ProductShowcase } from '@/components/product-showcase';
import { RecordRecentView } from '@/components/recently-viewed';
import { getSessionProfile } from '@/lib/auth/session';
import type { DealerProduct } from '@/lib/dealer/catalogue';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { dealerProductRef } from '@/lib/dealer/trace-code';
import type { DealerViewer } from '@/lib/dealer/viewer';
import { isOutOfStock, specRows } from '@/lib/specs';

/** Shared body of /dealer/products/[id] and /dealer/p/[sku]. `product` is already projected for this login. */
export async function DealerProductView({ viewer, product, initialSku }: { viewer: DealerViewer; product: DealerProduct; initialSku: string | null }) {
  const { me, org, salesperson } = viewer.context;
  const phone = salesperson?.phone ?? null;
  const specs = specRows(product.specs);
  // This login's reference for this product: on the photo, on the full-screen photos and, when there is one, beside the price.
  const ref = dealerProductRef(me.code, product.id);
  const [complaintsOpen, profile] = await Promise.all([dealerComplaintsOpen(), getSessionProfile()]);

  return (
    <div className="flex flex-col gap-8">
      <DealerWatermark viewer={viewer} />
      {profile ? <RecordRecentView userId={profile.id} scope="dealer" id={product.id} sku={product.sku_code} name={product.name} brand={product.brand} /> : null}
      <div className="flex items-center justify-between gap-3">
        <PageBackLink href="/dealer/catalogue" label="Catalogue" preferHistoryBack className="mb-0 self-center" />
        {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
      </div>

      <ProductShowcase
        product={{
          id: product.id,
          sku_code: product.sku_code,
          name: product.name,
          brand: product.brand,
          sub_brand: product.sub_brand,
          pieces_per_set: product.pieces_per_set,
          variants: product.variants,
        }}
        initialSku={initialSku}
        mode="sales"
        outOfStock={isOutOfStock(product.specs.availability)}
        protectPhotos
        priceNote={viewer.showPrices ? { traceRef: ref, firm: org.firm } : undefined}
        photoTag={<RefTag code={ref} />}
        overlay={
          <>
            <DealerWatermark viewer={viewer} place="lightbox" />
            {/* Above the thumbnail strip, so it never covers a control. */}
            <div className="absolute inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] flex justify-center">
              <RefTag code={ref} tone="scrim" />
            </div>
          </>
        }
        actions={
          <EnquiryActions
            product={{ id: product.id, sku_code: product.sku_code, name: product.name, variants: product.variants.map((v) => ({ id: v.id, variant_sku: v.variant_sku, color_name: v.color_name, image: v.images[0] ?? null })) }}
            initialSku={initialSku}
            sender={{ firm: org.firm, name: me.full_name, code: me.code }}
            salespersonPhone={phone}
            toOwner={me.role !== 'dealer_owner'}
          />
        }
      />

      {complaintsOpen ? (
        <p className="-mt-3 text-sm text-muted">
          Something wrong with this product?{' '}
          <Link href={`/dealer/complaints/new?product=${product.id}`} className="inline-flex min-h-11 items-center font-semibold text-primary">
            New complaint
          </Link>
        </p>
      ) : null}

      <section className="grid gap-8 border-t border-line pt-8 md:grid-cols-2 md:gap-12">
        <div>
          <h2 id="specs-h" className={panelTitle}>
            Specifications
          </h2>
          <table aria-labelledby="specs-h" className="w-full text-sm">
            <tbody className="divide-y divide-line border-t border-line">
              {[
                { key: 'code', label: 'Product code', value: product.sku_code },
                ...(product.pieces_per_set > 1 ? [{ key: 'set', label: 'Pieces per set', value: String(product.pieces_per_set) }] : []),
                ...specs,
              ].map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="w-[44%] py-3 pr-4 text-left align-top text-xs font-medium text-muted">
                    {row.label}
                  </th>
                  <td className="py-3 align-top break-words text-ink">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {product.description || product.manufacturer_info ? (
          <div className="flex flex-col gap-6">
            {product.description ? (
              <div>
                <h2 className={panelTitle}>About this product</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{product.description}</p>
              </div>
            ) : null}
            {product.manufacturer_info ? (
              <div>
                <h2 className={panelTitle}>About the manufacturer</h2>
                <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{product.manufacturer_info}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

const panelTitle = 'mb-3 font-display text-xl font-bold tracking-[-0.02em] text-ink';
