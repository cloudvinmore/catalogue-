'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Heart } from 'lucide-react';
import { setDealerWishlist } from '@/app/(dealer-app)/dealer/wishlist/actions';
import { showFlash } from '@/components/flash';
import { buttonVariants } from '@/components/ui/button';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';

type Wishlist = { has: (productId: string) => boolean; toggle: (productId: string) => void };

const Context = createContext<Wishlist | null>(null);

/** Null while there is no wishlist to show (059 not applied, or the terms are not accepted): hearts and the tile are left out. */
export const useWishlist = () => useContext(Context);

/**
 * One saved set for the whole dealer app, read once by the layout. Every heart (cards, "Show more", similar products, the
 * product page) reads and changes this set, so they agree without a query or a refresh each.
 */
export function WishlistProvider({ initial, children }: { initial: string[] | null; children: React.ReactNode }) {
  const stamp = initial?.join(',') ?? null;
  const [state, setState] = useState(() => ({ stamp, ids: new Set(initial ?? []) }));
  // The layout read again (a price toggle, a refresh): what the server holds wins.
  if (state.stamp !== stamp) setState({ stamp, ids: new Set(initial ?? []) });
  const busy = useRef(new Set<string>());

  const set = useCallback((productId: string, on: boolean) => {
    setState((s) => {
      const ids = new Set(s.ids);
      if (on) ids.add(productId);
      else ids.delete(productId);
      return { ...s, ids };
    });
  }, []);

  const value = useMemo<Wishlist>(
    () => ({
      has: (id) => state.ids.has(id),
      toggle: (id) => {
        if (busy.current.has(id)) return;
        busy.current.add(id);
        const on = !state.ids.has(id);
        set(id, on);
        void runSafeAction(() => setDealerWishlist({ productId: id, on })).then((result) => {
          busy.current.delete(id);
          if (result.ok) return;
          set(id, !on);
          showFlash(result.error);
        });
      },
    }),
    [state.ids, set],
  );

  return <Context.Provider value={initial === null ? null : value}>{children}</Context.Provider>;
}

/**
 * `card`: the corner of a tile's photo (a sibling of the tile's link, never inside it). `button`: beside the product page's
 * actions. Stays usable on an out-of-stock design.
 */
export function WishlistHeart({ productId, name, variant }: { productId: string; name: string; variant: 'card' | 'button' }) {
  const wishlist = useWishlist();
  if (!wishlist) return null;
  const saved = wishlist.has(productId);
  const icon = <Heart aria-hidden strokeWidth={1.75} className={cn('transition-[fill,color] duration-200 motion-reduce:transition-none', saved ? 'fill-current text-primary' : 'fill-transparent')} />;
  const shared = {
    type: 'button' as const,
    'aria-pressed': saved,
    'aria-label': `Wishlist ${name}`,
    title: saved ? 'Saved to your wishlist' : 'Save to your wishlist',
    onClick: () => wishlist.toggle(productId),
  };
  if (variant === 'button') {
    return (
      <button {...shared} className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'w-12 shrink-0 px-0')}>
        {icon}
      </button>
    );
  }
  return (
    <button {...shared} className="press-sm group/heart absolute top-1 right-1 z-20 grid size-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-primary">
      <span className="glass grid size-8 place-items-center rounded-full text-ink shadow-sheen [&_svg]:size-4">{icon}</span>
    </button>
  );
}
