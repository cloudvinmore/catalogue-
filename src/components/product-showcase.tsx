'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from '@/components/app-link';
import { ImageOff, Palette, Pencil } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { DealerPriceFigure, type DealerPriceNote } from '@/components/dealer/dealer-price';
import { AddToQuote, type QuoteTarget } from '@/components/add-to-quote';
import { EASE_ARCH, GLIDE } from '@/components/motion/presets';
import {
  COLOUR_OUT_OF_STOCK_NOTE,
  COLOUR_OUT_OF_STOCK_NOTE_PRESENT,
  COLOUR_OUT_OF_STOCK_TITLE,
  COLOUR_OUT_OF_STOCK_TITLE_PRESENT,
  OUT_OF_STOCK_NOTE,
  OutOfStockGalleryOverlay,
  OutOfStockNotice,
} from '@/components/out-of-stock-mark';
import { ProductLightbox } from '@/components/product-lightbox';
import { ShortlistToggle } from '@/components/shortlist';
import { PhotoMark } from '@/components/staff/photo-mark';
import { formatBrandLabel, type DetailVariant, type DisplayPrice, type Price, type ProductDetail } from '@/lib/catalogue-shared';
import { formatINR, gstBasisLabel } from '@/lib/money';
import { revealGallery } from '@/lib/reveal-gallery';
import { COLOUR_OUT_OF_STOCK, OUT_OF_STOCK } from '@/lib/specs';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Most colours that wrap as a plain row of swatches; one more and a phone gets a single sideways-scrolling row instead. */
const SWATCH_ROW_MAX = 6;

/**
 * The photo frame is square at the column's full width, and on a phone at most 44% of the screen's height (never under 15rem), so
 * the colour picker below it stays on the first screen. `w-full` is what keeps it full width: with `width: auto` the browser
 * carries the height cap over to the width and shrinks the frame instead. The whole photo shows (`object-contain`).
 */
const STAGE_PHONE = 'aspect-square w-full max-h-[max(44svh,15rem)] md:max-h-none';

/** Staff screens carry MRP / DP; the dealer portal carries its one display price. */
type ShowcaseVariant = Omit<DetailVariant, 'price'> & { price?: Price | DisplayPrice };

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
  /** Second line of the whole-product out-of-stock notice (dealer portal passes enquiry copy). `null` leaves only the title. */
  outOfStockNote?: string | null;
  /** Second line of the single-colour out-of-stock notice (dealer portal passes enquiry copy). `null` leaves only the title. */
  colourOutOfStockNote?: string | null;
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
};

/**
 * Gallery + colour swatches + price + actions. Picking a colour crossfades to its photos and swaps the active
 * colour SKU in place (no navigation) and keeps the URL shareable via ?color=.
 *
 * The finish change is the page's one authored moment: the gold ring glides to the tapped swatch (shared layoutId), the
 * new photos crossfade in over 300ms while settling from 101.5% to 100%, and the finish name and price swap with a soft fade.
 * Under reduced motion the ring jumps and the photos only crossfade (MotionConfig reducedMotion="user").
 *
 * Phones (< md): the colour picker sits right under the photo, so a tap swaps the picture where it was tapped. The URL follows with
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
  outOfStockNote,
  colourOutOfStockNote,
  actions,
  overlay,
  photoTag,
  protectPhotos = false,
  priceNote,
  photoMark = false,
  priceRef,
  extraAction,
}: Props) {
  const oosSet = new Set(outOfStockVariantIds.map((id) => id.trim().toLowerCase()));
  const isVariantOos = (v: ShowcaseVariant | undefined) => Boolean(v && oosSet.has(v.id.toLowerCase()));
  const allColoursOos = outOfStock || (product.variants.length > 0 && product.variants.every((v) => oosSet.has(v.id.toLowerCase())));
  const inStockCount = allColoursOos ? 0 : product.variants.filter((v) => !oosSet.has(v.id.toLowerCase())).length;

  // Respect explicit ?color= / initialSku even if OOS; otherwise default to the first in-stock colour.
  const matchedInitial = initialSku ? product.variants.findIndex((v) => v.variant_sku === initialSku) : -1;
  const firstInStock = product.variants.findIndex((v) => !oosSet.has(v.id.toLowerCase()));
  const startIndex = matchedInitial >= 0 ? matchedInitial : firstInStock >= 0 ? firstInStock : 0;

  const [index, setIndex] = useState(startIndex);
  // Bumped when the colour already showing is tapped again, so its gallery returns to the first photo.
  const [photoReset, setPhotoReset] = useState(0);
  const galleryRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const railMoved = useRef(false);
  const active: ShowcaseVariant | undefined = product.variants[index];
  const sku = active?.variant_sku ?? product.sku_code;
  const activeOos = allColoursOos || isVariantOos(active);
  const partialOos = activeOos && !allColoursOos && inStockCount > 0;
  const pillLabel = partialOos ? COLOUR_OUT_OF_STOCK : OUT_OF_STOCK;

  const colourTotal = product.variants.length;
  // Seven or more colours would wrap to a second row of swatches under the photo on a phone: they scroll sideways instead.
  const swatchRail = colourTotal > SWATCH_ROW_MAX;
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
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10 xl:gap-14">
        <div ref={galleryRef} className="md:sticky md:top-20 md:self-start">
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
                alt={`${product.name}${active ? ` in ${active.color_name}` : ''}`}
                overlay={overlay}
                photoTag={photoTag}
                protectPhotos={protectPhotos}
                photoMark={photoMark}
                outOfStock={activeOos}
                outOfStockLabel={pillLabel}
                resetKey={photoReset}
              />
            </m.div>
          </AnimatePresence>
        </div>

        {/* Phones: colour picker first (right under the photo), then name, price, actions. `order` only moves what is drawn: the reading and tab order stay name, price, colour. From md the order is the markup's. */}
        <div className="flex flex-col gap-4 md:gap-6 md:pt-1">
          <div className="order-2 flex flex-col gap-1.5 md:order-1 md:gap-2.5">
            <p className="text-xs font-medium tracking-[0.02em] text-muted tabular-nums" translate="no">
              {presenting ? formatBrandLabel(product.brand) : `${formatBrandLabel(product.brand)} · ${sku}`}
            </p>
            <h1 className="font-display text-[1.75rem] leading-[1.05] font-bold tracking-[-0.03em] text-ink sm:text-4xl sm:leading-[1.02]">{product.name}</h1>
            {/* Facing a customer only the calm status shows: no staff wording about shortlists or quotations. */}
            {allColoursOos ? (
              <OutOfStockNotice note={presenting ? null : (outOfStockNote ?? OUT_OF_STOCK_NOTE)} className="mt-1 self-start" />
            ) : partialOos ? (
              <OutOfStockNotice
                title={presenting ? COLOUR_OUT_OF_STOCK_TITLE_PRESENT : COLOUR_OUT_OF_STOCK_TITLE}
                note={presenting ? COLOUR_OUT_OF_STOCK_NOTE_PRESENT : (colourOutOfStockNote ?? COLOUR_OUT_OF_STOCK_NOTE)}
                className="mt-1 self-start"
              />
            ) : null}
          </div>

          {active?.price ? <PriceBlock key={active.id} price={active.price} gstRate={product.gst_rate} note={priceNote} staffRef={priceRef} className="order-3 md:order-2" /> : null}

          {product.variants.length > 0 ? (
            <div className="order-1 flex flex-col gap-1.5 md:order-3 md:gap-3">
              {/* One header line: the active colour's name once, and the quiet availability on the right. */}
              <div className="flex items-center justify-between gap-3">
                <p aria-live="polite" className="flex min-w-0 items-center gap-2 text-sm text-muted">
                  <Palette className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
                  <span className="shrink-0">Colour</span>
                  <span key={active?.id} className="fade-in min-w-0 truncate font-semibold text-ink">
                    {active?.color_name}
                  </span>
                </p>
                <p className={cn('shrink-0 text-xs font-medium tabular-nums', activeOos ? 'text-danger' : 'text-muted')}>
                  {activeOos ? 'Out of stock' : colourTotal > 1 ? `${inStockCount} of ${colourTotal} available` : null}
                </p>
              </div>
              {/* Pure circles: the true colour, always. The selected one is lifted and framed; an out-of-stock one wears a steady deep-crimson glowing ring (`.oos-swatch-ring`), selected or not. */}
              {/* Up to six colours wrap as before. More than six: one row on a phone that runs to the screen edges and fades there while there
                  is more to scroll; the padding keeps the selected lift and the crimson glow of an out-of-stock circle from being clipped. */}
              <div
                ref={railRef}
                role="radiogroup"
                aria-label="Colours"
                className={cn(
                  'relative -m-1 flex flex-wrap gap-x-1.5 gap-y-1 p-1',
                  swatchRail && 'no-scrollbar scroll-fade-x max-md:-mx-4 max-md:-my-3 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-4 max-md:py-3',
                )}
              >
                {product.variants.map((v, i) => {
                  const vOut = allColoursOos || isVariantOos(v);
                  const selected = i === index;
                  const baseLabel = presenting ? v.color_name : `${v.color_name} (${v.variant_sku})`;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={vOut ? `${baseLabel}, out of stock` : baseLabel}
                      title={v.color_name}
                      onClick={() => pick(i)}
                      className="press-sm relative flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      {/* Out of stock: tight deep-crimson ring + steady glow around the circle; selected adds the ink frame (paper gap) outside it. */}
                      {vOut ? (
                        <span
                          aria-hidden
                          data-selected={selected}
                          className="oos-swatch-ring"
                        />
                      ) : null}
                      <span
                        aria-hidden
                        className={cn(
                          'block size-8 rounded-full transition-[box-shadow,scale] duration-300 ease-[var(--ease-arch)] motion-reduce:transition-none',
                          selected
                            ? vOut
                              ? 'scale-[1.06] shadow-[0_6px_14px_-2px_color-mix(in_srgb,var(--ink)_35%,transparent)]'
                              : 'scale-[1.06] shadow-[0_0_0_3px_var(--paper),0_0_0_4.5px_var(--ink),0_6px_14px_-2px_color-mix(in_srgb,var(--ink)_35%,transparent)]'
                            : 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ink)_15%,transparent)]',
                        )}
                        style={{ background: v.color_hex ?? 'var(--tint)' }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {product.pieces_per_set > 1 ? (
            <p className="order-4 text-sm text-muted">
              Sold as a set of <span className="font-semibold text-ink tabular-nums">{product.pieces_per_set}</span>
            </p>
          ) : null}

          <div className="order-5 flex flex-wrap gap-2.5 pt-1 empty:hidden">
            {actions !== undefined ? (
              actions
            ) : (
              <>
                {/* Out of stock (product or this colour): viewing only. No shortlist, no quote. */}
                {activeOos ? null : (
                  <ShortlistToggle
                    variant="button"
                    item={{
                      id: product.id,
                      sku_code: product.sku_code,
                      name: product.name,
                      brand: product.brand,
                      heroUrl: (product.variants.find((v) => v.is_hero && v.images.length) ?? product.variants.find((v) => v.images.length))?.images[0] ?? null,
                      variantId: active?.id,
                    }}
                  />
                )}
                {quote && active && !activeOos ? <AddToQuote key={active.id} target={quote} variantId={active.id} /> : null}
                {mode === 'admin' ? (
                  <Link href={`/admin/products/${product.id}`} className={buttonVariants({ variant: 'ghost', size: 'lg' })}>
                    <Pencil /> Edit product
                  </Link>
                ) : null}
                {extraAction}
              </>
            )}
          </div>
        </div>
      </div>

    </div>
  );
}

/** Drop ".00" on whole-rupee prices; keep paise when present. */
const rupees = (n: number) => formatINR(n, { whole: Number.isInteger(n) });

/** Keyed on the colour by its caller, so a finish with a different price settles in rather than snapping. `className` carries the phone order. */
function PriceBlock({ price, gstRate, note, staffRef, className }: { price: Price | DisplayPrice; gstRate?: number; note?: DealerPriceNote; staffRef?: string; className?: string }) {
  if ('amount' in price) {
    return (
      <div className={cn('tick-in border-y border-line py-3 md:py-4', className)}>
        <DealerPriceFigure price={price} note={note} />
      </div>
    );
  }
  return (
    <div className={cn('tick-in border-y border-line py-3 md:py-4', className)}>
      {price.dp != null ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-2xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums md:text-3xl">{rupees(price.dp)}</p>
          <p className="text-sm text-muted tabular-nums">
            MRP <span className="line-through">{rupees(price.mrp)}</span>
          </p>
        </div>
      ) : (
        <div className="flex items-baseline gap-2">
          <p className="text-2xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums md:text-3xl">{rupees(price.mrp)}</p>
          <span className="text-xs font-medium text-muted">MRP</span>
        </div>
      )}
      {/* Dealer price is quoted before tax; MRP has the GST inside it. The reference sits on the same line, so a crop of the price carries it. */}
      {gstRate != null || staffRef ? (
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3 text-xs text-muted tabular-nums">
          {gstRate != null ? <span>{gstBasisLabel(price.dp == null, gstRate)}</span> : null}
          {staffRef ? (
            <span className="text-[11px] font-medium" translate="no">
              Ref · {staffRef}
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Swipeable multi-angle gallery: scroll-snap track, dots, and thumbnails. Whole photo is always visible; with a mouse, hovering
 * zooms to 160% around the pointer. A tap or click opens the same colour's photos full screen (`ProductLightbox`).
 */
function Gallery({
  images,
  alt,
  ringId,
  overlay,
  photoTag,
  protectPhotos,
  photoMark,
  outOfStock,
  outOfStockLabel = OUT_OF_STOCK,
  resetKey = 0,
}: {
  images: string[];
  alt: string;
  /** One per colour, so the ring never glides across two galleries mid-crossfade. */
  ringId: string;
  overlay?: ReactNode;
  photoTag?: ReactNode;
  protectPhotos: boolean;
  photoMark: boolean;
  outOfStock: boolean;
  outOfStockLabel?: string;
  /** Changes when the colour on show is tapped again: the strip glides back to the first photo. A new colour mounts a new gallery, which starts there. */
  resetKey?: number;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (resetKey === 0) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    trackRef.current?.scrollTo({ left: 0, behavior: calm ? 'auto' : 'smooth' });
  }, [resetKey]);

  if (images.length === 0) {
    return (
      <div data-gallery-stage className={cn('relative flex items-center justify-center overflow-hidden rounded-gallery bg-tint text-sm text-muted', STAGE_PHONE)}>
        <span className="flex flex-col items-center gap-2">
          <ImageOff className="size-8" strokeWidth={1.5} /> No photo for this colour yet
        </span>
        {outOfStock ? <OutOfStockGalleryOverlay label={outOfStockLabel} /> : null}
        {photoTag ? <span className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">{photoTag}</span> : null}
      </div>
    );
  }

  const go = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="flex flex-col gap-2 md:gap-3">
      <div data-gallery-stage className="relative">
        <div
          ref={trackRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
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
          data-cursor="zoom"
          className={cn('flex snap-x snap-mandatory overflow-x-auto rounded-gallery bg-tint no-scrollbar', STAGE_PHONE)}
          aria-label="Product photos"
        >
          {images.map((src, i) => (
            // Each slide clips its own zoom, so a scaled photo never widens the scroll track.
            <button
              key={src}
              type="button"
              onClick={() => setOpen(i)}
              aria-label={`Open photo ${i + 1} full screen`}
              aria-haspopup="dialog"
              className="group/slide size-full shrink-0 cursor-zoom-in snap-center overflow-hidden focus-visible:-outline-offset-4"
            >
              <img
                src={src}
                alt={`${alt}, photo ${i + 1} of ${images.length}`}
                draggable={!protectPhotos}
                loading={i === 0 ? 'eager' : 'lazy'}
                decoding="async"
                className="size-full origin-[var(--zx,50%)_var(--zy,50%)] object-contain transition-transform duration-500 ease-[var(--ease-arch)] motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/slide:scale-[1.6]"
              />
            </button>
          ))}
        </div>
        {/* Out of stock: light blur-free scrim + centred mark (z-10, no pointer events: the photo still opens full screen). */}
        {outOfStock ? <OutOfStockGalleryOverlay label={outOfStockLabel} className="rounded-gallery" /> : null}
        {/* The forensic mark sits outside the scrolling track so it stays put while photos swipe. */}
        {photoMark ? <PhotoMark className="z-20 rounded-gallery" /> : null}
        {photoTag || images.length > 1 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex flex-col items-center gap-2">
            {photoTag}
            {images.length > 1 ? (
              <span className="glass relative flex gap-2.5 rounded-full px-2.5 py-1.5 shadow-sheen">
                <span className="absolute top-1.5 left-[5px] h-1.5 w-4 rounded-full bg-gold transition-transform duration-[280ms] ease-[var(--ease-arch)] motion-reduce:transition-none" style={{ transform: `translateX(${current * 16}px)` }} />
                {images.map((src, i) => (
                  <span key={src} className={cn('size-1.5 rounded-full bg-ink/20 transition-opacity duration-[280ms]', i === current && 'opacity-0')} />
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {images.length > 1 ? (
        // Phones shorter than 40rem (640px) drop the small strip: the dots and swiping stay, and the colour picker is not pushed under the dock.
        <div className="-m-1 flex gap-2 overflow-x-auto p-1 no-scrollbar max-md:[@media(max-height:40rem)]:hidden">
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
        </div>
      ) : null}
      {open !== null ? (
        <ProductLightbox
          images={images}
          alt={alt}
          start={open}
          outOfStock={outOfStock}
          outOfStockLabel={outOfStockLabel}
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
