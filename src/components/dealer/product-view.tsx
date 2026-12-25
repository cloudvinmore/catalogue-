import { Suspense } from 'react';
import { EnquiryActions } from '@/components/dealer/enquiry-actions';
import { DealerSimilarProducts } from '@/components/dealer/similar-products';
import { SimilarSkeleton } from '@/components/similar-strip';
import { DealerWatermark } from '@/components/dealer/watermark';
import { PageBackLink } from '@/components/page-back-link';
import { OpenAtTop } from '@/components/open-at-top';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { RefTag } from '@/components/dealer/ref-tag';
import { ProductShowcase } from '@/components/product-showcase';
import { ExtrasActions } from '@/components/product-extras';
import { ProductSpecsSection } from '@/components/product-specs-section';
import { RecordRecentView } from '@/components/recently-viewed';
import { getSessionProfile } from '@/lib/auth/session';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { DealerProduct } from '@/lib/dealer/catalogue';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { dealerProductRef } from '@/lib/dealer/trace-code';
import { recordProductView } from '@/lib/product-views';
import type { DealerViewer } from '@/lib/dealer/viewer';
import { MessageCircle, Phone } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { telHref } from '@/lib/complaints/shared';
import { whatsappLink } from '@/lib/money';
import { stockSummary } from '@/lib/specs';

/** Shared body of /dealer/products/[id] and /dealer/p/[sku]. `product` is already projected for this login. */
export async function DealerProductView({ viewer, product, initialSku }: { viewer: DealerViewer; product: DealerProduct; initialSku: string | null }) {
  const { me, org, salesperson } = viewer.context;
  const phone = salesperson?.phone ?? null;
  // This login's reference for this product: on the photo, on the full-screen photos and, when there is one, beside the price.
  const ref = dealerProductRef(me.code, product.id);
  // Out of stock (product or colour): viewing stays open; cart, enquiry and photo sharing are closed.
  const oosIds = product.outOfStockVariantIds ?? [];
  const oosSet = new Set(oosIds.map((id) => id.toLowerCase()));
  const soldOut = stockSummary({ availability: product.specs.availability, out_of_stock_variants: oosIds }, product.variants.map((v) => v.id)) === 'out_of_stock';
  const defaultSku =
    initialSku && product.variants.some((v) => v.variant_sku === initialSku)
      ? initialSku
      : (product.variants.find((v) => !oosSet.has(v.id.toLowerCase()))?.variant_sku ?? initialSku);
  const extras = product.extras;
  const hero = (product.variants.find((v) => v.is_hero && v.images.length) ?? product.variants.find((v) => v.images.length))?.images[0] ?? null;
  const [complaintsOpen, profile] = await Promise.all([dealerComplaintsOpen(), getSessionProfile()]);
  // An anonymous daily count (059), sent after the response.
  await recordProductView(product.id);

  return (
    <div className="flex flex-col gap-8">
      <OpenAtTop key={`top-${product.id}`} />
      <DealerWatermark viewer={viewer} />
      {profile ? <RecordRecentView userId={profile.id} scope="dealer" id={product.id} sku={product.sku_code} name={product.name} brand={product.brand} /> : null}
      {/* Phones: the row sits closer to the top bar and the photo, so the name, price, status and swatches fit above the fold. */}
      <div className="-mt-3 -mb-5 flex items-center justify-between gap-3 md:m-0">
        <PageBackLink href="/dealer/catalogue" label="Catalogue" preferHistoryBack throughProducts className="mb-0 self-center" />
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
        outOfStock={soldOut}
        {...(typeof product.specs.availability === 'string' ? { availability: product.specs.availability } : {})}
        {...(oosIds.length ? { outOfStockVariantIds: oosIds } : {})}
        protectPhotos
        {...(extras ? { details: <ExtrasActions extras={extras} priced={viewer.showPrices} /> } : {})}
        {...(extras?.video ? { video: { src: extras.video, poster: hero, protect: true } } : {})}
        {...(extras?.model
          ? {
              model: {
                ...extras.model,
                poster: hero,
                brandLabel: formatBrandLabel(product.brand),
                productCode: product.sku_code,
                ...(typeof product.specs.dimensions === 'string' ? { dimensions: product.specs.dimensions } : {}),
                ...(product.variants.length > 1 ? { manyColours: true } : {}),
                ...(viewer.showPrices
                  ? {
                      refCode: ref,
                      roomWatermark: <DealerWatermark viewer={viewer} place="lightbox" />,
                    }
                  : {}),
                overlay: (
                  <>
                    <DealerWatermark viewer={viewer} place="lightbox" />
                    <RefTag code={ref} className="absolute top-3 right-3" />
                  </>
                ),
              },
            }
          : {})}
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
            initialSku={defaultSku}
            outOfStockVariantIds={oosIds}
            soldOut={soldOut}
            sender={{ firm: org.firm, name: me.full_name, code: me.code }}
            salespersonPhone={phone}
            toOwner={me.role !== 'dealer_owner'}
            defaultQty={extras?.moqQty || extras?.packQty || 1}
            complaintHref={complaintsOpen ? `/dealer/complaints/new?product=${product.id}` : null}
          />
        }
      />

      <ProductSpecsSection
        order={extras}
        audience="dealer"
        unavailableColours={soldOut ? [] : product.variants.filter((v) => oosSet.has(v.id.toLowerCase())).map((v) => v.color_name)}
        contact={
          phone ? (
            <>
              <a
                href={whatsappLink(phone, `Hello, please share the measurements of ${product.name} (code ${product.sku_code}).\n${me.full_name}, ${org.firm}`)}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: 'outline', className: 'min-h-11' })}
              >
                <MessageCircle aria-hidden /> WhatsApp
              </a>
              <a href={telHref(phone)} className={buttonVariants({ variant: 'outline', className: 'min-h-11' })}>
                <Phone aria-hidden /> Call salesperson
              </a>
            </>
          ) : undefined
        }
        piecesPerSet={product.pieces_per_set}
        specs={product.specs}
        description={product.description}
        manufacturerInfo={product.manufacturer_info}
      />

      <Suspense key={product.id} fallback={<SimilarSkeleton />}>
        <DealerSimilarProducts viewer={viewer} productId={product.id} brand={product.brand} category={product.categories[0]} />
      </Suspense>
    </div>
  );
}
