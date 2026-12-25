'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, m } from 'motion/react';
import { ImageOff, ScanLine, Search, X } from 'lucide-react';
import { CustomerResults, useCustomerSearch, type CallerRights } from '@/components/caller-card';
import { ClosestMatchesNote } from '@/components/closest-matches-note';
import { SETTLE } from '@/components/motion/presets';
import { SkeletonRows } from '@/components/ui/skeleton';
import { formatBrandLabel, type CategoryChip, type SearchHit } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { readCustomerQuery } from '@/lib/customer-shared';
import { fetchJson } from '@/lib/net';
import { cn } from '@/lib/utils';

const catHref = (c: string) => `/catalogue?cat=${encodeURIComponent(c)}`;

/** Screens with a search of their own: the top bar leaves its icon out there, so no screen offers two. */
const OWN_SEARCH = ['/', '/promotions', '/customers', '/orders', '/pending', '/admin/products', '/admin/promotions', '/demand', '/ops'];

type Props = {
  categories?: CategoryChip[];
  /** The Customers group: null without manage_customers. Present mode never has it. */
  customers?: CallerRights | null;
  /** A screen facing a customer: products only, no product codes, no scanner. The server limits answers to the locked brand. */
  present?: boolean;
};

/**
 * The one search: products for everyone, and customers (with phone orders) for those who handle them. `UnifiedSearch` is the
 * top bar's icon and drop-down panel; `UnifiedSearchField` is the open field on Home. What is typed travels in POST bodies only.
 */
export function UnifiedSearch(props: Props) {
  const pathname = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  useEffect(close, [pathname, close]);

  if (OWN_SEARCH.includes(pathname)) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Search"
        title="Search"
        aria-expanded={open}
        aria-controls="unified-search-panel"
        onClick={() => setOpen((v) => !v)}
        className="relative flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint"
      >
        <span className="relative grid place-items-center">
          <Search className={cn('size-5 transition-[opacity,scale,filter] duration-200', open && 'scale-25 opacity-0 blur-[4px]')} aria-hidden />
          <X className={cn('absolute size-5 transition-[opacity,scale,filter] duration-200', !open && 'scale-25 opacity-0 blur-[4px]')} aria-hidden />
        </span>
      </button>

      <AnimatePresence>
        {open ? (
          <m.div
            id="unified-search-panel"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
            transition={SETTLE}
            className="fixed inset-x-0 top-14 z-40 border-b border-line bg-paper/95 shadow-float backdrop-blur-md"
          >
            <div className="mx-auto max-h-[calc(100dvh-9rem)] max-w-3xl overflow-y-auto overscroll-contain px-4 py-3 md:px-8">
              <SearchBody {...props} panel onDone={close} />
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function UnifiedSearchField(props: Props) {
  // A new key after an action: the box, and anything a customer typed into it, starts empty again.
  const [round, setRound] = useState(0);
  return <SearchBody key={round} {...props} onDone={() => setRound((n) => n + 1)} />;
}

/** A photo that cannot load says so with an icon instead of leaving a blank square. */
function Thumb({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <ImageOff className="size-4 text-muted" aria-hidden />;
  return <img src={src} alt="" width={56} height={56} loading="lazy" decoding="async" onError={() => setBroken(true)} className="size-full object-cover" />;
}

type Products = { term: string; hits: SearchHit[]; closest: boolean; failed: boolean };

/** Product matches for `term` ('' = ask nothing). `more` asks for up to 24 instead of 8. */
function useProducts(term: string, more: boolean) {
  const [result, setResult] = useState<Products>({ term: '', hits: [], closest: false, failed: false });

  useEffect(() => {
    if (!term) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetchJson('/api/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-idempotent': '1' },
          body: JSON.stringify({ q: term, more }),
          signal: ctrl.signal,
        });
        const body = res.ok ? ((await res.json()) as { hits: SearchHit[]; closest?: boolean }) : null;
        setResult({ term, hits: body?.hits ?? [], closest: Boolean(body?.closest), failed: !body });
      } catch {
        if (!ctrl.signal.aborted) setResult((r) => ({ ...r, term, failed: true })); // offline: keep earlier results, say why
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term, more]);

  return { ...result, loading: Boolean(term) && result.term !== term };
}

function SearchBody({ categories = [], customers = null, present = false, panel = false, onDone }: Props & { panel?: boolean; onDone: () => void }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const [q, setQ] = useState('');
  const [more, setMore] = useState(false);

  const rights = present ? null : customers;
  const term = q.trim();
  const active = term.length >= 2;
  // A whole mobile or GSTIN can only be a person: no product search is spent on it.
  const kind = readCustomerQuery(q).kind;
  const person = kind === 'mobile' || kind === 'gstin';
  const forProducts = active && !(rights && person);
  // The catalogue's address carries the term, so it is offered only without customer access and never for a number or GSTIN.
  const canLink = !rights && !person;
  const products = useProducts(forProducts ? term.slice(0, 60) : '', more);
  const people = useCustomerSearch(q, Boolean(rights));

  useEffect(() => {
    if (!panel) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [panel]);

  function type(value: string) {
    setQ(value);
    setMore(false);
  }

  const hits = forProducts ? products.hits : [];
  // Kept short while there are customers below, so a phone reaches them without a long scroll.
  const shown = more || !people.rows.length ? hits : hits.slice(0, 5);
  const hasMore = Boolean(rights) && !more && !products.closest && (hits.length > shown.length || hits.length === 8);
  const lower = term.toLowerCase();
  const named = categories.filter((c) => c.category.toLowerCase().includes(lower));
  const chips = !active ? (panel ? categories.slice(0, 18) : []) : named.length ? named.slice(0, 6) : forProducts && !products.loading && !hits.length ? categories.slice(0, 6) : [];
  // "WW-CHR-021", "135": a digit in it means a code (or a number), not a name.
  const codes = /\d/.test(term);
  const label = rights ? 'Search products or customers' : 'Search products';

  return (
    <div role="search" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            name="unified-search"
            value={q}
            onChange={(e) => type(e.target.value)}
            // No <form>: Enter must never put what was typed into an address.
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !panel) type('');
              if (e.key !== 'Enter' || !term) return;
              if (!canLink) return inputRef.current?.blur();
              onDone();
              router.push(`/catalogue?q=${encodeURIComponent(term)}`);
            }}
            placeholder={label}
            aria-label={label}
            aria-controls={resultsId}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            className={cn(
              'w-full rounded-full border border-field bg-surface pr-12 pl-11 text-base placeholder-shown:pr-4 text-ink transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden',
              panel ? 'h-11' : 'h-12 shadow-contact',
            )}
          />
          {q ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                type('');
                inputRef.current?.focus();
              }}
              className="hit-44 absolute top-1/2 right-1.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
        {present || !panel ? null : (
          <Link
            href="/scan"
            onClick={onDone}
            aria-label="Scan a QR code"
            className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint"
          >
            <ScanLine className="size-5" aria-hidden />
          </Link>
        )}
      </div>

      <p role="status" className="sr-only">
        {active && !products.loading && !people.looking ? `${shown.length} ${shown.length === 1 ? 'product' : 'products'}${rights ? `, ${people.rows.length} ${people.rows.length === 1 ? 'customer' : 'customers'}` : ''} shown` : ''}
      </p>

      <div id={resultsId} className={cn('flex flex-col gap-4', !active && !chips.length && 'hidden')}>
        {chips.length ? (
          <div role="group" aria-label="Categories" className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <Link key={c.category} href={catHref(c.category)} onClick={onDone} className="press inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-4 text-xs font-medium text-ink hover:border-primary">
                {c.category}
              </Link>
            ))}
          </div>
        ) : null}

        {forProducts ? (
          <section aria-label="Products" className="flex flex-col gap-2">
            {rights ? <h2 className="px-1 text-[13px] font-semibold text-ink-2">Products</h2> : null}
            {products.loading && !hits.length ? (
              <SkeletonRows count={3} label="Searching products" className="rounded-card border border-line bg-surface" />
            ) : products.failed && !hits.length ? (
              <p role="alert" className="px-1 text-sm text-ink-2">
                Search is unavailable. Check your connection.
              </p>
            ) : !hits.length ? (
              <p className="px-1 text-sm break-words text-muted">
                No products match “{term}”. {present ? 'Try a colour or a category.' : 'Try a code, colour or category.'}
              </p>
            ) : (
              <div className="overflow-hidden rounded-card border border-line bg-surface">
                {products.closest && !products.loading ? <ClosestMatchesNote term={term} className="border-b border-line px-4 py-2.5" /> : null}
                <ul className="divide-y divide-line">
                  {shown.map((h) => (
                    <li key={h.id}>
                      <Link
                        href={h.matchedVariant ? `/p/${encodeURIComponent(h.matchedVariant)}` : `/products/${h.id}`}
                        onClick={onDone}
                        className="flex min-h-16 items-center gap-3 px-3 py-2.5 transition-colors hover:bg-tint/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                      >
                        <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint ring-1 ring-black/5">
                          <Thumb key={h.thumbUrl} src={h.thumbUrl} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-sm leading-snug font-semibold break-words text-ink">{h.name}</span>
                          <span className="block truncate text-[13px] text-muted tabular-nums">
                            {formatBrandLabel(h.brand)}
                            {h.stock ? <span className={cn(h.stock === 'Unavailable' && 'font-medium text-danger')}>, {h.stock}</span> : null}
                          </span>
                          {/* A code only helps the person who typed one, or who works by codes and sees no price. */}
                          {!present && (codes || !h.price) ? (
                            <span className="block truncate text-[13px] text-ink-2 tabular-nums" translate="no">
                              Code {h.matchedVariant ?? h.sku_code}
                            </span>
                          ) : null}
                        </span>
                        {h.price ? <span className="shrink-0 text-sm font-semibold text-ink tabular-nums">{formatINR(h.price.dp ?? h.price.mrp, { whole: true })}</span> : null}
                      </Link>
                    </li>
                  ))}
                </ul>
                {hasMore ? (
                  <button type="button" onClick={() => setMore(true)} className="min-h-11 w-full border-t border-line px-4 text-sm font-semibold text-ink hover:bg-tint/50">
                    Show more products
                  </button>
                ) : canLink && !products.closest ? (
                  <Link href={`/catalogue?q=${encodeURIComponent(term)}`} onClick={onDone} className="flex min-h-11 items-center justify-center border-t border-line px-4 text-sm font-semibold text-ink hover:bg-tint/50">
                    See all results
                  </Link>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

        {rights && active ? (
          <section aria-label="Customers" className="flex flex-col gap-2">
            <h2 className="px-1 text-[13px] font-semibold text-ink-2">Customers</h2>
            <CustomerResults search={people} query={q} rights={rights} onDone={onDone} productsFound={hits.length > 0} />
          </section>
        ) : null}
      </div>
    </div>
  );
}
