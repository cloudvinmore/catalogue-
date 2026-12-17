'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { brandDot } from '@/components/ui/badge';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { parseRecentlyViewed, readRecentlyViewedRaw, recordRecentlyViewed, RECENTLY_VIEWED_EVENT, type RecentScope } from '@/lib/recently-viewed-storage';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

function subscribe(onChange: () => void) {
  window.addEventListener(RECENTLY_VIEWED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(RECENTLY_VIEWED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Put on a product page: notes that this person opened this product, in this browser only. Renders nothing. */
export function RecordRecentView({ userId, scope, id, sku, name, brand }: { userId: string; scope: RecentScope; id: string; sku: string; name: string; brand: Brand }) {
  useEffect(() => recordRecentlyViewed(userId, scope, { id, sku, name, brand }), [userId, scope, id, sku, name, brand]);
  return null;
}

/**
 * The last products this person opened, as one row above a catalogue grid. `brands` is what that screen may show right now (the
 * visit's lock, the brand on screen, a dealer's assigned brands): anything else stored is not rendered. Photos come from the cards
 * the page has already loaded (`photos`, by product id), so the strip asks the server for nothing; without one a tile is the
 * brand's name.
 */
export function RecentlyViewed({ userId, scope, brands, photos, refs }: { userId: string; scope: RecentScope; brands: readonly Brand[]; photos: Record<string, string>; refs?: Record<string, string> }) {
  // Nothing on the server and during hydration: the list exists only in the browser.
  const raw = useSyncExternalStore(subscribe, readRecentlyViewedRaw, () => null);
  const items = useMemo(() => parseRecentlyViewed(raw, userId, scope), [raw, userId, scope]).filter((i) => brands.includes(i.brand));
  if (!items.length) return null;
  return (
    <section aria-labelledby="recently-viewed" className="fade-in flex min-w-0 flex-col gap-2.5">
      <h2 id="recently-viewed" className="text-[13px] font-semibold text-ink-2">
        Recently viewed
      </h2>
      <ul className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 py-1 no-scrollbar md:-mx-8 md:scroll-px-8 md:px-8 lg:mx-0 lg:scroll-px-0 lg:px-0">
        {items.map((i) => (
          <li key={i.id} className="w-24 shrink-0 snap-start sm:w-28">
            <Link href={i.href} prefetch={false} draggable={false} className="press group flex flex-col gap-1.5 rounded-card">
              <span className="relative block aspect-square overflow-hidden rounded-card bg-tint shadow-contact after:pointer-events-none after:absolute after:inset-0 after:rounded-card after:ring-1 after:ring-black/10 after:ring-inset">
                {photos[i.id] ? (
                  <img src={photos[i.id]} alt="" width={112} height={112} draggable={false} loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
                    <span className={cn('size-2 rounded-full', brandDot[i.brand])} aria-hidden />
                    <span translate="no" className="max-w-full font-display text-base leading-tight font-medium break-words text-ink-2">
                      {formatBrandLabel(i.brand)}
                    </span>
                  </span>
                )}
              </span>
              <span className="px-0.5">
                <span className="line-clamp-2 text-xs leading-snug font-medium break-words text-ink group-hover:text-primary">{i.name}</span>
                {refs?.[i.id] ? (
                  <span className="mt-0.5 block truncate text-[10px] text-muted tabular-nums" translate="no">
                    Ref {refs[i.id]}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
