import { Ban } from 'lucide-react';
import { OUT_OF_STOCK } from '@/lib/specs';
import { cn } from '@/lib/utils';

/**
 * How an out-of-stock product shows itself, on the staff and the dealer app alike (`isOutOfStock` in `lib/specs.ts` decides).
 * The photo stays 100% sharp (a blurred photo reads as a slow network, not as a status); what changes is a deep crimson glass
 * badge, the `danger` token deepened with `scrim` (colour-mix, so it follows the tokens), with `on-scrim` text. `danger` is the
 * same in every palette (Gallery Alabaster, VESLA, Wonderwud), and the badge is 92% opaque, so `on-scrim` holds AA contrast
 * (6.2:1 and up) over a white, mid-tone or black photo alike. A product that is out of stock cannot be shortlisted, quoted, put
 * in a cart or enquired about, so the badge and the notice below say "unavailable", never "you can still ...".
 * No price, no customer detail: safe for every role.
 */

/** Deep crimson glass. Shared by the tile badge, the gallery badge and the full-screen photos' badge. */
const BADGE = 'inline-flex items-center gap-1.5 rounded-full border border-on-scrim/25 bg-[color-mix(in_srgb,color-mix(in_srgb,var(--danger)_84%,var(--scrim))_92%,transparent)] px-3 py-1.5 font-semibold tracking-[0.02em] whitespace-nowrap text-on-scrim shadow-float backdrop-blur-md';

/**
 * Catalogue tiles (staff `ProductCard`, dealer `DealerProductCard`): a faint veil over the whole square photo and the badge dead
 * centre. The corners (brand badge, reference tag, forensic mark) are all outside its centre, so nothing collides; an out-of-stock
 * staff tile has no shortlist heart. Put it inside the photo frame (`relative`, `overflow-hidden`); it never takes a touch, so the
 * tile's link still gets the tap.
 */
export function OutOfStockCardOverlay({ className }: { className?: string }) {
  return (
    <span className={cn('pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-scrim/15 p-3', className)}>
      <span className={cn(BADGE, 'text-[11px] sm:text-xs')}>
        <Ban aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />
        {OUT_OF_STOCK}
      </span>
    </span>
  );
}

/**
 * Product page: the badge over the gallery photo (top left) and at the top of the full-screen photos. `decorative` hides it from
 * screen readers where `OutOfStockNotice` already says the same thing on the page.
 */
export function OutOfStockPill({ className, decorative = false }: { className?: string; decorative?: boolean }) {
  return (
    <span aria-hidden={decorative || undefined} className={cn(BADGE, 'text-xs', className)}>
      <Ban aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} />
      {OUT_OF_STOCK}
    </span>
  );
}

/** The second half of the notice, per audience. Staff cannot shortlist or quote it; a dealer cannot enquire about it. */
export const OUT_OF_STOCK_NOTE = 'Unavailable for shortlist or quotation';
export const OUT_OF_STOCK_NOTE_DEALER = 'Unavailable for enquiry right now';

/**
 * Product page: a soft crimson-tinted callout next to the title and price, so the status stays clear while reading prices and the
 * specification, with the photos left sharp. The page offers no shortlist, quote, cart or enquiry action while it shows.
 */
export function OutOfStockNotice({ note = OUT_OF_STOCK_NOTE, className }: { note?: string | null; className?: string }) {
  return (
    <p className={cn('inline-flex items-start gap-2 rounded-field border border-danger/30 bg-danger/[0.07] px-3 py-2 text-xs leading-snug font-medium text-ink', className)}>
      <Ban aria-hidden className="mt-px size-3.5 shrink-0 text-danger" strokeWidth={2.25} />
      <span>
        <span className="font-semibold">Currently out of stock</span>
        {note ? <> · {note}</> : null}
      </span>
    </p>
  );
}
