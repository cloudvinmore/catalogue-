import { ImageOff } from 'lucide-react';
import { ColourAvailability } from '@/components/colour-availability';
import { OutOfStockCardOverlay } from '@/components/out-of-stock-mark';
import { ProductPhoto } from '@/components/product-photo';
import { ShortlistToggle } from '@/components/shortlist';
import { PhotoMark } from '@/components/staff/photo-mark';
import { TapLink } from '@/components/tap-link';
import { BrandMark } from '@/components/ui/badge';
import type { CatalogueCard } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { isOutOfStock } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * Gallery tile: a square photo framed automatically (`ProductPhoto`: whole photo by default, square shots stay a single crisp image
 * with no blur layer, odd shapes sit whole over a soft blurred copy so no legs or backs are cut), a neutral 10% photo outline, then
 * the footer: the brand name in its own typeface when browsing all brands, the product name (two lines at most), the price and the
 * finish dots. The top-left of the photo stays completely clean. On hover the tile lifts 6px, the photo zooms to 106% and its shadow
 * blooms; on a mouse the cursor is the gloved hand. Renders ZERO price markup for Warehouse (`card.price` is absent).
 */
export function ProductCard({
  card,
  eager = false,
  showBrand = false,
  showRecency = false,
  virtualize = true,
  shortlist = true,
  showCode = false,
  prefetch = false,
}: {
  card: CatalogueCard;
  eager?: boolean;
  showBrand?: boolean;
  showRecency?: boolean;
  /** False where Back must land on the same spot: a skipped card is only a 360px guess, so the page above it would shift. */
  virtualize?: boolean;
  /** False where the shortlist is closed to the viewer (the Team app). */
  shortlist?: boolean;
  /** People who identify products by code on a call and see no price (Operations, Digital Marketing). Never while presenting. */
  showCode?: boolean;
  /** Defaults false: avoid prefetching 24+ dynamic product routes while scrolling a grid. `TapLink` fetches the skeleton on touch. */
  prefetch?: boolean;
}) {
  const price = card.price;
  const href = card.openColour ? `/products/${card.id}?color=${encodeURIComponent(card.openColour)}` : `/products/${card.id}`;
  const isPromo = card.isPromo === true;
  const promoStock = isPromo ? Math.max(0, card.promoStockTotal ?? 0) : null;
  const soldOut = isPromo ? promoStock === 0 : card.stockState === 'out_of_stock' || isOutOfStock(card.availability);

  return (
    <div
      className={cn(
        'group relative flex w-full flex-col transition-[translate] duration-500 ease-[var(--ease-arch)] hover:-translate-y-1.5 motion-reduce:hover:translate-y-0',
        virtualize && '[contain-intrinsic-size:auto_360px] [content-visibility:auto]',
      )}
    >
      <div className="relative">
        {/* Out of stock: viewing stays open, shortlisting does not. */}
        {!shortlist || soldOut ? null : (
          <ShortlistToggle
            variant="card"
            item={{ id: card.id, sku_code: card.sku_code, name: card.name, brand: card.brand, heroUrl: card.heroUrl }}
            className="absolute top-2.5 right-2.5 z-20"
          />
        )}
        <TapLink href={href} prefetch={prefetch} data-cursor="view" className="press block">
          <span className="relative block aspect-square overflow-hidden rounded-panel bg-tint shadow-contact transition-shadow duration-500 ease-[var(--ease-arch)] group-hover:shadow-lift after:pointer-events-none after:absolute after:inset-0 after:z-[15] after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset after:transition-[box-shadow] after:duration-300 group-hover:after:ring-gold/45">
            {card.heroUrl ? (
              <ProductPhoto
                src={card.heroUrl}
                alt={card.name}
                frameAspect={1}
                loading={eager ? 'eager' : 'lazy'}
                fetchPriority={eager ? 'high' : undefined}
                decoding="async"
                imgClassName={cn(
                  'transition-transform duration-500 ease-[var(--ease-out)] group-hover:scale-[1.06] motion-reduce:transition-none motion-reduce:group-hover:scale-100',
                  soldOut && 'saturate-[0.42] opacity-90',
                )}
              />
            ) : (
              <span className="flex size-full items-center justify-center text-muted">
                <ImageOff className="size-6" aria-label="No photo yet" />
              </span>
            )}
            {/* Full-product out of stock / promo sold out: hairline mark; corner chrome stays crisp at z-20. */}
            {soldOut ? <OutOfStockCardOverlay label={isPromo ? 'Sold out' : undefined} /> : null}
            {/* Everyone but the owner: the photo mark stays crisp at z-20 above the veil. */}
            {card.ref ? <PhotoMark className="z-20" /> : null}
            {!soldOut && isPromo && promoStock != null ? (
              <span
                className={cn(
                  'absolute bottom-2.5 left-2.5 z-20 rounded-tag px-2 py-0.5 text-xs font-semibold tabular-nums',
                  promoStock <= 2 ? 'bg-gold-soft/95 text-gold-ink ring-1 ring-gold/40' : 'glass text-ink',
                )}
              >
                {promoStock} left
              </span>
            ) : !soldOut && showRecency && card.recency ? (
              <span className="glass absolute bottom-2.5 left-2.5 z-20 rounded-tag px-2 py-0.5 text-xs font-semibold text-ink">{card.recency}</span>
            ) : null}
          </span>
        </TapLink>
      </div>

      <TapLink href={href} prefetch={prefetch} data-cursor="view" className="flex min-w-0 flex-1 flex-col gap-1.5 px-0.5 pt-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          {showBrand ? <BrandMark brand={card.brand} /> : null}
          <span className={cn('line-clamp-2 text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] break-words text-ink transition-colors group-hover:text-primary', price && 'min-h-[2.6em]')}>{card.name}</span>
        </span>

        {/* With a price, the fixed name slot keeps the figures on one line across a row. Without one it would only leave a gap. */}
        <span className="flex min-w-0 flex-col gap-1.5">
        {price ? (
          price.dp != null ? (
            <span className="flex flex-col tabular-nums">
              <span className="flex flex-wrap items-baseline gap-x-1.5">
                <span className="text-sm font-bold text-ink">{formatINR(price.dp, { whole: true })}</span>
                <span className="text-xs text-muted">+ GST</span>
              </span>
              <span className="text-xs leading-4 text-muted">MRP {formatINR(price.mrp, { whole: true })}</span>
            </span>
          ) : (
            <span className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
              <span className="text-sm font-bold text-ink">{formatINR(price.mrp, { whole: true })}</span>
              <span className="text-xs text-muted">GST included</span>
            </span>
          )
        ) : showCode ? (
          <span className="text-[13px] font-medium break-words text-ink-2 tabular-nums" translate="no">
            Code {card.sku_code}
          </span>
        ) : null}
        <ColourAvailability swatches={card.swatches} />
        {/* The person's reference, once per tile and close under the figure, so a photo of the price carries it. */}
        {card.ref ? (
          <span className="text-[11px] leading-none text-muted tabular-nums" translate="no">
            Ref {card.ref}
          </span>
        ) : null}
        </span>
      </TapLink>
    </div>
  );
}
