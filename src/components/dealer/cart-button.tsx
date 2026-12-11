'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { ShoppingBag } from 'lucide-react';
import { useCartLines } from '@/components/dealer/use-cart';
import { buttonVariants } from '@/components/ui/button';
import { CountBadge } from '@/components/count-badge';
import { ENQUIRY_EVENT } from '@/lib/dealer/enquiry-storage';
import { cn } from '@/lib/utils';

/** The header's Cart button with the number of items. It bounces when the cart is written to, never on page load. */
export function CartButton() {
  const count = useCartLines().length;
  const icon = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const bump = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      icon.current?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(0.96)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    };
    window.addEventListener(ENQUIRY_EVENT, bump);
    return () => window.removeEventListener(ENQUIRY_EVENT, bump);
  }, []);

  return (
    <Link href="/dealer/enquiry" aria-label={count ? `Cart, ${count} ${count === 1 ? 'item' : 'items'}` : 'Cart, empty'} className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'relative')}>
      <span ref={icon} className="relative grid place-items-center">
        <ShoppingBag aria-hidden />
        <CountBadge n={count} className="absolute -top-2.5 -right-3" />
      </span>
    </Link>
  );
}
