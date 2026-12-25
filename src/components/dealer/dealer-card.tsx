import { ImageOff } from 'lucide-react';
import { ColourAvailability } from '@/components/colour-availability';
import { DealerPriceLine } from '@/components/dealer/dealer-price';
import { WishlistHeart } from '@/components/dealer/wishlist';
import { OutOfStockCardOverlay } from '@/components/out-of-stock-mark';
import { ProductPhoto } from '@/components/product-photo';
import { TapLink } from '@/components/tap-link';
import { BrandMark } from '@/components/ui/badge';
import type { DealerCard } from '@/lib/dealer/catalogue';
import { isOutOfStock } from '@/lib/specs';
import { cn } from '@/lib/utils';

/** A dealer catalogue tile: clean photo, optional brand typography, name, price if there is one, finish dots, this login's reference in small text. No shortlist, no product code. */
export function DealerProductCard({
  card,
  eager = false,
  showBrand = false,
  virtualize = true,
  rise,
  prefetch = false,
}: {
  card: DealerCard;
  eager?: boolean;
  showBrand?: boolean;
  /** False where Back must land on the same spot: a skipped card is only a 300px guess. */
  virtualize?: boolean;
  /** Position in its batch: the tile rises into place, staggered. */
  rise?: number;
  /** Defaults false: avoid prefetching 24+ dynamic product routes while scrolling a grid. `TapLink` fetches the skeleton on touch. */
  prefetch?: boolean;
}) {
  const isPromo = card.isPromo === true;
  const soldOut = isPromo ? card.promoInStock === false : card.stockState === 'out_of_stock' || isOutOfStock(card.availability);
  return (
    // The heart sits on the photo's corner as a sibling of the link: a button is never nested in a link.
    <div
      className={cn('relative flex w-full flex-col', virtualize && '[contain-intrinsic-size:auto_300px] [content-visibility:auto]', rise !== undefined && 'card-rise')}
      style={rise === undefined ? undefined : ({ '--i': rise } as React.CSSProperties)}
    >
    <TapLink href={card.openColour ? `/dealer/products/${card.id}?color=${encodeURIComponent(card.openColour)}` : `/dealer/products/${card.id}`} prefetch={prefetch} draggable={false} className="press group flex w-full flex-1 flex-col">
      <span className="relative block aspect-square overflow-hidden rounded-panel bg-tint shadow-contact after:pointer-events-none after:absolute after:inset-0 after:z-[15] after:rounded-panel after:ring-1 after:ring-black/10 after:ring-inset">
        {card.heroUrl ? (
          <ProductPhoto src={card.heroUrl} alt="" frameAspect={1} draggable={false} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : undefined} decoding="async" imgClassName={soldOut ? 'saturate-[0.42] opacity-90' : undefined} />
        ) : (
          <span className="flex size-full items-center justify-center text-muted">
            <ImageOff className="size-6" aria-label="No photo yet" />
          </span>
        )}
        {soldOut ? <OutOfStockCardOverlay label={isPromo ? 'Sold out' : undefined} /> : null}
        {!soldOut && isPromo ? (
          <span
            className={cn(
              'absolute bottom-2.5 left-2.5 z-20 rounded-tag px-2 py-0.5 text-xs font-semibold tabular-nums',
              card.promoStockVisible != null && card.promoStockVisible <= 2 ? 'bg-gold-soft/95 text-gold-ink ring-1 ring-gold/40' : 'glass text-ink',
            )}
          >
            {card.promoStockVisible != null ? `${card.promoStockVisible} left` : 'Promo · Available'}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 px-0.5 pt-3">
        <span className="flex min-w-0 flex-col gap-0.5">
          {showBrand ? <BrandMark brand={card.brand} /> : null}
          <span className="line-clamp-2 min-h-[2.6em] text-[15px] leading-[1.3] font-semibold tracking-[-0.01em] break-words text-ink group-hover:text-primary">{card.name}</span>
        </span>
        <span className="flex min-w-0 flex-col gap-1.5">
        {/* With a price the reference sits on its line, so a photo of the figure carries it. */}
        {card.price ? (
          <DealerPriceLine price={card.price} traceRef={card.ref} />
        ) : (
          <span className="text-xs text-muted tabular-nums" translate="no">
            Ref · {card.ref}
          </span>
        )}
        <ColourAvailability swatches={card.swatches} />
        </span>
      </span>
    </TapLink>
    <WishlistHeart variant="card" productId={card.id} name={card.name} />
    </div>
  );
}

export const DEALER_GRID = 'grid grid-cols-2 gap-x-3 gap-y-7 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4';
