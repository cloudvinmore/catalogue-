'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Bookmark, X } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { flyToCart, SHORTLIST_TARGET } from '@/components/motion/fly-to-cart';
import { ShortlistSheet } from '@/components/shortlist-sheet';
import { Button } from '@/components/ui/button';
import type { ShortlistItem } from '@/lib/catalogue-shared';
import { MAX_SHORTLIST, readShortlist, scopeShortlistToVisit, SHORTLIST_CLEARED_EVENT, SHORTLIST_KEY, toShortlistItem, writeShortlist } from '@/lib/shortlist-storage';
import { DOCK_ASIDE } from '@/components/ui/task-bar';
import { cn } from '@/lib/utils';

type ShortlistContextValue = {
  items: ShortlistItem[];
  /** False until this tab's storage has been read. */
  ready: boolean;
  has: (id: string) => boolean;
  /** `from` is the tapped control: a newly added piece flies from it to the count. */
  toggle: (item: ShortlistItem, from?: HTMLElement) => void;
  remove: (id: string) => void;
  /** Colour or quantity, changed on the open shortlist. */
  update: (id: string, patch: Pick<ShortlistItem, 'variantId' | 'qty'>) => void;
  clear: () => void;
  syncFromServer: (idsPresent: string[]) => void;
  reviewing: boolean;
  review: (open: boolean) => void;
};

const ShortlistContext = createContext<ShortlistContextValue | null>(null);

/**
 * The cart-first shortlist: up to 12 pieces picked while walking the floor, no price stored in it, kept in this tab only. From it:
 * compare, a Lookbook PDF, or a quotation. `enabled` false (no catalogue access, or Present mode) gives no context at all,
 * so every shortlist control renders nothing; the picks stay in storage for when presenting stops.
 */
export function ShortlistProvider({ enabled = true, visitId = null, children }: { enabled?: boolean; visitId?: string | null; children: React.ReactNode }) {
  const [items, setItems] = useState<ShortlistItem[]>([]);
  const [ready, setReady] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  // Runs before the read below: picks that belong to another customer's visit are gone before they can show.
  useEffect(() => {
    if (scopeShortlistToVisit(visitId)) setItems([]);
  }, [visitId]);

  useEffect(() => {
    if (!enabled) return;
    setItems(readShortlist());
    setReady(true);
    const onStorage = (e: StorageEvent) => {
      if (e.key === SHORTLIST_KEY) setItems(readShortlist());
    };
    const onCleared = () => setItems([]);
    window.addEventListener('storage', onStorage);
    window.addEventListener(SHORTLIST_CLEARED_EVENT, onCleared);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SHORTLIST_CLEARED_EVENT, onCleared);
    };
  }, [enabled]);

  const commit = useCallback((updater: (prev: ShortlistItem[]) => ShortlistItem[]) => {
    setItems((prev) => {
      const next = updater(prev).slice(0, MAX_SHORTLIST);
      writeShortlist(next);
      return next;
    });
  }, []);

  const has = useCallback((id: string) => items.some((x) => x.id === id), [items]);

  const toggle = useCallback(
    (item: ShortlistItem, from?: HTMLElement) => {
      if (items.some((x) => x.id === item.id)) {
        commit((prev) => prev.filter((x) => x.id !== item.id));
        return;
      }
      if (items.length >= MAX_SHORTLIST) {
        showFlash(`Your shortlist is full (${MAX_SHORTLIST} products). Remove one to add another.`);
        return;
      }
      commit((prev) => [...prev, toShortlistItem(item)]);
      // Two frames: the first pick has to put the bar (the landing spot on a phone) on screen.
      if (from) requestAnimationFrame(() => requestAnimationFrame(() => flyToCart(from, SHORTLIST_TARGET)));
    },
    [items, commit],
  );

  const remove = useCallback((id: string) => commit((prev) => prev.filter((x) => x.id !== id)), [commit]);
  const update = useCallback((id: string, patch: Pick<ShortlistItem, 'variantId' | 'qty'>) => commit((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x))), [commit]);
  const clear = useCallback(() => {
    commit(() => []);
    setReviewing(false);
  }, [commit]);
  const syncFromServer = useCallback((idsPresent: string[]) => commit((prev) => prev.filter((x) => idsPresent.includes(x.id))), [commit]);

  return (
    <ShortlistContext.Provider value={enabled ? { items, ready, has, toggle, remove, update, clear, syncFromServer, reviewing, review: setReviewing } : null}>
      {children}
    </ShortlistContext.Provider>
  );
}

export function useShortlist(): ShortlistContextValue | null {
  return useContext(ShortlistContext);
}

export function ShortlistToggle({ item, variant = 'card', iconOnPhone = false, className }: { item: ShortlistItem; variant?: 'card' | 'button'; /** Beside Add to quotation: the quieter button, an icon alone on a phone. */ iconOnPhone?: boolean; className?: string }) {
  const list = useShortlist();
  if (!list) return null;
  const active = list.has(item.id);

  if (variant === 'button') {
    return (
      <Button type="button" size="lg" variant={active || iconOnPhone ? 'outline' : 'default'} onClick={(e) => list.toggle(item, e.currentTarget)} aria-pressed={active} className={className}>
        {active ? <Bookmark className="fill-current" aria-hidden /> : <Bookmark aria-hidden />}
        <span className={cn(iconOnPhone && 'max-md:sr-only')}>{active ? 'On your shortlist' : 'Add to shortlist'}</span>
      </Button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        list.toggle(item, e.currentTarget);
      }}
      aria-pressed={active}
      aria-label={active ? 'Shortlisted' : 'Shortlist'}
      title={active ? 'Remove from shortlist' : 'Add to shortlist'}
      // The button is the whole 44px square; the disc a person sees is smaller, so it covers little of the photo.
      className={cn('press-sm group/pick inline-flex size-11 items-center justify-center rounded-full', className)}
    >
      <span
        aria-hidden
        className={cn(
          'inline-flex size-8 items-center justify-center rounded-full border transition-colors md:size-9',
          active ? 'border-primary bg-primary text-on-primary shadow-contact' : 'glass border-line/80 text-ink group-hover/pick:border-primary/60',
        )}
      >
        <Bookmark className={cn('size-4 md:size-[18px]', active && 'fill-current')} />
      </span>
    </button>
  );
}

/**
 * The one way into the shortlist wherever the floating bar is not on screen: every size from 768px, and on a phone every screen but the
 * two lists people browse. 44px, with the live count on its corner.
 */
export function ShortlistCount() {
  const list = useShortlist();
  const browsing = useBrowsing();
  if (!list || list.items.length === 0) return null;
  const n = list.items.length;
  return (
    <button
      type="button"
      onClick={() => list.review(true)}
      aria-label={`Shortlist, ${n} ${n === 1 ? 'product' : 'products'}`}
      title="Shortlist"
      className={cn(
        'press-sm relative size-11 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink',
        // Where the bar floats it holds the count, unless the page pins its own actions there and the bar has stepped aside.
        browsing ? 'hidden max-md:[body:has([data-task-bar])_&]:flex md:flex' : 'flex',
      )}
    >
      <Bookmark className="size-5" aria-hidden />
      <span data-shortlist-target key={n} className="tick-in absolute top-0.5 right-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-none font-bold text-on-primary tabular-nums ring-2 ring-surface">
        {n}
      </span>
    </button>
  );
}

/**
 * The screens where people walk the furniture and pick. The floating bar exists on these alone, and on phones alone: anywhere else a
 * second bar over the dock would cover someone's work. An allow-list on purpose, so a new screen never gets one by accident.
 */
const BROWSING = [/^\/catalogue\/?$/, /^\/promotions\/?$/, /^\/products\/[^/]+\/?$/, /^\/p\/[^/]+\/?$/];

function useBrowsing(): boolean {
  const pathname = usePathname();
  return BROWSING.some((screen) => screen.test(pathname));
}

/** Room at the end of the page, so the floating bar never covers the last row. */
export function ShortlistSpacer() {
  const list = useShortlist();
  return useBrowsing() && list && list.items.length > 0 ? <div aria-hidden className={cn('h-16 md:hidden', DOCK_ASIDE)} /> : null;
}

export type ShortlistRights = {
  /** create_orders and manage_customers: "Make quotation" is offered. */
  canQuote: boolean;
  /** The customer in session, by display name. */
  customerName: string | null;
};

export const compareHref = (ids: string[]) => `/catalogue/compare?ids=${ids.join(',')}`;
export const lookbookHref = (ids: string[]) => `/catalogue/lookbook?ids=${ids.join(',')}`;

/**
 * The floating bar above the dock (phones, browsing screens) and the shortlist it and the top-bar button open. Compare, Lookbook PDF
 * and the quotation live in the opened shortlist, once.
 */
export function ShortlistBar({ canQuote, customerName }: ShortlistRights) {
  const list = useShortlist();
  const browsing = useBrowsing();
  const pathname = usePathname();
  const review = list?.review;

  useEffect(() => review?.(false), [pathname]); // eslint-disable-line react-hooks/exhaustive-deps -- a followed link closes the sheet

  if (!list) return null;
  const { items } = list;

  return (
    <>
      {browsing && items.length > 0 ? (
        <div role="region" aria-label="Shortlist" className={cn('pointer-events-none fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 flex justify-center md:hidden', DOCK_ASIDE)}>
          <div className="glass pointer-events-auto flex w-full max-w-lg items-center gap-1 rounded-full border border-line/80 p-1.5 pl-2 shadow-float">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <button type="button" onClick={() => list.review(true)} aria-haspopup="dialog" className="press-sm flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full pr-2 pl-1 text-left">
                <span aria-hidden className="flex -space-x-2">
                  {items.slice(0, 4).map((it) => (
                    <span key={it.id} className="inline-flex size-8 shrink-0 overflow-hidden rounded-tag border border-surface bg-tint">
                      {it.heroUrl ? <img src={it.heroUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover object-[50%_80%]" /> : null}
                    </span>
                  ))}
                </span>
                <span className="truncate text-sm font-semibold text-ink">Shortlist</span>
                <span data-shortlist-target key={items.length} className="tick-in inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-on-primary tabular-nums">
                  {items.length}
                </span>
              </button>
              <button type="button" onClick={list.clear} aria-label="Clear shortlist" title="Clear shortlist" className="press-sm flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink">
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <Button onClick={() => list.review(true)} aria-haspopup="dialog" className="shrink-0">
              Review
            </Button>
          </div>
        </div>
      ) : null}

      {items.length > 0 ? <ShortlistSheet canQuote={canQuote} customerName={customerName} /> : null}
    </>
  );
}
