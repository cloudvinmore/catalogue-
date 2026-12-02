'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ImageOff, Pencil, TriangleAlert } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { EASE_ARCH } from '@/components/motion/presets';
import { formatBrandLabel, type DetailVariant, type Price, type ProductDetail } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { NegotiationStrip, type NegotiationData } from '@/components/negotiation-strip';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Props = {
  product: Pick<ProductDetail, 'id' | 'sku_code' | 'name' | 'brand' | 'sub_brand' | 'variants' | 'gst_rate' | 'pieces_per_set'>;
  initialSku: string | null;
  mode: 'warehouse' | 'sales' | 'admin';
  /** Sales/owner only. Never passed for warehouse (the key is simply absent). */
  negotiation?: NegotiationData;
  /** The person may open /claims/new (never a dead-end button). */
  canClaim: boolean;
  /** Customer view: no SKU codes, no staff actions. */
  presenting?: boolean;
};

/**
 * Gallery + colour swatches + price + actions. Picking a colour crossfades to its photos and swaps the active
 * colour SKU in place (no navigation) and keeps the URL shareable via ?color=.
 */
export function ProductShowcase({ product, initialSku, mode, negotiation, canClaim, presenting = false }: Props) {
  const startIndex = Math.max(0, product.variants.findIndex((v) => v.variant_sku === initialSku));
  const [index, setIndex] = useState(startIndex);
  const active: DetailVariant | undefined = product.variants[index];
  const sku = active?.variant_sku ?? product.sku_code;
  const big = mode === 'warehouse';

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
              initial={{ opacity: 0, scale: 0.985 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.26, ease: EASE_ARCH }}
            >
              <Gallery images={active?.images ?? []} alt={`${product.name}${active ? ` in ${active.color_name}` : ''}`} />
            </m.div>
          </AnimatePresence>
        </div>

        <div className="flex flex-col gap-6 md:pt-1">
          <div className="flex flex-col gap-2.5">
            <p className="text-xs font-medium tracking-[0.02em] text-muted tabular-nums" translate="no">
              {presenting ? formatBrandLabel(product.brand) : `${formatBrandLabel(product.brand)} · ${sku}`}
            </p>
            <h1 className="font-display text-3xl leading-[1.02] font-bold tracking-[-0.03em] text-ink sm:text-4xl">{product.name}</h1>
          </div>

          {active?.price ? <PriceBlock price={active.price} gstRate={product.gst_rate} /> : null}

          {product.variants.length > 0 ? (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted">
                Finish: <span className="font-semibold text-ink">{active?.color_name}</span>
              </p>
              <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-3">
                {product.variants.map((v, i) => (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={i === index}
                    aria-label={presenting ? v.color_name : `${v.color_name} (${v.variant_sku})`}
                    title={v.color_name}
                    onClick={() => pick(i)}
                    className={cn(
                      'press size-12 rounded-2xl',
                      i === index ? 'ring-2 ring-gold ring-offset-2 ring-offset-paper' : 'ring-1 ring-ink/15 hover:ring-gold/50',
                    )}
                    style={{ background: v.color_hex ?? 'var(--tint)' }}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {product.pieces_per_set > 1 ? (
            <p className="text-sm text-muted">
              Sold as a set of <span className="font-semibold text-ink tabular-nums">{product.pieces_per_set}</span>
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2.5 pt-1 empty:hidden">
            {canClaim ? (
              <Link
                href={`/claims/new?sku=${encodeURIComponent(sku)}`}
                className={cn(buttonVariants({ variant: big ? 'default' : 'outline', size: big ? 'lg' : 'default' }), big && 'w-full sm:w-auto')}
              >
                <TriangleAlert /> Log a return claim
              </Link>
            ) : null}
            {mode === 'admin' && !presenting ? (
              <Link href={`/admin/products/${product.id}`} className={buttonVariants({ variant: 'dark' })}>
                <Pencil /> Edit product
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      {negotiation ? <NegotiationStrip data={negotiation} variant={active} gstRate={product.gst_rate ?? 18} /> : null}
    </div>
  );
}

/** Drop ".00" on whole-rupee prices; keep paise when present. */
const rupees = (n: number) => formatINR(n, { whole: Number.isInteger(n) });

function PriceBlock({ price, gstRate }: { price: Price; gstRate?: number }) {
  return (
    <div className="border-y border-line py-4">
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
      {gstRate != null ? <p className="mt-1.5 text-xs text-muted tabular-nums">GST {gstRate}% extra</p> : null}
    </div>
  );
}

/** Swipeable multi-angle gallery: scroll-snap track, dots, and thumbnails. Whole photo is always visible. */
function Gallery({ images, alt }: { images: string[]; alt: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  if (images.length === 0) {
    return (
      <div className="flex aspect-[4/5] items-center justify-center rounded-[28px] bg-tint text-sm text-muted sm:aspect-square">
        <span className="flex flex-col items-center gap-2">
          <ImageOff className="size-8" strokeWidth={1.5} /> No photo for this colour yet
        </span>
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
          className="flex aspect-[4/5] snap-x snap-mandatory overflow-x-auto rounded-[28px] bg-tint no-scrollbar sm:aspect-square"
          aria-label="Product photos"
        >
          {images.map((src, i) => (
            <img
              key={src}
              src={src}
              alt={`${alt}, photo ${i + 1} of ${images.length}`}
              loading={i === 0 ? 'eager' : 'lazy'}
              decoding="async"
              className="size-full shrink-0 snap-center object-contain"
            />
          ))}
        </div>
        {images.length > 1 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
            <span className="flex gap-1.5 rounded-full bg-surface/85 px-2.5 py-1.5 backdrop-blur-sm">
              {images.map((src, i) => (
                <span key={src} className={cn('h-1.5 w-1.5 rounded-full bg-ink/20 transition-[width,background-color] duration-300', i === current && 'w-4 bg-gold')} />
              ))}
            </span>
          </div>
        ) : null}
      </div>
      {images.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto no-scrollbar">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => go(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === current ? 'true' : undefined}
              className={cn('press size-16 shrink-0 overflow-hidden rounded-2xl bg-tint', i === current ? 'ring-2 ring-primary ring-offset-2 ring-offset-paper' : 'opacity-75 hover:opacity-100')}
            >
              <img src={src} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
