'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Keeps `data-fade-right` / `data-fade-left` on a sideways-scrolling rail while there is more to scroll to on that side, and removes
 * them at the ends (and whenever everything fits), so `.scroll-fade-x` dims a pill only while it is still partly out of view.
 * Reads the box on scroll and on resize (the rail's own size and its content's); it sets an attribute and renders nothing.
 */
export function useScrollFade(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const more = el.scrollWidth > el.clientWidth + 2;
      el.toggleAttribute('data-fade-right', more && el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
      el.toggleAttribute('data-fade-left', more && el.scrollLeft > 2);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [ref]);
}
