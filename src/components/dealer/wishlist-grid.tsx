'use client';

import Link from 'next/link';
import { Heart } from 'lucide-react';
import { DEALER_GRID, DealerProductCard } from '@/components/dealer/dealer-card';
import { useWishlist } from '@/components/dealer/wishlist';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import type { DealerCard } from '@/lib/dealer/catalogue';

/** The saved designs. Unhearting one takes its tile away at once. */
export function WishlistGrid({ cards }: { cards: DealerCard[] }) {
  const wishlist = useWishlist();
  const shown = wishlist ? cards.filter((c) => wishlist.has(c.id)) : [];
  if (!shown.length) {
    return (
      <EmptyState
        icon={<Heart />}
        title="Your wishlist is empty"
        actions={
          <Link href="/dealer/catalogue" className={buttonVariants()}>
            Browse catalogue
          </Link>
        }
      >
        Save designs you&rsquo;re considering for upcoming orders.
      </EmptyState>
    );
  }
  return (
    <>
      <p className="-mt-3 text-xs text-muted tabular-nums">
        {shown.length} {shown.length === 1 ? 'design' : 'designs'}
      </p>
      <div className={DEALER_GRID}>
        {shown.map((card, i) => (
          <DealerProductCard key={card.id} card={card} eager={i < 4} showBrand virtualize={false} />
        ))}
      </div>
    </>
  );
}
