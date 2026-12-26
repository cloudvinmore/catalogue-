'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { brandDot } from '@/components/ui/badge';
import { ScrollRail } from '@/components/ui/scroll-rail';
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
 * visit's lock, the brand on screen, a dealer's visible brands): anything else stored is not rendered. When `verify` is given
 * (dealer scope), nothing renders until the server confirms which stored ids are still in this login's catalogue, so a hidden
 * product never flashes on screen. Photos come from the cards the page has already loaded (`photos`, by product id).
 */
export function RecentlyViewed({
  userId,
  scope,
  brands,
  photos,
  refs,
  verify,
  compact = false,
}: {
  userId: string;
  scope: RecentScope;
  brands: readonly Brand[];
  photos: Record<string, string>;
  refs?: Record<string, string>;
  verify?: (ids: string[]) => Promise<string[]>;
  /** One row of 44px chips, so the grid stays on the first screen (staff). */
  compact?: boolean;
}) {
  // Nothing on the server and during hydration: the list exists only in the browser.
  const raw = useSyncExternalStore(subscribe, readRecentlyViewedRaw, () => null);
  const candidates = useMemo(() => parseRecentlyViewed(raw, userId, scope).filter((i) => brands.includes(i.brand)), [raw, userId, scope, brands]);
  const candidateKey = useMemo(() => candidates.map((i) => i.id).sort().join(','), [candidates]);
  const [verified, setVerified] = useState<{ key: string; ids: Set<string> } | null>(null);

  useEffect(() => {
    if (!verify || !candidateKey) return;
    let cancelled = false;
    verify(candidateKey.split(','))
      .then((allowed) => {
        if (!cancelled) setVerified({ key: candidateKey, ids: new Set(allowed) });
      })
      .catch(() => {
        if (!cancelled) setVerified({ key: candidateKey, ids: new Set() });
      });
    return () => {
      cancelled = true;
    };
  }, [verify, candidateKey]);

  const items = verify ? (verified?.key === candidateKey ? candidates.filter((i) => verified.ids.has(i.id)) : []) : candidates;
  // One or two would only repeat the first tiles of the grid below.
  if (items.length < 3) return null;
  if (compact)
    return (
      <section aria-label="Recently viewed" className="fade-in min-w-0">
        <ScrollRail className="-mx-4 flex items-center gap-2 px-4 py-0.5 md:mx-0 md:px-0">
          <li className="shrink-0 pr-0.5 text-[13px] font-medium text-muted">Recent</li>
          {items.map((i) => (
            <li key={i.id} className="shrink-0">
              <Link href={i.href} prefetch={false} draggable={false} className="press-sm flex h-11 max-w-48 items-center gap-2 rounded-full border border-line bg-surface pr-3.5 pl-1 text-[13px] font-medium text-ink transition-colors hover:border-line-strong">
                <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-tint">
                  {photos[i.id] ? <img src={photos[i.id]} alt="" width={36} height={36} draggable={false} loading="lazy" decoding="async" className="size-full object-cover" /> : <span className={cn('size-2 rounded-full', brandDot[i.brand])} aria-hidden />}
                </span>
                <span className="truncate">{i.name}</span>
              </Link>
            </li>
          ))}
        </ScrollRail>
      </section>
    );
  return (
    <section aria-labelledby="recently-viewed" className="fade-in flex min-w-0 flex-col gap-2.5">
      <h2 id="recently-viewed" className="text-[13px] font-semibold text-ink-2">
        Recently viewed
      </h2>
      <ScrollRail className="-mx-4 flex snap-x scroll-px-4 gap-3 px-4 py-1 md:-mx-8 md:scroll-px-8 md:px-8 lg:mx-0 lg:scroll-px-0 lg:px-0">
        {items.map((i) => (
          <li key={i.id} className="w-24 shrink-0 snap-start sm:w-28">
            <Link href={i.href} prefetch={false} draggable={false} className="press group flex flex-col gap-1.5 rounded-card">
              <span className="relative block aspect-square overflow-hidden rounded-card bg-tint shadow-contact after:pointer-events-none after:absolute after:inset-0 after:rounded-card after:ring-1 after:ring-black/10 after:ring-inset">
                {photos[i.id] ? (
                  <img src={photos[i.id]} alt="" width={112} height={112} draggable={false} loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
                    <span className={cn('size-2 rounded-full', brandDot[i.brand])} aria-hidden />
                    <span translate="no" className="max-w-full text-base leading-tight font-medium break-words text-ink-2">
                      {formatBrandLabel(i.brand)}
                    </span>
                  </span>
                )}
              </span>
              <span className="px-0.5">
                <span className="line-clamp-2 text-xs leading-snug font-medium break-words text-ink group-hover:text-primary">{i.name}</span>
                {refs?.[i.id] ? (
                  <span className="mt-0.5 block truncate text-xs text-muted tabular-nums" translate="no">
                    Ref {refs[i.id]}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ScrollRail>
    </section>
  );
}
