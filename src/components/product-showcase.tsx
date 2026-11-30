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
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:gap-10">
      <div className="md:sticky md:top-24 md:self-start">
        <Gallery key={active?.id ?? 'none'} images={active?.images ?? []} alt={`${product.name}${active ? ` in ${active.color_name}` : ''}`} />
      </div>

      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2.5">
          <BrandBadge brand={product.brand} subBrand={product.sub_brand} className="self-start border border-line" />
          <h1 className="text-[28px] leading-tight font-semibold md:text-[34px]">{product.name}</h1>
          <div>
            {active ? <p className="font-medium">{active.color_name}</p> : null}
            <p className={cn('font-mono tabular-nums', big ? 'text-xl font-semibold' : 'text-sm text-muted')}>{sku}</p>
          </div>
        </div>

        {active?.price ? <PriceBlock price={active.price} gstRate={product.gst_rate} /> : null}

        {product.variants.length > 1 ? (
          <div>
            <p className="mb-2.5 text-sm text-muted">
              {product.variants.length} colours. Selected: <span className="font-semibold text-ink">{active?.color_name}</span>
            </p>
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-3">
              {product.variants.map((v, i) => (
                <button
                  key={v.id}
                  type="button"
                  role="radio"
                  aria-checked={i === index}
                  aria-label={`${v.color_name} (${v.variant_sku})`}
                  title={v.color_name}
                  onClick={() => pick(i)}
                  className={cn('rounded-full p-1 transition-shadow', i === index ? 'ring-2 ring-ink' : 'ring-1 ring-line-strong hover:ring-ink/50')}
                >
                  <span className="block size-9 rounded-full ring-1 ring-black/15 ring-inset" style={{ background: v.color_hex ?? '#d9d6d0' }} />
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
    <div>
      {price.dp != null ? (
        <>
          <p className="flex items-baseline gap-2">
            <span className="text-4xl font-semibold tracking-tight tabular-nums">{rupees(price.dp)}</span>
            <span className="text-sm text-muted">dealer price</span>
          </p>
          <p className="mt-0.5 text-sm text-muted tabular-nums">
            MRP <span className="line-through">{rupees(price.mrp)}</span>
          </p>
        </>
      ) : (
        <p className="flex items-baseline gap-2">
          <span className="text-4xl font-semibold tracking-tight tabular-nums">{rupees(price.mrp)}</span>
          <span className="text-sm text-muted">MRP</span>
        </p>
      )}
      {gstRate != null ? <p className="mt-1 text-xs text-muted">GST {gstRate}% extra</p> : null}
    </div>
  );
}

/** Swipeable multi-angle gallery: scroll-snap track, dots, and thumbnails. Whole photo is always visible. */
function Gallery({ images, alt }: { images: string[]; alt: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  if (images.length === 0) {
    return (
      <div className="flex aspect-[4/5] items-center justify-center rounded-3xl border border-line bg-white text-sm text-muted">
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
          className="flex aspect-[4/5] snap-x snap-mandatory overflow-x-auto rounded-3xl border border-line bg-white [scrollbar-width:none]"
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
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
            {images.map((src, i) => (
              <span key={src} className={cn('size-1.5 rounded-full bg-ink/25', i === current && 'w-4 bg-ink')} />
            ))}
          </div>
        ) : null}
      </div>
      {images.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {images.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => go(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-current={i === current ? 'true' : undefined}
              className={cn('size-16 shrink-0 overflow-hidden rounded-xl border border-line bg-white', i === current && 'border-ink ring-1 ring-ink')}
            >
              <img src={src} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
