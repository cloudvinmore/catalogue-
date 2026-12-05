'use client';

import { useEffect, useRef } from 'react';
import { ShoppingBag } from 'lucide-react';
import { CART_LAND_EVENT } from '@/components/motion/fly-to-cart';
import { cn } from '@/lib/utils';

// The overshoot lives in the keyframes, so the curve itself only decelerates.
const EASE_SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * The draft counter in the customer strip and the landing spot of the add-to-quote orb (`data-cart-target`). When the orb lands
 * it glows; when the count changes it springs. Web Animations only (no re-render); reduced motion keeps the glow as a fade and
 * drops the spring.
 */
export function CartCount({ count, className }: { count: number; className?: string }) {
  const pill = useRef<HTMLSpanElement>(null);
  const glow = useRef<HTMLSpanElement>(null);
  const last = useRef(count);

  useEffect(() => {
    const onLand = () => {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      glow.current?.animate(
        still
          ? [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }]
          : [
              { opacity: 0, transform: 'scale(0.8)' },
              { opacity: 1, transform: 'scale(1.35)', offset: 0.35 },
              { opacity: 0, transform: 'scale(1.7)' },
            ],
        { duration: 700, easing: EASE_SPRING },
      );
    };
    window.addEventListener(CART_LAND_EVENT, onLand);
    return () => window.removeEventListener(CART_LAND_EVENT, onLand);
  }, []);

  useEffect(() => {
    if (count === last.current) return;
    last.current = count;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    pill.current?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 520, easing: EASE_SPRING });
  }, [count]);

  return (
    <span ref={pill} data-cart-target className={cn('relative inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-surface px-2 text-[11px] font-semibold text-ink tabular-nums ring-1 ring-line', className)}>
      <span ref={glow} aria-hidden className="pointer-events-none absolute -inset-1 rounded-full bg-gold/40 opacity-0 blur-[6px]" />
      <ShoppingBag aria-hidden className="relative size-3 text-primary" strokeWidth={2} />
      <span className="relative">
        {count > 0 ? (
          <>
            {count}
            <span className="sr-only"> {count === 1 ? 'item' : 'items'} in the draft</span>
          </>
        ) : (
          <span className="sr-only">No items in the draft</span>
        )}
      </span>
    </span>
  );
}
