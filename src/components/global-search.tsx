'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight, ImageOff, ScanLine, Search, SearchX, WifiOff, X } from 'lucide-react';
import { ClosestMatchesNote } from '@/components/closest-matches-note';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonRows } from '@/components/ui/skeleton';
import { fetchJson } from '@/lib/net';
import { AnimatePresence, m } from 'motion/react';
import { SETTLE } from '@/components/motion/presets';
import { formatBrandLabel, type CategoryChip, type SearchHit } from '@/lib/catalogue-shared';

const catHref = (c: string) => `/catalogue?cat=${encodeURIComponent(c)}`;

/** Screens with a search of their own: the top bar leaves its icon out there, so no screen offers two. */
const OWN_SEARCH = ['/', '/customers', '/orders', '/pending', '/admin/products'];

/**
 * Top-bar search. Focus shows category keyword chips; typing (≥2 chars) shows live matches
 * by name, SKU, colour SKU, category or tag. Enter opens the full catalogue results.
 * `present` (a screen facing a customer): no product codes in the box or the list and no QR scanner shortcut; the server
 * already limits the answers to the screen's locked brand pool.
 */
export function GlobalSearch({ categories, present = false }: { categories: CategoryChip[]; present?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [closest, setClosest] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const term = q.trim();
  const active = term.length >= 2;

  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetchJson(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
        if (res.ok) {
          const body = (await res.json()) as { hits: SearchHit[]; closest?: boolean };
          setHits(body.hits);
          setClosest(Boolean(body.closest));
        }
        setFailed(!res.ok);
      } catch {
        if (!ctrl.signal.aborted) setFailed(true); // offline: keep earlier results, say why nothing new came
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term, active]);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => setOpen(false), [pathname]);

  function close() {
    setOpen(false);
    inputRef.current?.blur();
  }

  const lower = term.toLowerCase();
  const matchedChips = active ? categories.filter((c) => c.category.toLowerCase().includes(lower)).slice(0, 6) : categories.slice(0, 18);
  // Zero results and no category named like the term: popular categories are the way forward.
  const chipMatches = active && !loading && hits.length === 0 && matchedChips.length === 0 ? categories.slice(0, 6) : matchedChips;

  // After the hooks, so they run the same on every screen.
  if (OWN_SEARCH.includes(pathname)) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Search"
        title="Search"
        aria-expanded={open}
        aria-controls="global-search-panel"
        onClick={() => setOpen((v) => !v)}
        className="relative flex size-11 items-center justify-center rounded-full text-ink transition-colors hover:bg-tint"
      >
        <span className="relative grid place-items-center">
          <Search className={`size-[19px] transition-[opacity,scale,filter] duration-200 ${open ? 'scale-25 opacity-0 blur-[4px]' : ''}`} strokeWidth={1.6} aria-hidden />
          <X className={`absolute size-[19px] transition-[opacity,scale,filter] duration-200 ${open ? '' : 'scale-25 opacity-0 blur-[4px]'}`} strokeWidth={1.6} aria-hidden />
        </span>
      </button>

      <AnimatePresence>
      {open ? (
        <m.div
          id="global-search-panel"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
          transition={SETTLE}
          className="fixed inset-x-0 top-14 z-40 border-b border-line bg-paper/95 backdrop-blur-md shadow-float"
        >
          <form
            role="search"
            className="mx-auto max-w-6xl px-4 py-3 md:px-8 lg:px-10"
            onSubmit={(e) => {
              e.preventDefault();
              if (!term) return;
              close();
              router.push(`/catalogue?q=${encodeURIComponent(term)}`);
            }}
          >
            <div className="relative flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" strokeWidth={1.6} aria-hidden />
                <input
                  ref={inputRef}
                  name="q"
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={present ? 'Name, colour or category' : 'Name, SKU, colour or category'}
                  aria-label="Search products"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={open}
                  aria-controls="global-search-results"
                  autoComplete="off"
                  enterKeyHint="search"
                  className="h-11 w-full rounded-full border border-field bg-surface pr-10 pl-11 text-[15px] text-ink transition-[border-color,box-shadow] duration-200 placeholder:text-muted focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_12%,transparent)] focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none"
                />
                {q ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setQ('');
                      setHits([]);
                      inputRef.current?.focus();
                    }}
                    className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink"
                  >
                    <X className="size-4" />
                  </button>
                ) : null}
              </div>
              {present ? null : (
                <Link
                  href="/scan"
                  onClick={close}
                  aria-label="Scan a QR code"
                  className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition-colors hover:bg-tint"
                >
                  <ScanLine className="size-[18px]" strokeWidth={1.6} />
                </Link>
              )}
            </div>

            <div id="global-search-results" className="mt-3 max-h-[60dvh] overflow-y-auto">
              {active ? (
                <div className="rounded-card border border-line bg-surface">
                  {loading && hits.length === 0 ? (
                    <SkeletonRows count={3} label="Searching products" />
                  ) : failed && hits.length === 0 ? (
                    <EmptyState compact icon={<WifiOff />} title="Search could not reach the server">
                      Check the Wi-Fi; results appear as soon as it answers.
                    </EmptyState>
                  ) : hits.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<SearchX />}
                      title={`No products match “${term}”.`}
                      actions={
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setQ('');
                              setHits([]);
                              inputRef.current?.focus();
                            }}
                            className="press inline-flex h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-on-primary hover:bg-primary-hover"
                          >
                            Clear search
                          </button>
                          {present ? null : (
                            <Link href="/scan" onClick={close} className="press inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink hover:bg-tint">
                              <ScanLine className="size-4" aria-hidden /> Scan QR
                            </Link>
                          )}
                        </>
                      }
                    >
                      {present ? 'Check the spelling, or try a colour or one of these categories.' : 'Check the spelling, or try a SKU, colour or one of these categories.'}
                    </EmptyState>
                  ) : (
                    <>
                    {closest && !loading ? <ClosestMatchesNote term={term} className="border-b border-line px-4 py-2.5" /> : null}
                    <ul className="divide-y divide-line">
                      {hits.map((h) => (
                        <li key={h.id}>
                          <Link
                            href={h.matchedVariant ? `/p/${encodeURIComponent(h.matchedVariant)}` : `/products/${h.id}`}
                            onClick={close}
                            className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-tint/50"
                          >
                            <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-panel bg-tint">
                              {h.thumbUrl ? <img src={h.thumbUrl} alt="" className="size-full object-cover" /> : <ImageOff className="size-4 text-muted" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-ink">{h.name}</span>
                              <span className="block text-xs text-muted tabular-nums">
                                {present ? formatBrandLabel(h.brand) : `${h.matchedVariant ?? h.sku_code} · ${formatBrandLabel(h.brand)}`}
                              </span>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    </>
                  )}
                  {chipMatches.length ? (
                    <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
                      {chipMatches.map((c) => (
                        <Link key={c.category} href={catHref(c.category)} onClick={close} className="press inline-flex min-h-9 items-center rounded-full border border-line bg-paper px-3.5 text-xs font-medium text-ink hover:border-primary">
                          {c.category}
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {/* The catalogue page searches exactly, so it would be empty for a term that only has closest matches. */}
                  {closest && hits.length ? null : (
                    <button type="submit" className="flex w-full items-center justify-between border-t border-line px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-tint/50">
                      See all results for “{term}” <ArrowRight className="size-4" />
                    </button>
                  )}
                </div>
              ) : chipMatches.length ? (
                <div className="pt-1 pb-2">
                  <p className="micro mb-2.5 text-muted">Browse by category</p>
                  <div className="flex flex-wrap gap-2">
                    {chipMatches.map((c) => (
                      <Link
                        key={c.category}
                        href={catHref(c.category)}
                        onClick={close}
                        className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line bg-surface px-4 text-xs font-medium text-ink hover:border-primary"
                      >
                        {c.category} <span className="text-muted tabular-nums">{c.products}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="py-2 text-sm text-muted">Categories appear once products are added.</p>
              )}
            </div>
          </form>
        </m.div>
      ) : null}
      </AnimatePresence>
    </div>
  );
}
