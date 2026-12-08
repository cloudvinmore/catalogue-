/**
 * The add-to-quote flight: a small luminous orb leaves the button and arcs into the draft counter in the customer strip
 * (`[data-cart-target]`), then `indfurn:cart-land` fires so the counter can glow. The shortlist uses the same flight into
 * its own count (`SHORTLIST_TARGET`), which does not fire the draft counter's event. Web Animations API on a throwaway element:
 * no bundle, no React render, transform and opacity only. The orb takes the button's own palette (VESLA terracotta, Wonderwud
 * forest and brass). Reduced motion, or no visible counter, skips the flight and only fires the landing.
 */
export const CART_LAND_EVENT = 'indfurn:cart-land';
export const SHORTLIST_TARGET = '[data-shortlist-target]';
const CART_TARGET = '[data-cart-target]';

const FLIGHT_MS = 560;
const ORB = 18;

function land(selector: string) {
  if (selector === CART_TARGET) window.dispatchEvent(new CustomEvent(CART_LAND_EVENT));
}

function visibleTarget(selector: string): DOMRect | null {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return r;
  }
  return null;
}

export function flyToCart(from: HTMLElement | null, selector: string = CART_TARGET) {
  if (!from || typeof from.animate !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return land(selector);
  const target = visibleTarget(selector);
  if (!target) return land(selector);

  const a = from.getBoundingClientRect();
  const x0 = a.left + a.width / 2 - ORB / 2;
  const y0 = a.top + a.height / 2 - ORB / 2;
  const x1 = target.left + target.width / 2 - ORB / 2;
  const y1 = target.top + target.height / 2 - ORB / 2;
  // Control point above both ends: a quadratic arc, sampled so the path curves instead of bending once.
  const cx = (x0 + x1) / 2 + (x1 - x0) * 0.15;
  const cy = Math.min(y0, y1) - Math.max(80, Math.abs(x1 - x0) * 0.25);

  const css = getComputedStyle(from);
  const primary = css.getPropertyValue('--primary').trim() || '#1c1917';
  const gold = css.getPropertyValue('--gold').trim() || '#b88746';

  const orb = document.createElement('span');
  orb.setAttribute('aria-hidden', 'true');
  Object.assign(orb.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${ORB}px`,
    height: `${ORB}px`,
    borderRadius: '9999px',
    pointerEvents: 'none',
    zIndex: '9998',
    background: `radial-gradient(circle at 35% 30%, #fff 0 18%, ${gold} 45%, ${primary} 100%)`,
    boxShadow: `0 0 0 3px color-mix(in srgb, ${gold} 30%, transparent), 0 0 22px 6px color-mix(in srgb, ${gold} 55%, transparent)`,
    willChange: 'transform, opacity',
  });
  document.body.appendChild(orb);

  const steps = 14;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
    const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
    const scale = i === 0 ? 0.4 : 1.15 - t * 0.6;
    frames.push({ offset: t, transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(2)})`, opacity: t > 0.9 ? 0.5 : 1 });
  }

  const flight = orb.animate(frames, { duration: FLIGHT_MS, easing: 'cubic-bezier(0.45, 0, 0.25, 1)', fill: 'forwards' });
  const done = () => {
    orb.remove();
    land(selector);
  };
  flight.onfinish = done;
  flight.oncancel = done;
}
