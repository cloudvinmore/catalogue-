/**
 * A number settling into place after a tap (+ / - on a quantity): it comes in 3px from the direction it moved and fades up from
 * 40%, over 180ms. Web Animations API, so it costs no bundle and never re-renders. Call it from the tap handler only, never on
 * typing. Reduced motion keeps the fade and drops the movement.
 */
export function settle(el: HTMLElement | null, direction: 'up' | 'down' = 'up') {
  if (!el || typeof el.animate !== 'function') return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const from = direction === 'up' ? 'translateY(3px)' : 'translateY(-3px)';
  el.animate(still ? [{ opacity: 0.4 }, { opacity: 1 }] : [{ transform: from, opacity: 0.4 }, { transform: 'none', opacity: 1 }], {
    duration: 180,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  });
}
