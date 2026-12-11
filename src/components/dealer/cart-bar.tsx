'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowRight, ShoppingBag } from 'lucide-react';
import { cartPieces, useCartLines } from '@/components/dealer/use-cart';

const SHOPPING = /^\/dealer\/(catalogue|products|p)(\/|$)/;

/**
 * The floating cart pill above the dock, on the catalogue and product pages only. The block before it keeps the last row of the
 * page clear of the pill. It steps aside while a product page's own "View cart" link is on screen (globals.css, `.cart-float`).
 */
export function CartBar() {
  const pathname = usePathname();
  const lines = useCartLines();
  if (!SHOPPING.test(pathname) || lines.length === 0) return null;
  const pieces = cartPieces(lines);
  return (
    <>
      <div aria-hidden className="h-14" />
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex justify-center px-3">
        <Link href="/dealer/enquiry" className="cart-float press pointer-events-auto inline-flex h-12 max-w-full items-center gap-2.5 rounded-full bg-primary px-5 text-sm font-semibold text-on-primary shadow-float hover:bg-primary-hover">
          <ShoppingBag className="size-4 shrink-0" aria-hidden />
          <span className="truncate tabular-nums">
            Cart · {lines.length} {lines.length === 1 ? 'item' : 'items'} ({pieces} {pieces === 1 ? 'pc' : 'pcs'})
          </span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
      </div>
    </>
  );
}
