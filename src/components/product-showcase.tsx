'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from '@/components/app-link';
import { ImageOff, ListChecks, Pencil, Play } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { DealerPriceFigure, type DealerPriceNote } from '@/components/dealer/dealer-price';
import { AddToQuote, type QuoteTarget } from '@/components/add-to-quote';
import { EASE_ARCH, GLIDE } from '@/components/motion/presets';
import { ProductVideoSlide } from '@/components/product-extras';
import { ProductLightbox } from '@/components/product-lightbox';
import { ProductPhoto } from '@/components/product-photo';
import { SendLookbook } from '@/components/send-lookbook';
import { ShortlistToggle, useShortlist } from '@/components/shortlist';
import { useProduct3D, type ShowcaseModel } from '@/components/product-3d-button';
import { PhotoMark } from '@/components/staff/photo-mark';
import { formatBrandLabel, type DetailVariant, type DisplayPrice, type Price, type ProductDetail, type ShortlistItem } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { isOutOfStock } from '@/lib/specs';
import { colourLabel, isStandInColour } from '@/lib/color-presets';
import { revealGallery } from '@/lib/reveal-gallery';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { STAGE_PHONE } from '@/lib/gallery-stage';
import { Button, buttonVariants } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { PINNED_ON_PHONE } from '@/components/ui/task-bar';
import { cn } from '@/lib/utils';

/** Most colours that wrap as a plain row of swatches; one more and a phone gets a single sideways-scrolling row instead. */
const SWATCH_ROW_MAX = 6;

/** Staff screens carry MRP / DP + live promo stock (+ staff-only in-draft count); the dealer portal carries its one display price + privacy-safe promo flags. */
type ShowcaseVariant = Omit<DetailVariant, 'price'> & {
  price?: Price | DisplayPrice;
  promoStock?: number;
  inDraftQty?: number;
  promoInStock?: boolean;
  promoStockVisible?: number;
};

/** The product's actions: the one bar on the bottom edge of a phone (the dock steps aside), drawn in the page from 768px. */
export const PINNED_ACTIONS = `${PINNED_ON_PHONE} flex w-full flex-wrap items-center gap-2 md:gap-2.5`;

/** Uploaded product video (057), rendered as the final slide inside the gallery carousel and never preloaded until Play is tapped. */
export type ShowcaseVideo = {
  src: string;
  poster?: string | null;
  protect?: boolean;
  /** Optional mark overlaid at top-centre of the video slide when the gallery does not already render `photoTag`. */
  marks?: ReactNode;
};

type Props = {
  product: Pick<ProductDetail, 'id' | 'sku_code' | 'name' | 'brand' | 'sub_brand' | 'gst_rate' | 'pieces_per_set'> & { variants: ShowcaseVariant[] };
  initialSku: string | null;
  mode: 'warehouse' | 'sales' | 'admin';
  /** Order handlers with a customer in session only (otherwise the key is simply absent). */
  quote?: QuoteTarget;
  /** Present mode: product and colour codes stay off the screen. */
  presenting?: boolean;
  /** Whole product is out of stock (`specs.availability = 'Out of stock'` or every active colour out of stock). */
  outOfStock?: boolean;
  /** Individual variant UUIDs marked out of stock (`specs.out_of_stock_variants`). */
  outOfStockVariantIds?: readonly string[];
  /** `specs.availability` as stored ("Ready stock", "Made to order"…): said beside the colour name. */
  availability?: string;
  /** Product belongs to the Promotions (clearance) catalogue with live stock tracking. */
  isPromo?: boolean;
  /** Audience for promo stock copy ('staff' sees exact remaining counts; 'dealer' sees Available/Sold out unless Owner enabled counts). */
  promoAudience?: 'staff' | 'dealer';
  /** Replaces the shortlist, quote and edit row (the dealer portal has none of them). */
  actions?: ReactNode;
  /** Drawn over the full-screen photos (the dealer watermark and reference): a modal dialog sits above anything on the page. */
  overlay?: ReactNode;
  /** Drawn inside the photo frame, bottom-centre over the product's base and above the dots (the dealer's catalogue reference). */
  photoTag?: ReactNode;
  /** Photos cannot be dragged out (the dealer portal and the staff app; their CSS and shield deal with the photo menu). */
  protectPhotos?: boolean;
  /** The dealer portal: the login's reference and firm, under its price. Absent whenever no price is shown. */
  priceNote?: DealerPriceNote;
  /** Staff app, everyone but the owner: the forensic mark inside the gallery photo frame (`PhotoMark`). */
  photoMark?: boolean;
  /** Staff app: this person's reference for this product, printed beside the MRP / DP figure (absent when no price is shown). */
  priceRef?: string;
  /** TEMP_MARKETING_MEDIA: optional guarded action button (Digital Marketing photo editor trigger). */
  extraAction?: ReactNode;
  /** Made-to-order colours and the assembly guide (057), under the actions. */
  details?: ReactNode;
  /** Optional product video (057) shown as the last slide inside the gallery carousel. Never preloaded until Play is tapped. */
  video?: ShowcaseVideo;
  /** The product's 3D model (064). Nothing of it is fetched before View in 3D is tapped. */
  model?: ShowcaseModel;
};

/**
 * Gallery + colour swatches + price + actions. Picking a colour crossfades to its photos and swaps the active
 * colour SKU in place (no navigation) and keeps the URL shareable via ?color=.
 *
 * The finish change is the page's one authored moment: the gold ring glides to the tapped swatch (shared layoutId), the
 * new photos crossfade in over 300ms while settling from 101.5% to 100%, and the finish name and price swap with a soft fade.
 * Under reduced motion the ring jumps and the photos only crossfade (MotionConfig reducedMotion="user").
 *
 * Phones (< md): the colour picker sits under the name and price, all on the first screen with the photo. The URL follows with
 * `replaceState` (one history entry however many colours are tried, so one Back leaves the page). When the photo has been scrolled
 * out from under the top bar, `revealGallery` brings it back; when it is already whole the page does not move. From `md` the
 * photo column is sticky and the picker keeps its place in the details column.
 */
export function ProductShowcase({
  product,
  initialSku,
  mode,
  quote,
  presenting = false,
  outOfStock = false,
  outOfStockVariantIds = [],
  availability,
  isPromo = false,
  promoAudience = 'staff',
  actions,
  overlay,
  photoTag,
  protectPhotos = false,
  priceNote,
  photoMark = false,
  priceRef,
  extraAction,
  details,
  video,
  model,
}: Props) {
  const oosSet = new Set(outOfStockVariantIds.map((id) => id.trim().toLowerCase()));
  const isVariantOos = (v: ShowcaseVariant | undefined) => Boolean(v && oosSet.has(v.id.toLowerCase()));
  const allColoursOos = outOfStock || (product.variants.length > 0 && product.variants.every((v) => oosSet.has(v.id.toLowerCase())));

  // Respect explicit ?color= / initialSku even if OOS; otherwise default to the first in-stock colour.
  const matchedInitial = initialSku ? product.variants.findIndex((v) => v.variant_sku === initialSku) : -1;
  const firstInStock = product.variants.findIndex((v) => !oosSet.has(v.id.toLowerCase()));
  const startIndex = matchedInitial >= 0 ? matchedInitial : firstInStock >= 0 ? firstInStock : 0;

  const [index, setIndex] = useState(startIndex);
  // Bumped when the colour already showing is tapped again, so its gallery returns to the first photo.
  const [photoReset, setPhotoReset] = useState(0);
  const galleryRef = useRef<HTMLDivElement>(null);
  const view3d = useProduct3D(model, product.name, product.id);
  const railRef = useRef<HTMLDivElement>(null);
  const railMoved = useRef(false);
  const active: ShowcaseVariant | undefined = product.variants[index];
  const sku = active?.variant_sku ?? product.sku_code;
  const activeOos = allColoursOos || isVariantOos(active);
  // What decides the sale, in words beside the colour: live remaining stock for Promotions, else availability.
  const activePromoStock = isPromo && promoAudience === 'staff' ? Math.max(0, active?.promoStock ?? 0) : null;
  const activeInDraft = isPromo && promoAudience === 'staff' && !presenting ? Math.max(0, active?.inDraftQty ?? 0) : 0;
  const activeLowPromo =
    isPromo && !activeOos && ((promoAudience === 'staff' && activePromoStock != null && activePromoStock <= 2) || (promoAudience === 'dealer' && active?.promoStockVisible != null && active.promoStockVisible <= 2));
  const stockWord = isPromo
    ? promoAudience === 'dealer'
      ? activeOos || active?.promoInStock === false
        ? 'Sold out'
        : active?.promoStockVisible != null
          ? `${active.promoStockVisible} left`
          : 'Available'
      : activeOos || (activePromoStock ?? 0) <= 0
        ? 'Sold out'
        : `${activePromoStock} left`
    : activeOos
      ? 'Unavailable'
      : availability
        ? isOutOfStock(availability)
          ? 'In stock'
          : availability
        : null;

  // One stand-in colour ("Standard", no finish): nothing to choose and nothing to show, only whether the product can be had.
  const standIn = product.variants.length === 1 && isStandInColour(product.variants[0].color_hex, product.variants[0].color_name);

  // Seven or more colours would wrap to a second row of swatches under the photo on a phone: they scroll sideways instead.
  const swatchRail = product.variants.length > SWATCH_ROW_MAX;
  useScrollFade(railRef);

  // On a phone the swatch row scrolls sideways when it holds many colours: the chosen one is kept centred (not on first paint).
  useEffect(() => {
    const rail = railRef.current;
    const chosen = rail?.children[index];
    if (!rail || !(chosen instanceof HTMLElement) || rail.scrollWidth <= rail.clientWidth) return;
    const left = Math.max(0, chosen.offsetLeft - (rail.clientWidth - chosen.offsetWidth) / 2);
    const calm = !railMoved.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    railMoved.current = true;
    rail.scrollTo({ left, behavior: calm ? 'auto' : 'smooth' });
  }, [index]);

  function pick(i: number) {
    if (i === index) setPhotoReset((n) => n + 1);
    setIndex(i);
    // Always a replace, never a push: trying five colours leaves one history entry, so one Back still returns to the catalogue.
    const url = new URL(window.location.href);
    url.searchParams.set('color', product.variants[i].variant_sku);
    window.history.replaceState(null, '', url);
    revealGallery(galleryRef.current);
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 md:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)] md:gap-8 lg:gap-10 xl:gap-14">
        <div ref={galleryRef} className="above-mark md:sticky md:top-20 md:self-start">
          {/* popLayout lifts the outgoing colour out of the flow, so the two galleries overlap and crossfade instead of flashing. */}
          <AnimatePresence initial={false} mode="popLayout">
            <m.div
              key={active?.id ?? 'none'}
              initial={{ opacity: 0, scale: 1.04, x: 14 }}
              animate={{ opacity: 1, scale: 1, x: 0, transition: { type: 'spring', stiffness: 260, damping: 30, mass: 0.8, opacity: { duration: 0.3, ease: EASE_ARCH } } }}
              exit={{ opacity: 0, transition: { duration: 0.2, ease: EASE_ARCH } }}
            >
              <Gallery
                key={active?.id ?? 'none'}
                ringId={`thumb-ring-${active?.id ?? 'none'}`}
                images={active?.images ?? []}
                video={video}
                alt={`${product.name}${active ? ` in ${colourLabel(active.color_name)}` : ''}`}
                overlay={overlay}
                photoTag={photoTag}
                protectPhotos={protectPhotos}
                photoMark={photoMark}
                resetKey={photoReset}
                stageAction={view3d.button}
              />
            </m.div>
          </AnimatePresence>
        </div>

        {/* One order at every size: name, price, then the colour with whether it can be had. */}
        <div className="flex flex-col gap-3.5 md:gap-5 md:pt-1">
          <div className="flex flex-col gap-1 md:gap-2">
            <p className="text-[12px] leading-4 font-medium text-muted tabular-nums md:text-[13px] md:leading-normal">
              <span translate="no">{formatBrandLabel(product.brand)}</span>
              {isPromo ? (
                <>
                  <span aria-hidden className="mx-2 inline-block h-3 w-px bg-line-strong align-[-1px]" />
                  <span className="font-semibold text-gold-ink">Promotions</span>
                </>
              ) : null}
              {presenting ? null : (
                <>
                  <span aria-hidden className="mx-2 inline-block h-3 w-px bg-line-strong align-[-1px]" />
                  Code{' '}
                  <span className="text-ink-2" translate="no">
                    {sku}
                  </span>
                </>
              )}
            </p>
            <h1 className="font-display text-[1.5rem] leading-[1.12] text-ink sm:text-4xl sm:leading-[1.1] lg:text-[40px]">{product.name}</h1>
            {/* One block with the name: the figure is what the name costs. */}
            {active?.price ? <PriceBlock key={active.id} price={active.price} gstRate={product.gst_rate} note={priceNote} staffRef={priceRef} className="mt-1 md:mt-1.5" /> : null}
          </div>

          {product.variants.length > 0 && !(standIn && !stockWord) ? (
            <div className="flex flex-col gap-1.5 md:gap-3">
              {/* The one place that says a colour is unavailable, beside its name. The photo stays clear and the swatches never move. */}
              <p aria-live="polite" className="flex min-w-0 items-baseline gap-1.5 text-[14px] leading-5 md:text-[15px] md:leading-normal">
                {standIn ? null : (
                  <>
                    <span className="sr-only">Colour</span>
                    <span key={active?.id} className="fade-in min-w-0 truncate font-semibold text-ink">
                      {active ? colourLabel(active.color_name) : null}
                    </span>
                  </>
                )}
                {stockWord ? (
                  <span className={cn('shrink-0 tabular-nums', activeOos ? 'font-medium text-danger' : activeLowPromo ? 'font-semibold text-accent-strong' : 'text-ink-2')}>
                    {standIn ? null : <span aria-hidden>· </span>}
                    {stockWord}
                  </span>
                ) : null}
                {activeInDraft > 0 ? (
                  <span className="shrink-0 text-[13px] font-medium text-muted tabular-nums">
                    <span aria-hidden>· </span>
                    {activeInDraft} in drafts
                  </span>
                ) : null}
              </p>
              {/* Rounded-square finish samples in their true unblurred colour; unavailable swatches carry a crisp diagonal slash. */}
              <div
                ref={railRef}
                role="radiogroup"
                aria-label="Colours"
                className={cn(
                  'relative -m-1 flex flex-wrap gap-x-1.5 gap-y-1 p-1',
                  standIn && 'hidden',
                  swatchRail && 'no-scrollbar scroll-fade-x max-md:-mx-4 max-md:-my-3 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-4 max-md:py-3',
                )}
              >
                {product.variants.map((v, i) => {
                  const vOut = allColoursOos || isVariantOos(v);
                  const selected = i === index;
                  const baseLabel = presenting ? colourLabel(v.color_name) : `${colourLabel(v.color_name)} (${v.variant_sku})`;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={vOut ? `${baseLabel}, currently unavailable` : baseLabel}
                      title={vOut ? `${colourLabel(v.color_name)}, currently unavailable` : colourLabel(v.color_name)}
                      onClick={() => pick(i)}
                      className="press-sm relative flex size-11 shrink-0 items-center justify-center rounded-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      <ColourSwatch
                        hex={v.color_hex}
                        name={v.color_name}
                        unavailable={vOut}
                        size="tile"
                        className={cn(
                          'transition-[box-shadow,scale,opacity] duration-300 ease-[var(--ease-arch)] motion-reduce:transition-none',
                          vOut && !selected && 'opacity-85 ring-line-strong',
                          selected && !vOut && 'scale-[1.06] shadow-[0_0_0_3px_var(--paper),0_0_0_4.5px_var(--ink),0_6px_14px_-2px_color-mix(in_srgb,var(--shadow-tint)_30%,transparent)]',
                          selected && vOut && 'scale-[1.04] shadow-[0_0_0_3px_var(--paper),0_0_0_4.5px_var(--ink-2)]',
                        )}
                      />
                    </button>
                  );
                })}
              </div>
              {/* Per-colour live stock breakdown for multi-colour Promotions items (staff only — never raw counts for dealers). */}
              {isPromo && promoAudience === 'staff' && !standIn && product.variants.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1.5" aria-label="Stock by colour">
                  {product.variants.map((v, i) => {
                    const count = Math.max(0, v.promoStock ?? 0);
                    const held = !presenting ? Math.max(0, v.inDraftQty ?? 0) : 0;
                    const vOut = allColoursOos || isVariantOos(v) || count <= 0;
                    const selected = i === index;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => pick(i)}
                        className={cn(
                          'press-sm hit-44 inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs tabular-nums transition-colors',
                          selected ? 'border-primary bg-tint font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong',
                          vOut && 'opacity-70',
                        )}
                      >
                        <ColourSwatch hex={v.color_hex} name={v.color_name} size="dot" unavailable={vOut} />
                        <span className="max-w-24 truncate">{colourLabel(v.color_name)}</span>
                        <span aria-hidden className="text-muted">
                          ·
                        </span>
                        <span className={cn(vOut ? 'text-danger' : count <= 2 ? 'font-semibold text-accent-strong' : 'text-muted')}>
                          {vOut ? 'Sold out' : `${count} left`}
                        </span>
                        {held > 0 ? <span className="text-muted">({held} held)</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}

          {product.pieces_per_set > 1 ? (
            <p className="text-sm text-muted">
              Sold as a set of <span className="font-semibold text-ink tabular-nums">{product.pieces_per_set}</span>
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2.5 empty:hidden">
            {actions !== undefined ? (
              actions
            ) : (
              <>
                {/* Unavailable (product or this colour): no shortlist, no quotation. It can still be shared, and the way on is a colour that can be had. */}
                {activeOos ? (
                  <UnavailableActions productId={product.id} onAvailable={!allColoursOos && firstInStock >= 0 ? () => pick(firstInStock) : null} />
                ) : (
                  <ProductActions
                    item={{
                      id: product.id,
                      sku_code: product.sku_code,
                      name: product.name,
                      brand: product.brand,
                      heroUrl: (product.variants.find((v) => v.is_hero && v.images.length) ?? product.variants.find((v) => v.images.length))?.images[0] ?? null,
                      variantId: active?.id,
                    }}
                    quote={
                      quote && active ? (
                        <AddToQuote
                          key={active.id}
                          target={quote}
                          variantId={active.id}
                          maxPromoQty={isPromo && promoAudience === 'staff' ? Math.max(0, active.promoStock ?? 0) : undefined}
                        />
                      ) : null
                    }
                  />
                )}
                {mode === 'admin' ? (
                  <Link href={`/admin/products/${product.id}`} className={buttonVariants({ variant: 'ghost', size: 'lg' })}>
                    <Pencil /> Edit product
                  </Link>
                ) : null}
                {extraAction}
              </>
            )}
          </div>

          {details ? <div className="empty:hidden">{details}</div> : null}
        </div>
      </div>
      <p className="mt-4 text-[13px] text-pretty text-muted md:mt-5">Images are for illustrative purposes; actual colours may vary slightly.</p>
      {view3d.modal}
    </div>
  );
}

/**
 * Share (this product as a price-free lookbook), shortlist and, with a customer in session, quotation. Pinned above the dock on a
 * phone, in place from 768px. Nothing at all where there is no shortlist (Present mode, Digital Marketing, Operations).
 */
function ProductActions({ item, quote }: { item: ShortlistItem; quote: ReactNode }) {
  const list = useShortlist();
  if (!list) return null;
  const listed = list.has(item.id);
  return (
    <>
      <div data-task-bar="phone" className={PINNED_ACTIONS}>
        <SendLookbook key={item.id} productIds={[item.id]} customerName={null} label="Share" short iconOnPhone={Boolean(quote)} className="shrink-0" />
        {/* A phone with a customer in session keeps its one row for Add to quotation: the shortlist is an icon there. */}
        <ShortlistToggle variant="button" item={item} iconOnPhone={Boolean(quote)} className={cn(quote ? 'max-md:w-12 max-md:px-0' : 'min-w-0 px-3 max-md:flex-1', 'md:px-6', listed && 'max-md:hidden')} />
        {listed ? (
          <Button type="button" size="lg" variant="outline" onClick={() => list.review(true)} aria-haspopup="dialog" aria-label={`Open shortlist, ${list.items.length} selected`} className={cn('md:hidden', quote ? 'min-w-12 px-3.5' : 'min-w-0 flex-1 px-3')}>
            {quote ? (
              <>
                <ListChecks aria-hidden /> {list.items.length}
              </>
            ) : (
              `Shortlist, ${list.items.length}`
            )}
          </Button>
        ) : null}
        {quote}
      </div>
    </>
  );
}

/** What is left while the colour on screen cannot be had: Share, and a way to one that can. The same people as `ProductActions`. */
function UnavailableActions({ productId, onAvailable }: { productId: string; /** Null when no colour can be had. */ onAvailable: (() => void) | null }) {
  if (!useShortlist()) return null;
  const share = <SendLookbook key={productId} productIds={[productId]} customerName={null} label="Share" short className="shrink-0" />;
  if (!onAvailable) return share;
  return (
    <div data-task-bar="phone" className={PINNED_ACTIONS}>
      {share}
      <Button type="button" size="lg" onClick={onAvailable} className="min-w-0 px-3 max-md:flex-1 md:px-6">
        See available colours
      </Button>
    </div>
  );
}

/** Drop ".00" on whole-rupee prices; keep paise when present. */
const rupees = (n: number) => formatINR(n, { whole: Number.isInteger(n) });

/** Keyed on the colour by its caller, so a finish with a different price settles in rather than snapping. `className` carries the phone order. */
function PriceBlock({ price, gstRate, note, staffRef, className }: { price: Price | DisplayPrice; gstRate?: number; note?: DealerPriceNote; staffRef?: string; className?: string }) {
  if ('amount' in price) {
    return (
      <div className={cn('tick-in above-mark', className)}>
        <DealerPriceFigure price={price} note={note} />
      </div>
    );
  }
  return (
    <div className={cn('tick-in above-mark', className)}>
      {price.dp != null ? (
        <div className="flex flex-col gap-1 md:gap-1.5">
          <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[13px] leading-snug font-medium text-ink-2">
            <span className="text-2xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums md:text-3xl">{rupees(price.dp)}</span>
            Dealer price{gstRate != null ? `, GST ${gstRate}% extra` : ''}
          </p>
          <p className="text-[13px] leading-snug text-muted tabular-nums">Retail price (MRP) {rupees(price.mrp)}, GST included</p>
        </div>
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[13px] leading-snug font-medium text-ink-2">
          <span className="text-2xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums md:text-3xl">{rupees(price.mrp)}</span>
          Retail price (MRP), GST included
        </p>
      )}
      {/* Close under the figure, so a photo of the price carries it. Quiet: it is not the product code. */}
      {staffRef ? (
        <p className="mt-1 text-[11px] leading-none text-muted tabular-nums md:mt-1.5" translate="no">
          Ref {staffRef}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Swipeable multi-angle gallery: scroll-snap track, dots (with a Play badge on the video slide), a subtle mobile counter pill,
 * and tablet/desktop thumbnails. Whole photo is always visible; with a mouse, hovering zooms to 160% around the pointer. A tap or
 * click on a photo opens the same colour's photos full screen (`ProductLightbox`). An uploaded product video sits as the final
 * slide and is never mounted or downloaded until Play is tapped.
 */
function Gallery({
  images,
  video,
  alt,
  ringId,
  overlay,
  photoTag,
  protectPhotos,
  photoMark,
  resetKey = 0,
  stageAction,
}: {
  images: string[];
  video?: ShowcaseVideo;
  alt: string;
  /** One per colour, so the ring never glides across two galleries mid-crossfade. */
  ringId: string;
  overlay?: ReactNode;
  photoTag?: ReactNode;
  protectPhotos: boolean;
  photoMark: boolean;
  /** Changes when the colour on show is tapped again: the strip glides back to the first photo. A new colour mounts a new gallery, which starts there. */
  resetKey?: number;
  /** Top left of the stage, the one corner nothing else uses. Steps aside for the video, whose own mark and controls need the frame. */
  stageAction?: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [videoMounted, setVideoMounted] = useState(false);

  const hasVideo = Boolean(video?.src);
  const totalSlides = images.length + (hasVideo ? 1 : 0);
  const videoIndex = hasVideo ? images.length : -1;
  const videoPoster = video?.poster ?? images[0] ?? null;
  const onVideoSlide = hasVideo && current === videoIndex;
  const hideBottomChromeForVideo = onVideoSlide && videoMounted;

  useEffect(() => {
    if (resetKey === 0) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    trackRef.current?.scrollTo({ left: 0, behavior: calm ? 'auto' : 'smooth' });
  }, [resetKey]);

  if (totalSlides === 0) {
    return (
      <div data-gallery-stage className={cn('relative flex items-center justify-center overflow-hidden rounded-gallery bg-tint text-sm text-muted after:pointer-events-none after:absolute after:inset-0 after:z-[15] after:rounded-gallery after:ring-1 after:ring-black/10 after:ring-inset', STAGE_PHONE)}>
        <span className="flex flex-col items-center gap-2">
          <ImageOff className="size-8" /> Photo of this colour not available
        </span>
        {photoTag ? <span className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">{photoTag}</span> : null}
        {stageAction}
      </div>
    );
  }

  const go = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="flex flex-col gap-2 md:gap-3">
      <div data-gallery-stage className="relative after:pointer-events-none after:absolute after:inset-0 after:z-[15] after:rounded-gallery after:ring-1 after:ring-black/10 after:ring-inset">
        <div
          ref={trackRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const i = Math.max(0, Math.min(totalSlides - 1, Math.round(el.scrollLeft / Math.max(1, el.clientWidth))));
            if (i !== current) setCurrent(i);
          }}
          onPointerMove={(e) => {
            // Mouse loupe: the zoom follows the pointer. Written to CSS variables, so moving never re-renders.
            if (e.pointerType !== 'mouse') return;
            const el = e.currentTarget;
            const r = el.getBoundingClientRect();
            el.style.setProperty('--zx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
            el.style.setProperty('--zy', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
          }}
          className={cn('flex snap-x snap-mandatory overflow-x-auto rounded-gallery bg-tint no-scrollbar', STAGE_PHONE)}
          aria-label={hasVideo ? 'Product photos and video' : 'Product photos'}
        >
          {images.map((src, i) => (
            // Each slide clips its own zoom, so a scaled photo never widens the scroll track.
            <button
              key={src}
              type="button"
              data-cursor="zoom"
              onClick={() => setOpen(i)}
              aria-label={`Open photo ${i + 1} full screen`}
              aria-haspopup="dialog"
              className="group/slide size-full shrink-0 cursor-zoom-in snap-center overflow-hidden focus-visible:-outline-offset-4"
            >
              <ProductPhoto
                src={src}
                alt={`${alt}, photo ${i + 1} of ${images.length}`}
                draggable={!protectPhotos}
                loading={i === 0 ? 'eager' : 'lazy'}
                fetchPriority={i === 0 ? 'high' : undefined}
                decoding="async"
                imgClassName="origin-[var(--zx,50%)_var(--zy,50%)] transition-transform duration-500 ease-[var(--ease-arch)] motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/slide:scale-[1.6]"
              />
            </button>
          ))}
          {video ? (
            <div key="product-video-slide" className="relative size-full shrink-0 snap-center overflow-hidden">
              <ProductVideoSlide
                src={video.src}
                poster={videoPoster}
                name={alt}
                protect={video.protect ?? protectPhotos}
                active={onVideoSlide}
                marks={!photoTag ? video.marks : undefined}
                onActivate={() => setVideoMounted(true)}
              />
            </div>
          ) : null}
        </div>
        {/* The forensic mark sits outside the scrolling track so it stays put while photos swipe. */}
        {photoMark ? <PhotoMark className="z-20 rounded-gallery" /> : null}
        {onVideoSlide ? null : stageAction}
        {/* Subtle slide counter on phones (since the thumbnail strip is hidden below `sm`). */}
        {totalSlides > 1 ? (
          <span
            aria-hidden
            className="glass pointer-events-none absolute top-3 right-3 z-20 rounded-full px-2 py-0.5 text-[11px] leading-tight font-semibold text-ink-2 tabular-nums shadow-sheen sm:hidden"
          >
            {current + 1} / {totalSlides}
          </span>
        ) : null}
        {hideBottomChromeForVideo && photoTag ? (
          <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center">{photoTag}</div>
        ) : null}
        {!hideBottomChromeForVideo && (photoTag || totalSlides > 1) ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center gap-1.5 md:bottom-4 md:gap-2">
            {photoTag}
            {totalSlides > 1 ? (
              <span className="glass relative flex items-center gap-2 rounded-full px-2.5 py-1.5 shadow-sheen">
                {images.map((src, i) => (
                  <span
                    key={src}
                    className={cn(
                      'block h-1.5 rounded-full transition-[width,background-color] duration-[280ms] ease-[var(--ease-arch)] motion-reduce:transition-none',
                      i === current ? 'w-4 bg-gold' : 'w-1.5 bg-ink/25',
                    )}
                  />
                ))}
                {video ? (
                  <Play
                    aria-hidden
                    className={cn(
                      'size-2.5 shrink-0 fill-current transition-[color,scale] duration-[280ms] ease-[var(--ease-arch)] motion-reduce:transition-none',
                      onVideoSlide ? 'scale-110 text-gold' : 'text-ink/50',
                    )}
                  />
                ) : null}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {totalSlides > 1 ? (
        // Hidden on phones (`< sm`) so 1-photo and multi-photo products occupy the exact same height; kept on tablet & desktop.
        <div className="-m-1 hidden gap-2 overflow-x-auto p-1 no-scrollbar sm:flex max-md:[@media(max-height:40rem)]:hidden">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => go(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === current ? 'true' : undefined}
              className={cn('press-sm relative size-12 shrink-0 rounded-card bg-tint transition-opacity duration-200 md:size-16', i === current ? 'opacity-100' : 'opacity-75 hover:opacity-100')}
            >
              <img src={src} alt="" draggable={!protectPhotos} loading="lazy" className="size-full rounded-card object-cover" />
              {i === current ? <m.span layoutId={ringId} transition={GLIDE} className="pointer-events-none absolute -inset-1 rounded-[calc(var(--radius-card)+4px)] border-2 border-primary" aria-hidden /> : null}
            </button>
          ))}
          {video ? (
            <button
              key="product-video-thumb"
              type="button"
              onClick={() => go(videoIndex)}
              aria-label="Show product video"
              aria-current={onVideoSlide ? 'true' : undefined}
              className={cn('press-sm relative size-12 shrink-0 rounded-card bg-tint transition-opacity duration-200 md:size-16', onVideoSlide ? 'opacity-100' : 'opacity-75 hover:opacity-100')}
            >
              {videoPoster ? <img src={videoPoster} alt="" draggable={!protectPhotos} loading="lazy" className="size-full rounded-card object-cover" /> : null}
              <span className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-card bg-scrim/35 text-on-scrim" aria-hidden>
                <span className="glass-scrim flex size-6 items-center justify-center rounded-full md:size-7">
                  <Play className="ml-0.5 size-3 fill-current md:size-3.5" />
                </span>
              </span>
              {onVideoSlide ? <m.span layoutId={ringId} transition={GLIDE} className="pointer-events-none absolute -inset-1 rounded-[calc(var(--radius-card)+4px)] border-2 border-primary" aria-hidden /> : null}
            </button>
          ) : null}
        </div>
      ) : null}
      {open !== null ? (
        <ProductLightbox
          images={images}
          alt={alt}
          start={open}
          overlay={overlay}
          onClose={(i) => {
            setOpen(null);
            // The strip underneath follows to the photo last looked at.
            const el = trackRef.current;
            if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'instant' });
          }}
        />
      ) : null}
    </div>
  );
}
