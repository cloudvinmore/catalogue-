'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from '@/components/app-link';
import { Check, ImageOff, Palette, Pencil } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { DealerPriceFigure, type DealerPriceNote } from '@/components/dealer/dealer-price';
import { AddToQuote, type QuoteTarget } from '@/components/add-to-quote';
import { EASE_ARCH, GLIDE } from '@/components/motion/presets';
import {
  COLOUR_OUT_OF_STOCK_NOTE,
  COLOUR_OUT_OF_STOCK_NOTE_PRESENT,
  OUT_OF_STOCK_NOTE,
  OutOfStockCardOverlay,
  OutOfStockNotice,
} from '@/components/out-of-stock-mark';
import { ProductLightbox } from '@/components/product-lightbox';
import { ShortlistToggle } from '@/components/shortlist';
import { PhotoMark } from '@/components/staff/photo-mark';
import { formatBrandLabel, type DetailVariant, type DisplayPrice, type Price, type ProductDetail } from '@/lib/catalogue-shared';
import { formatINR, gstBasisLabel } from '@/lib/money';
import { COLOUR_OUT_OF_STOCK, OUT_OF_STOCK } from '@/lib/specs';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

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
  const active: ShowcaseVariant | undefined = product.variants[index];
  const sku = active?.variant_sku ?? product.sku_code;
  const activeOos = allColoursOos || isVariantOos(active);
  const partialOos = activeOos && !allColoursOos && inStockCount > 0;
  const pillLabel = partialOos ? COLOUR_OUT_OF_STOCK : OUT_OF_STOCK;

  // The colour header says plainly how many finishes exist and how many can be had now.
  const colourTotal = product.variants.length;
  const colourHeading = colourTotal === 1 ? 'Colour' : allColoursOos ? 'Colours' : 'Colours available';
  const colourCount =
    colourTotal === 1
      ? allColoursOos
        ? 'Out of stock'
        : 'In stock'
      : allColoursOos
        ? 'All out of stock'
        : inStockCount === colourTotal
          ? `${colourTotal} in stock`
          : `${inStockCount} of ${colourTotal} in stock`;

  function pick(i: number) {
    setIndex(i);
    const url = new URL(window.location.href);
    url.searchParams.set('color', product.variants[i].variant_sku);
    window.history.replaceState(null, '', url);
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-7 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10 xl:gap-14">
        <div className="md:sticky md:top-20 md:self-start">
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
              />
            </m.div>
          </AnimatePresence>
        </div>

        <div className="flex flex-col gap-6 md:pt-1">
          <div className="flex flex-col gap-2.5">
            <p className="text-xs font-medium tracking-[0.02em] text-muted tabular-nums" translate="no">
              {presenting ? formatBrandLabel(product.brand) : `${formatBrandLabel(product.brand)} · ${sku}`}
            </p>
            <h1 className="font-display text-3xl leading-[1.02] font-bold tracking-[-0.03em] text-ink sm:text-4xl">{product.name}</h1>
            {/* Facing a customer only the calm status shows: no staff wording about shortlists or quotations. */}
            {allColoursOos ? (
              <OutOfStockNotice note={presenting ? null : (outOfStockNote ?? OUT_OF_STOCK_NOTE)} className="mt-1 self-start" />
            ) : partialOos ? (
              <OutOfStockNotice
                title="This colour is currently out of stock"
                note={presenting ? COLOUR_OUT_OF_STOCK_NOTE_PRESENT : (colourOutOfStockNote ?? COLOUR_OUT_OF_STOCK_NOTE)}
                className="mt-1 self-start"
              />
            ) : null}
          </div>

          {active?.price ? <PriceBlock key={active.id} price={active.price} gstRate={product.gst_rate} note={priceNote} staffRef={priceRef} /> : null}

          {product.variants.length > 0 ? (
            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
                    <Palette className="size-4 text-muted" strokeWidth={1.75} aria-hidden />
                    {colourHeading}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2.5 py-1 text-xs leading-none font-semibold tabular-nums',
                      allColoursOos ? 'bg-danger/10 text-danger' : 'bg-tint text-ink-2 ring-1 ring-line',
                    )}
                  >
                    {colourCount}
                  </span>
                </div>
                {/* What is on screen, said in words: name and live status of the picked colour. */}
                <p aria-live="polite" className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
                  <span aria-hidden className="size-3.5 shrink-0 rounded-full ring-1 ring-ink/20" style={{ background: active?.color_hex ?? 'var(--tint)' }} />
                  Selected:{' '}
                  <span key={active?.id} className="fade-in inline-block font-semibold text-ink">
                    {active?.color_name}
                  </span>
                  <span aria-hidden> · </span>
                  <span className={cn('font-semibold', activeOos ? 'text-danger' : 'text-ok')}>{activeOos ? 'Out of stock' : 'In stock'}</span>
                </p>
              </div>
              <div role="radiogroup" aria-label="Colours" className="-m-1 grid grid-cols-2 gap-2 p-1 sm:grid-cols-3 md:grid-cols-2 xl:grid-cols-3">
                {product.variants.map((v, i) => {
                  const vOut = allColoursOos || isVariantOos(v);
                  const selected = i === index;
                  const baseLabel = presenting ? v.color_name : `${v.color_name} (${v.variant_sku})`;
                  const thumb = v.images[0] ?? null;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={vOut ? `${baseLabel}, out of stock` : `${baseLabel}, in stock`}
                      onClick={() => pick(i)}
                      className={cn(
                        'press-sm relative flex min-h-14 min-w-0 items-center gap-2.5 rounded-card border bg-surface p-2 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                        selected ? 'border-transparent bg-paper shadow-lift' : 'border-line hover:border-line-strong',
                      )}
                    >
                      {/* The colour itself: that finish's own photo with a true-colour dot, else a generous swatch. Never struck or dimmed. */}
                      <span className="relative size-10 shrink-0">
                        {thumb ? (
                          <>
                            <img
                              src={thumb}
                              alt=""
                              loading="lazy"
                              draggable={!protectPhotos}
                              className="size-full rounded-field bg-tint object-cover object-[50%_82%] ring-1 ring-ink/10"
                            />
                            <span
                              aria-hidden
                              className="absolute -right-1 -bottom-1 size-4 rounded-full ring-2 ring-surface"
                              style={{ background: v.color_hex ?? 'var(--tint)' }}
                            />
                          </>
                        ) : (
                          <span
                            aria-hidden
                            className="block size-full rounded-full ring-1 ring-ink/15"
                            style={{ background: v.color_hex ?? 'var(--tint)' }}
                          />
                        )}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className={cn('text-[13px] leading-tight break-words', selected ? 'font-semibold text-ink' : 'font-medium text-ink-2')}>
                          {v.color_name}
                        </span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 text-[11px] leading-none font-semibold',
                            vOut ? 'text-danger' : 'text-ok',
                          )}
                        >
                          <span aria-hidden className={cn('size-1.5 rounded-full', vOut ? 'bg-danger' : 'bg-ok')} />
                          {vOut ? 'Out of stock' : 'In stock'}
                        </span>
                      </span>
                      {selected ? (
                        <span aria-hidden className="fade-in flex size-5 shrink-0 items-center justify-center self-start rounded-full bg-primary text-on-primary">
                          <Check className="size-3" strokeWidth={3} />
                        </span>
                      ) : null}
                      {/* The gold ring glides between colours (shared layoutId); reduced motion makes it jump. */}
                      {selected ? (
                        <m.span
                          layoutId={`swatch-ring-${product.id}`}
                          transition={GLIDE}
                          className="pointer-events-none absolute -inset-px rounded-card border-2 border-gold"
                          aria-hidden
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {product.pieces_per_set > 1 ? (
            <p className="text-sm text-muted">
              Sold as a set of <span className="font-semibold text-ink tabular-nums">{product.pieces_per_set}</span>
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2.5 pt-1 empty:hidden">
            {actions !== undefined ? (
              actions
            ) : (
              <>
                {/* Advance orders stay open (2-6 day restock): shortlist and quote remain available even when OOS. */}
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
                {quote && active ? <AddToQuote key={active.id} target={quote} variantId={active.id} /> : null}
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

/** Keyed on the colour by its caller, so a finish with a different price settles in rather than snapping. */
function PriceBlock({ price, gstRate, note, staffRef }: { price: Price | DisplayPrice; gstRate?: number; note?: DealerPriceNote; staffRef?: string }) {
  if ('amount' in price) {
    return (
      <div className="tick-in border-y border-line py-4">
        <DealerPriceFigure price={price} note={note} />
      </div>
    );
  }
  return (
    <div className="tick-in border-y border-line py-4">
      {price.dp != null ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{rupees(price.dp)}</p>
          <p className="text-sm text-muted tabular-nums">
            MRP <span className="line-through">{rupees(price.mrp)}</span>
          </p>
        </div>
      ) : (
        <div className="flex items-baseline gap-2">
          <p className="text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{rupees(price.mrp)}</p>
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
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  if (images.length === 0) {
    return (
      <div className="relative flex aspect-[4/5] items-center justify-center overflow-hidden rounded-gallery bg-tint text-sm text-muted sm:aspect-square">
        <span className="flex flex-col items-center gap-2">
          <ImageOff className="size-8" strokeWidth={1.5} /> No photo for this colour yet
        </span>
        {outOfStock ? <OutOfStockCardOverlay label={outOfStockLabel} size="default" decorative className="rounded-gallery" /> : null}
        {photoTag ? <span className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">{photoTag}</span> : null}
      </div>
    );
  }

  const go = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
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
          className="flex aspect-[4/5] snap-x snap-mandatory overflow-x-auto rounded-gallery bg-tint no-scrollbar sm:aspect-square"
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
        {/* Outside the scrolling track, so the veil, centered plaque, and forensic marks stay put while photos swipe under them. */}
        {outOfStock ? <OutOfStockCardOverlay label={outOfStockLabel} size="default" decorative className="rounded-gallery" /> : null}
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
        <div className="-m-1 flex gap-2 overflow-x-auto p-1 no-scrollbar">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => go(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === current ? 'true' : undefined}
              className={cn('press-sm relative size-16 shrink-0 rounded-card bg-tint transition-opacity duration-200', i === current ? 'opacity-100' : 'opacity-75 hover:opacity-100')}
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
