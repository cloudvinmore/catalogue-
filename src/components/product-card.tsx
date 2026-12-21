import Link from 'next/link';
import { ImageOff } from 'lucide-react';
import { RefTag } from '@/components/dealer/ref-tag';
import { OutOfStockCardOverlay } from '@/components/out-of-stock-mark';
import { ShortlistToggle } from '@/components/shortlist';
import { PhotoMark } from '@/components/staff/photo-mark';
import { BrandBadge } from '@/components/ui/badge';
import type { CatalogueCard } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { isOutOfStock } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * Gallery tile: a square photo cropped low (brochure shots carry their headline at the top, so the crop keeps the furniture and
 * drops the title), a neutral 10% photo outline, then the name (two lines at most), the price and the finish dots. When browsing
 * all brands, a small glass brand badge sits on the photo. On hover the tile lifts 6px, the photo zooms to 106% and its shadow
 * blooms; on a mouse the cursor is the gloved hand. Renders ZERO price markup for Warehouse (`card.price` is absent).
 */
export function ProductCard({
  card,
  eager = false,
  showBrand = false,
  showRecency = false,
  virtualize = true,
  shortlist = true,
}: {
  card: CatalogueCard;
  eager?: boolean;
  showBrand?: boolean;
  showRecency?: boolean;
  /** False where Back must land on the same spot: a skipped card is only a 360px guess, so the page above it would shift. */
  virtualize?: boolean;
  /** False where the shortlist is closed to the viewer (the Team app). */
  shortlist?: boolean;
}) {
  const shown = card.swatches.slice(0, 5);
  const extra = card.swatches.length - shown.length;
  const price = card.price;
  const soldOut = card.stockState === 'out_of_stock' || isOutOfStock(card.availability);

  return (
    <div
      className={cn(
        'group relative flex w-full flex-col transition-[translate] duration-500 ease-[var(--ease-arch)] hover:-translate-y-1.5 motion-reduce:hover:translate-y-0',
        virtualize && '[contain-intrinsic-size:auto_360px] [content-visibility:auto]',
      )}
    >
      <div className="@container relative">
        {/* Out of stock: a product can be looked at but not shortlisted (the server refuses it in a quote too). */}
        {soldOut || !shortlist ? null : (
          <ShortlistToggle
            variant="card"
            item={{ id: card.id, sku_code: card.sku_code, name: card.name, brand: card.brand, heroUrl: card.heroUrl }}
            // On a narrow tile the button keeps just its icon, so it never covers the brand badge.
            className={cn('absolute top-2.5 right-2.5 z-20', showBrand && '@max-[13rem]:w-7 @max-[13rem]:px-0 @max-[13rem]:after:-inset-x-2 @max-[13rem]:max-md:w-8 @max-[13rem]:max-md:after:-inset-x-1.5 @max-[13rem]:[&>span]:hidden')}
          />
        )}
        <Link
          href={`/products/${card.id}`}
          data-cursor="view"
          className="press block"
        >
          <span className="relative block aspect-square overflow-hidden rounded-panel bg-tint shadow-contact transition-shadow duration-500 ease-[var(--ease-arch)] group-hover:shadow-lift after:pointer-events-none after:absolute after:inset-0 after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset after:transition-[box-shadow] after:duration-300 group-hover:after:ring-gold/45">
            {card.heroUrl ? (
              <img
                src={card.heroUrl}
                alt={card.name}
                loading={eager ? 'eager' : 'lazy'}
                decoding="async"
                className={cn(
                  'size-full object-cover object-[50%_82%] transition-transform duration-500 ease-[var(--ease-out)] group-hover:scale-[1.06] motion-reduce:transition-none motion-reduce:group-hover:scale-100',
                  // Sharp but subtly desaturated: never blurred, so the furniture silhouette stays refined.
                  soldOut && 'opacity-90 saturate-[0.3]',
                )}
              />
            ) : (
              <span className="flex size-full items-center justify-center text-muted">
                <ImageOff className="size-6" strokeWidth={1.5} aria-label="No photo yet" />
              </span>
            )}
            {/* Out of stock: subtle veil and quiet matte obsidian micro-pill at bottom-left, clear of every corner mark and furniture centre. */}
            {soldOut ? <OutOfStockCardOverlay /> : null}
            {/* Everyone but the owner: the forensic mark over the photo, and where the tile is wide enough, the reference at the bottom right. */}
            {card.ref ? <PhotoMark className={soldOut ? 'z-10' : undefined} /> : null}
            {showBrand ? <BrandBadge brand={card.brand} className="absolute top-2.5 left-2.5 z-10" /> : null}
            {!soldOut && showRecency && card.recency ? (
              <span className="glass absolute bottom-2.5 left-2.5 z-10 rounded-tag px-2 py-0.5 text-[11px] font-semibold text-ink">{card.recency}</span>
            ) : null}
            {/* Hidden on narrow tiles (two-up phones), where it would meet the badge at the bottom left: the line under the name carries it there. */}
            {card.ref ? <RefTag code={card.ref} className="absolute right-2.5 bottom-2.5 z-10 hidden @min-[16rem]:block" /> : null}
          </span>
        </Link>
      </div>

      <Link href={`/products/${card.id}`} data-cursor="view" className="flex flex-1 flex-col gap-1.5 px-0.5 pt-3.5">
        <span className="line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] text-ink transition-colors group-hover:text-primary">{card.name}</span>

        {price ? (
          <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <span className="text-sm font-bold text-ink">{formatINR(price.dp ?? price.mrp, { whole: true })}</span>
            <span className="text-[11px] text-muted">{price.dp != null ? '+ GST' : 'GST included'}</span>
            {price.dp != null ? <span className="text-[11px] text-muted">MRP {formatINR(price.mrp, { whole: true })}</span> : null}
            {/* Beside the figure, so a photo of the price alone carries it. */}
            {card.ref ? (
              <span className="text-[11px] font-medium text-muted" translate="no">
                Ref · {card.ref}
              </span>
            ) : null}
          </span>
        ) : card.ref ? (
          // Price-free logins: right under the name.
          <span className="text-[11px] font-medium text-muted tabular-nums" translate="no">
            Ref · {card.ref}
          </span>
        ) : null}

        {shown.length ? (
          <span className="mt-0.5 flex min-w-0 items-center gap-2 text-[11px] text-muted">
            <span className="flex shrink-0 items-center gap-1" aria-label={`${card.swatches.length} ${card.swatches.length === 1 ? 'colour' : 'colours'}`}>
              {shown.map((s, i) => (
                <span
                  key={`${s.name}-${i}`}
                  title={s.outOfStock ? `${s.name} (out of stock)` : s.name}
                  className={cn(
                    'relative size-3 overflow-hidden rounded-full ring-1',
                    i === 0 ? 'ring-gold' : 'ring-ink/25',
                    s.outOfStock && 'opacity-50',
                  )}
                  style={{ background: s.hex ?? 'var(--tint)' }}
                >
                  {s.outOfStock ? <span aria-hidden className="absolute inset-0 m-auto h-[1.5px] w-4 -rotate-45 bg-ink shadow-[0_0_0_1px_var(--paper)]" /> : null}
                </span>
              ))}
              {extra > 0 ? <span className="ml-0.5 tabular-nums">+{extra}</span> : null}
            </span>
          </span>
        ) : null}
      </Link>
    </div>
  );
}
