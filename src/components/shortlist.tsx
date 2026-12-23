'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { Bookmark, Check, ListChecks, ListPlus, X } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { flyToCart, SHORTLIST_TARGET } from '@/components/motion/fly-to-cart';
import { MakeQuotation } from '@/components/shortlist-quote';
import { ShortlistSheet } from '@/components/shortlist-sheet';
import { Button } from '@/components/ui/button';
import type { ShortlistItem } from '@/lib/catalogue-shared';
import { MAX_COMPARE, MAX_SHORTLIST, readShortlist, scopeShortlistToVisit, SHORTLIST_CLEARED_EVENT, SHORTLIST_KEY, toShortlistItem, writeShortlist } from '@/lib/shortlist-storage';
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

/** A phone's product page pins its own actions where this bar would float: never both (`data-product-bar`). */
const UNDER_PRODUCT_BAR = 'max-md:[body:has([data-product-bar])_&]:hidden';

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
        {active ? <Check aria-hidden /> : <ListPlus aria-hidden />}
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
      className={cn(
        // Phones: a small round icon with a 44px touch area. From 768px: a short pill with its word.
        'press-sm inline-flex size-8 items-center justify-center gap-1 rounded-full text-[11px] font-medium transition-colors after:absolute after:-inset-1.5',
        'md:h-7 md:w-auto md:px-2 md:after:inset-x-0 md:after:-inset-y-2',
        active ? 'border border-primary bg-primary text-on-primary shadow-contact' : 'glass border border-line/80 text-ink hover:border-primary/60',
        className,
      )}
    >
      <Bookmark className={cn('size-4 md:size-3.5', active && 'fill-current')} aria-hidden />
      <span className="hidden md:inline">{active ? 'Added' : 'Shortlist'}</span>
    </button>
  );
}

/** Top bar, tablets and wider (a phone's top bar is full; its count is on the shortlist bar). */
export function ShortlistCount() {
  const list = useShortlist();
  if (!list || list.items.length === 0) return null;
  const n = list.items.length;
  return (
    <button
      type="button"
      onClick={() => list.review(true)}
      aria-label={`Shortlist, ${n} ${n === 1 ? 'product' : 'products'}`}
      title="Shortlist"
      className="press-sm hidden h-11 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink md:flex"
    >
      <ListChecks className="icon-strong size-5" aria-hidden />
      <span data-shortlist-target key={n} className="tick-in inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] text-on-primary tabular-nums">
        {n}
      </span>
    </button>
  );
}

/** Screens that are doing their own job with the picks, or have nothing to do with them. */
const NO_BAR = ['/catalogue/compare', '/catalogue/lookbook', '/admin', '/orders', '/customers/new', '/pending', '/team', '/account'];

function useBarShown(): boolean {
  const list = useShortlist();
  const pathname = usePathname();
  return Boolean(list && list.items.length > 0 && !NO_BAR.some((p) => pathname === p || pathname.startsWith(`${p}/`)));
}

/** Room at the end of the page, so the floating bar never covers the last row. */
export function ShortlistSpacer() {
  return useBarShown() ? <div aria-hidden className={cn('h-20', UNDER_PRODUCT_BAR)} /> : null;
}

export type ShortlistRights = {
  /** create_orders and manage_customers: "Make quotation" is offered. */
  canQuote: boolean;
  /** The customer in session, by display name. */
  customerName: string | null;
};

export const compareHref = (ids: string[]) => `/catalogue/compare?ids=${ids.join(',')}`;
export const lookbookHref = (ids: string[]) => `/catalogue/lookbook?ids=${ids.join(',')}`;

/** The floating bar above the dock, and the review sheet it (or the top-bar count) opens. */
export function ShortlistBar({ canQuote, customerName }: ShortlistRights) {
  const list = useShortlist();
  const shown = useBarShown();
  const pathname = usePathname();
  const review = list?.review;

  useEffect(() => review?.(false), [pathname]); // eslint-disable-line react-hooks/exhaustive-deps -- a followed link closes the sheet

  if (!list) return null;
  const { items } = list;
  const ids = items.map((i) => i.id);
  const many = items.length > MAX_COMPARE;
  const action = 'press-sm inline-flex h-11 items-center justify-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-[13px] font-semibold whitespace-nowrap text-ink transition-colors hover:border-primary hover:bg-tint';

  return (
    <>
      {shown ? (
        <div role="region" aria-label="Shortlist" className={cn('pointer-events-none fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-20 flex justify-center lg:bottom-28', UNDER_PRODUCT_BAR)}>
          {/* One row at every size: on a phone the actions live in the sheet, so the bar covers as little of the page as it can. */}
          <div className="glass pointer-events-auto flex w-full max-w-2xl items-center gap-2 rounded-panel border border-line/80 p-2 shadow-float">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <button type="button" onClick={() => list.review(true)} aria-haspopup="dialog" className="press-sm flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-full pr-2 pl-1 text-left">
                <span aria-hidden className="flex -space-x-2">
                  {items.slice(0, 4).map((it) => (
                    <span key={it.id} className="inline-flex size-8 shrink-0 overflow-hidden rounded-tag border border-surface bg-tint">
                      {it.heroUrl ? <img src={it.heroUrl} alt="" className="size-full object-cover object-[50%_80%]" /> : null}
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
            <button type="button" onClick={() => list.review(true)} aria-haspopup="dialog" className={cn(action, 'shrink-0 border-primary bg-primary px-4 text-on-primary hover:bg-primary-hover sm:hidden')}>
              Review
            </button>
            <div className="hidden shrink-0 gap-1.5 sm:flex">
              {many ? (
                <button type="button" onClick={() => list.review(true)} aria-haspopup="dialog" className={action}>
                  Compare
                </button>
              ) : (
                <Link href={compareHref(ids)} className={action}>
                  Compare
                </Link>
              )}
              <Link href={lookbookHref(ids)} className={action}>
                Lookbook PDF
              </Link>
              {canQuote ? <MakeQuotation items={items} customerName={customerName} compact /> : null}
            </div>
          </div>
        </div>
      ) : null}

      {items.length > 0 ? <ShortlistSheet canQuote={canQuote} customerName={customerName} /> : null}
    </>
  );
}
