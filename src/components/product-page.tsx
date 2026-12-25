import { Suspense } from 'react';
import { EyeOff } from 'lucide-react';
import { payloadAccess, type Viewer } from '@/lib/catalogue';
import { formatBrandLabel, type ProductDetail } from '@/lib/catalogue-shared';
import { PageBackLink } from '@/components/page-back-link';
import { OpenAtTop } from '@/components/open-at-top';
import { InterestTracker } from '@/components/interest-tracker';
import { RecordRecentView } from '@/components/recently-viewed';
import type { QuoteTarget } from '@/components/add-to-quote';
import { RefTag } from '@/components/dealer/ref-tag';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { ProductShowcase } from '@/components/product-showcase';
import { ExtrasActions } from '@/components/product-extras';
import { PhotoMark } from '@/components/staff/photo-mark';
import { StaffWatermark } from '@/components/staff/watermark';
import { markPolicy } from '@/lib/staff-marks';
import { Alert } from '@/components/ui/card';
import { isMrpOnlySegment } from '@/lib/customer-shared';
import { draftLinesFor } from '@/lib/orders';
import { guardPricePayload } from '@/lib/price-guard';
import { recordProductView } from '@/lib/product-views';
import { canAccess, isShowroomClosed } from '@/lib/auth/permissions';
import { canUseTempMarketingMedia } from '@/lib/temp-marketing-media/access'; // TEMP_MARKETING_MEDIA
import { TempPhotoEditButton } from '@/components/temp-marketing-media/product-photo-edit-button'; // TEMP_MARKETING_MEDIA
import { hasDetailedSpecs, stockSummary } from '@/lib/specs';
import { CallOffice } from '@/components/call-office';
import { ProductSpecsSection } from '@/components/product-specs-section';
import { SimilarProducts } from '@/components/similar-products';
import { SimilarSkeleton } from '@/components/similar-strip';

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
  const oosIds = detail.outOfStockVariantIds ?? [];
  const soldOut = stockSummary({ availability: detail.specs.availability, out_of_stock_variants: oosIds }, detail.variants.map((v) => v.id)) === 'out_of_stock';
  const unavailableColours = soldOut ? [] : detail.variants.filter((v) => oosIds.some((id) => id.toLowerCase() === v.id.toLowerCase())).map((v) => v.color_name);
  // Digital Marketing and Operations do not sell: they read that measurements are missing, with nobody to call.
  const audience = presenting ? 'present' : isShowroomClosed(viewer.profile) ? 'internal' : 'staff';
  // Out of stock items cannot be quoted: the showcase also hides the quote button for the whole product or the chosen colour.
  const quote = soldOut ? undefined : await quoteTargetFor(viewer, detail.id);
  // An anonymous daily count (059). A presented screen is the customer looking, not counted.
  if (!presenting && detail.is_active) await recordProductView(detail.id);
  // Everyone but the owner (Present mode included): `ref` is set by the catalogue read for exactly those logins.
  const ref = detail.ref ?? '';
  const marked = ref !== '';
  const extras = detail.extras;
  const hero = (detail.variants.find((v) => v.is_hero && v.images.length) ?? detail.variants.find((v) => v.images.length))?.images[0] ?? null;
  // Presenting to a customer: the diagonal watermark steps aside (here, in the full-screen photos); the reference stays.
  const marks = markPolicy(viewer.profile.role, { presenting });
  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const tempMediaButton = !presenting && canUseTempMarketingMedia(viewer.profile) ? <TempPhotoEditButton productId={detail.id} productName={detail.name} /> : undefined; // TEMP_MARKETING_MEDIA

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8">
      <OpenAtTop key={`top-${detail.id}`} />
      {/* Phones: the row sits closer to the top bar and the photo, so the name, price, status and swatches fit above the fold. */}
      <div className="-mt-3 -mb-5 flex items-center justify-between gap-3 md:m-0">
        <PageBackLink href="/catalogue" label="Catalogue" preferHistoryBack throughProducts className="mb-0 self-center" />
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
      {/* TEMP_MARKETING_MEDIA: guarded extraAction button passed only for Digital Marketing */}
      <ProductShowcase
        product={showcase}
        initialSku={initialSku}
        mode={mode}
        outOfStock={soldOut}
        {...(typeof detail.specs.availability === 'string' ? { availability: detail.specs.availability } : {})}
        {...(oosIds.length ? { outOfStockVariantIds: oosIds } : {})}
        {...(quote ? { quote } : {})}
        {...(presenting ? { presenting } : {})}
        {...(extras ? { details: <ExtrasActions extras={extras} priced={payloadAccess(viewer) !== 'none'} /> } : {})}
        {...(extras?.video
          ? {
              video: {
                src: extras.video,
                poster: hero,
                protect: marked,
                ...(marked && viewer.priced ? { marks: <RefTag code={ref} /> } : {}),
              },
            }
          : {})}
        {...(extras?.model
          ? {
              model: {
                ...extras.model,
                poster: hero,
                brandLabel: formatBrandLabel(detail.brand),
                ...(!presenting ? { productCode: detail.sku_code } : {}),
                ...(typeof detail.specs.dimensions === 'string' ? { dimensions: detail.specs.dimensions } : {}),
                ...(detail.variants.length > 1 ? { manyColours: true } : {}),
                ...(marked && viewer.priced
                  ? {
                      refCode: ref,
                      roomWatermark: marks.watermark ? <StaffWatermark profile={viewer.profile} place="lightbox" /> : <PhotoMark />,
                    }
                  : {}),
                ...(marked
                  ? {
                      overlay: (
                        <>
                          {marks.watermark ? <StaffWatermark profile={viewer.profile} place="lightbox" /> : <PhotoMark />}
                          <RefTag code={ref} className="absolute top-3 right-3" />
                        </>
                      ),
                    }
                  : {}),
              },
            }
          : {})}
        {...(tempMediaButton ? { extraAction: tempMediaButton } : {})}
        {...(marked
          ? {
              protectPhotos: true,
              photoMark: true,
              // Once on the page: under the price, or on the photo of a screen without prices.
              ...(viewer.priced ? { priceRef: ref } : { photoTag: <RefTag code={ref} /> }),
              // The full-screen photos sit in the browser's top layer, above the page's own mark: they carry their own.
              overlay: (
                <>
                  {marks.watermark ? <StaffWatermark profile={viewer.profile} place="lightbox" /> : null}
                  {/* Above the thumbnail strip, so it never covers a control. */}
                  <div className="absolute inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] flex justify-center">
                    <RefTag code={ref} tone="scrim" />
                  </div>
                </>
              ),
            }
          : {})}
      />

      {/* Structured specs first in a fixed order (frame, legs / base, size, finish, weight, warranty), then custom details A to Z: the same
          table for every role, since specs never hold prices. A product with no details yet shows `SpecsUpdatingCard` instead. */}
      <ProductSpecsSection
        audience={audience}
        unavailableColours={unavailableColours}
        piecesPerSet={detail.pieces_per_set}
        specs={detail.specs}
        description={detail.description}
        manufacturerInfo={detail.manufacturer_info}
        categories={detail.categories}
        order={extras}
        contact={
          audience !== 'staff' || hasDetailedSpecs(detail.specs, detail.description, detail.manufacturer_info) ? undefined : (
            <Suspense fallback={null}>
              <CallOffice profileId={viewer.profile.id} />
            </Suspense>
          )
        }
      />

      {/* Below everything, and streamed: the product itself never waits for it. */}
      <Suspense key={detail.id} fallback={<SimilarSkeleton />}>
        <SimilarProducts viewer={viewer} productId={detail.id} brand={detail.brand} category={detail.categories[0]} />
      </Suspense>
    </div>
  );
}
