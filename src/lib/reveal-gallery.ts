/*
 * Smart scroll for the product page's colour picker (phones only). On a phone the colour swatches sit right under the photo, so
 * most taps happen with the photo already on screen and nothing moves. When the picker was reached after scrolling down, the
 * new colour's photo is above the sticky top bar: this brings it back into view, once, and never when it is already whole.
 * Browser only (reads layout), called from an event handler, never during render.
 */

/** Air kept between the sticky top bar and the photo after a scroll. */
const GAP_PX = 8;
/** Below this the page is the one-column phone layout; from `md` the gallery column is sticky and always on screen. */
const PHONE_QUERY = '(max-width: 767.98px)';
/** A photo within this many pixels of its resting place counts as already there, so a tap never nudges the page. */
const SETTLED_PX = 2;

/** Bottom edge of whatever sticky or fixed bar is stuck to the top of the screen (the staff top bar, the dealer top bar with its safe-area padding). */
function stickyTopInset(): number {
  let inset = 0;
  for (const bar of document.querySelectorAll<HTMLElement>('header')) {
    const box = bar.getBoundingClientRect();
    if (box.height === 0 || box.top > 1 || box.bottom <= 0) continue;
    const position = getComputedStyle(bar).position;
    if (position === 'sticky' || position === 'fixed') inset = Math.max(inset, box.bottom);
  }
  return inset;
}

export type RevealResult = 'scrolled' | 'in-view' | 'skipped';

/**
 * Scrolls the gallery's photo frame back under the sticky top bar when any of it is clipped there or runs off the bottom of the
 * screen. `container` is the gallery column; the frame is its last `[data-gallery-stage]` (the incoming colour while two
 * galleries crossfade). Honours `prefers-reduced-motion`. Returns what it did so callers and checks can tell.
 */
export function revealGallery(container: Element | null): RevealResult {
  if (!container || typeof window === 'undefined' || !window.matchMedia(PHONE_QUERY).matches) return 'skipped';
  const frames = container.querySelectorAll('[data-gallery-stage]');
  const frame = frames.length ? frames[frames.length - 1] : container;

  const box = frame.getBoundingClientRect();
  const inset = stickyTopInset();
  // Whole photo between the top bar and the bottom of the screen: the screen stays exactly where it is.
  const clipped = box.top < inset - 1 || box.bottom > window.innerHeight + 1;
  if (!clipped) return 'in-view';

  const delta = box.top - (inset + GAP_PX);
  if (Math.abs(delta) <= SETTLED_PX) return 'in-view';

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: reduced ? 'auto' : 'smooth' });
  return 'scrolled';
}
