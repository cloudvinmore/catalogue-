'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ImageOff, Pencil, ScanLine } from 'lucide-react';
import type { DetailVariant, Price, ProductDetail } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Props = {
  product: Pick<ProductDetail, 'id' | 'sku_code' | 'name' | 'brand' | 'sub_brand' | 'variants' | 'gst_rate' | 'pieces_per_set'>;
  initialSku: string | null;
  mode: 'warehouse' | 'sales' | 'admin';
};

/**
 * Gallery + colour swatches + price + actions. Picking a colour swaps photos and the active
 * colour SKU in place (no navigation) and keeps the URL shareable via ?color=.
 */
export function ProductShowcase({ product, initialSku, mode }: Props) {
  const startIndex = Math.max(0, product.variants.findIndex((v) => v.variant_sku === initialSku));
  const [index, setIndex] = useState(startIndex);
  const active: DetailVariant | undefined = product.variants[index];
  const sku = active?.variant_sku ?? product.sku_code;

  function pick(i: number) {
    setIndex(i);
    const url = new URL(window.location.href);
    url.searchParams.set('color', product.variants[i].variant_sku);
    window.history.replaceState(null, '', url);
  }

  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <Gallery key={active?.id ?? 'none'} images={active?.images ?? []} alt={`${product.name}${active ? ` in ${active.color_name}` : ''}`} />

      <div className="flex flex-col gap-3">
        <BrandBadge brand={product.brand} subBrand={product.sub_brand} className="self-start" />
        <h1 className="text-2xl leading-tight font-bold tracking-tight">{product.name}</h1>
        <p className={cn('font-mono text-sm', mode === 'warehouse' ? 'text-lg font-semibold text-ink' : 'text-muted')}>
          {sku}
          {active ? <span className="ml-2 font-sans text-muted">· {active.color_name}</span> : null}
        </p>

        {active?.price ? <PriceBlock price={active.price} gstRate={product.gst_rate} /> : null}

        {product.variants.length > 0 ? (
          <div>
            <p className="mb-2 text-sm">
              Colour: <span className="font-semibold">{active?.color_name}</span>
              <span className="text-muted"> · {product.variants.length} {product.variants.length === 1 ? 'colour' : 'colours'}</span>
            </p>
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2">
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
                    'flex items-center gap-2 rounded-full border border-line bg-surface py-1 pr-3 pl-1 text-sm',
                    i === index && 'border-ink ring-2 ring-ink',
                  )}
                >
                  <span className="size-7 rounded-full border border-black/15" style={{ background: v.color_hex ?? '#d4d4d4' }} />
                  {v.color_name}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <p className="text-sm">
          <span className="text-muted">Pieces per set:</span> <span className="font-semibold">{product.pieces_per_set}</span>
        </p>

        <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap">
          <Link
            href={`/claims/new?sku=${encodeURIComponent(sku)}`}
            className={cn(buttonVariants({ variant: mode === 'warehouse' ? 'default' : 'outline', size: mode === 'warehouse' ? 'lg' : 'default' }), mode === 'warehouse' && 'w-full sm:w-auto')}
          >
            <AlertTriangle /> Log damage / return claim
          </Link>
          <Link href="/scan" className={buttonVariants({ variant: 'outline', size: mode === 'warehouse' ? 'lg' : 'default' })}>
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

function PriceBlock({ price, gstRate }: { price: Price; gstRate?: number }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      {price.dp != null ? (
        <>
          <p className="flex items-baseline gap-2">
            <span className="text-sm font-semibold text-muted">DP</span>
            <span className="text-3xl font-bold tracking-tight">{formatINR(price.dp)}</span>
          </p>
          <p className="text-sm text-muted">
            MRP <span className="line-through">{formatINR(price.mrp)}</span>
          </p>
        </>
      ) : (
        <p className="flex items-baseline gap-2">
          <span className="text-3xl font-bold tracking-tight">{formatINR(price.mrp)}</span>
          <span className="text-sm font-semibold text-muted">MRP</span>
        </p>
      )}
      {gstRate != null ? <p className="mt-1 text-xs text-muted">GST rate {gstRate}%</p> : null}
    </div>
  );
}

/** Swipeable multi-angle gallery: scroll-snap track, dots, and thumbnails. */
function Gallery({ images, alt }: { images: string[]; alt: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  if (images.length === 0) {
    return (
      <div className="flex aspect-square items-center justify-center rounded-lg border border-line bg-white text-sm text-muted">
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
    <div className="flex flex-col gap-2">
      <div className="relative">
        <div
          ref={trackRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
            if (i !== current) setCurrent(i);
          }}
          className="flex aspect-square snap-x snap-mandatory overflow-x-auto rounded-lg border border-line bg-white [scrollbar-width:none]"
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
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
            {images.map((src, i) => (
              <span key={src} className={cn('size-2 rounded-full bg-ink/25', i === current && 'bg-ink')} />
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
              className={cn('size-16 shrink-0 overflow-hidden rounded-md border border-line bg-white', i === current && 'border-ink ring-1 ring-ink')}
            >
              <img src={src} alt="" loading="lazy" className="size-full object-contain" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
