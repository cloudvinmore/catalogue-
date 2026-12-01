'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ImageOff, Pencil, ScanLine, TriangleAlert } from 'lucide-react';
import type { DetailVariant, Price, ProductDetail } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { BrandBadge } from '@/components/ui/badge';
import { NegotiationStrip, type NegotiationData } from '@/components/negotiation-strip';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Props = {
  product: Pick<ProductDetail, 'id' | 'sku_code' | 'name' | 'brand' | 'sub_brand' | 'variants' | 'gst_rate' | 'pieces_per_set'>;
  initialSku: string | null;
  mode: 'warehouse' | 'sales' | 'admin';
  /** Sales/owner only. Never passed for warehouse (the key is simply absent). */
  negotiation?: NegotiationData;
};

/**
 * Gallery + colour swatches + price + actions. Picking a colour swaps photos and the active
 * colour SKU in place (no navigation) and keeps the URL shareable via ?color=.
 */
export function ProductShowcase({ product, initialSku, mode, negotiation }: Props) {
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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-7 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10 xl:gap-14">
      <div className="-mx-4 md:sticky md:top-24 md:mx-0 md:self-start">
        <Gallery key={active?.id ?? 'none'} images={active?.images ?? []} alt={`${product.name}${active ? ` in ${active.color_name}` : ''}`} />
      </div>

      <div className="flex flex-col gap-6 md:pt-2">
        <div className="flex flex-col gap-3">
          <BrandBadge brand={product.brand} subBrand={product.sub_brand} className="self-start bg-tint/80" />
          <h1 className="font-display text-[38px] leading-[1.02] font-medium tracking-[-0.015em] text-balance md:text-[44px] xl:text-[52px]">{product.name}</h1>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            {active ? <p className="font-medium text-ink-2">{active.color_name}</p> : null}
            <p className={cn('tabular-nums tracking-[0.06em]', big ? 'text-xl font-semibold text-ink' : 'text-[13px] text-muted')}>{sku}</p>
          </div>
        </div>

        {active?.price ? <PriceBlock price={active.price} gstRate={product.gst_rate} /> : null}

        {product.variants.length > 1 ? (
          <div>
            <p className="mb-3 text-sm text-muted">
              <span className="micro mr-2 text-muted">{product.variants.length} colours</span>
              <span className="font-semibold text-ink">{active?.color_name}</span>
            </p>
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2.5">
              {product.variants.map((v, i) => (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={i === index}
                  aria-label={`${v.color_name} (${v.variant_sku})`}
                  title={v.color_name}
                  onClick={() => pick(i)}
                  className={cn(
                    'rounded-full p-[3px] transition-[box-shadow,transform] duration-200 active:scale-95',
                    i === index ? 'shadow-[0_0_0_1.5px_var(--primary)]' : 'shadow-[0_0_0_1px_var(--line)] hover:shadow-[0_0_0_1px_var(--line-strong)]',
                  )}
                >
                  <span className="block size-10 rounded-full ring-1 ring-black/12 ring-inset" style={{ background: v.color_hex ?? '#d9d6d0' }} />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {negotiation ? <NegotiationStrip data={negotiation} variant={active} gstRate={product.gst_rate ?? 18} /> : null}

        {product.pieces_per_set > 1 ? (
          <p className="text-sm">
            <span className="text-muted">Sold as a set of</span> <span className="font-semibold">{product.pieces_per_set}</span>
          </p>
        ) : null}

        <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:flex-wrap">
          <Link
            href={`/claims/new?sku=${encodeURIComponent(sku)}`}
            className={cn(buttonVariants({ variant: big ? 'default' : 'outline', size: big ? 'lg' : 'default' }), big && 'w-full sm:w-auto')}
          >
            <TriangleAlert /> Log a claim
          </Link>
          <Link href="/scan" className={buttonVariants({ variant: 'outline', size: big ? 'lg' : 'default' })}>
            <ScanLine /> Scan next
          </Link>
          {mode === 'admin' ? (
            <Link href={`/admin/products/${product.id}`} className={buttonVariants({ variant: 'dark' })}>
              <Pencil /> Edit product
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Drop ".00" on whole-rupee prices; keep paise when present. */
const rupees = (n: number) => formatINR(n, { whole: Number.isInteger(n) });

function PriceBlock({ price, gstRate }: { price: Price; gstRate?: number }) {
  return (
    <div className="border-y border-line py-5">
      {price.dp != null ? (
        <>
          <p className="micro text-muted">Dealer price</p>
          <p className="mt-2 text-[34px] leading-none font-semibold tracking-[-0.025em] tabular-nums md:text-[38px]">{rupees(price.dp)}</p>
          <p className="mt-2 text-sm text-muted tabular-nums">
            MRP <span className="line-through">{rupees(price.mrp)}</span>
          </p>
        </>
      ) : (
        <>
          <p className="micro text-muted">MRP</p>
          <p className="mt-2 text-[34px] leading-none font-semibold tracking-[-0.025em] tabular-nums md:text-[38px]">{rupees(price.mrp)}</p>
        </>
      )}
      {gstRate != null ? <p className="mt-2 text-xs text-muted tabular-nums">GST {gstRate}% extra</p> : null}
    </div>
  );
}

/** Swipeable multi-angle gallery: scroll-snap track, dots, and thumbnails. Whole photo is always visible. */
function Gallery({ images, alt }: { images: string[]; alt: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  if (images.length === 0) {
    return (
      <div className="flex aspect-[4/5] items-center justify-center border-y border-line bg-surface text-sm text-muted md:rounded-3xl md:border">
        <span className="flex flex-col items-center gap-2">
          <ImageOff className="size-8" /> No photo for this colour yet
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
          className="flex aspect-[4/5] snap-x snap-mandatory overflow-x-auto border-y border-line bg-surface [scrollbar-width:none] md:rounded-3xl md:border"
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
            <span className="flex gap-1.5 rounded-full bg-surface/80 px-2.5 py-1.5 backdrop-blur-sm">
              {images.map((src, i) => (
                <span key={src} className={cn('h-1.5 w-1.5 rounded-full bg-ink/20 transition-[width,background-color] duration-300', i === current && 'w-4 bg-primary')} />
              ))}
            </span>
          </div>
        ) : null}
      </div>
      {images.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:px-0">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => go(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === current ? 'true' : undefined}
              className={cn('size-16 shrink-0 overflow-hidden rounded-xl border bg-surface transition-colors', i === current ? 'border-primary ring-1 ring-primary' : 'border-line hover:border-line-strong')}
            >
              <img src={src} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
