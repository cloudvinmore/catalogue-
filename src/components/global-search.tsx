'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ImageOff, Loader2, ScanLine, Search, X } from 'lucide-react';
import { formatBrandLabel, type CategoryChip, type SearchHit } from '@/lib/catalogue-shared';

const catHref = (c: string) => `/catalogue?cat=${encodeURIComponent(c)}`;

/**
 * Top-bar search. Focus shows category keyword chips; typing (≥2 chars) shows live matches
 * by name, SKU, colour SKU, category or tag. Enter opens the full catalogue results.
 */
export function GlobalSearch({ categories }: { categories: CategoryChip[] }) {
  const router = useRouter();
  const rootRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  const term = q.trim();
  const active = term.length >= 2;

  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
        if (res.ok) setHits(((await res.json()) as { hits: SearchHit[] }).hits);
      } catch {
        /* aborted or offline: keep previous results */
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
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  function close() {
    setOpen(false);
    inputRef.current?.blur();
  }

  const lower = term.toLowerCase();
  const chipMatches = active ? categories.filter((c) => c.category.toLowerCase().includes(lower)).slice(0, 6) : categories.slice(0, 18);

  return (
    <form
      ref={rootRef}
      role="search"
      className="relative min-w-0 flex-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!term) return;
        close();
        router.push(`/catalogue?q=${encodeURIComponent(term)}`);
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-4 size-[17px] -translate-y-1/2 text-muted" strokeWidth={1.8} aria-hidden />
      <input
        ref={inputRef}
        name="q"
        type="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => e.key === 'Escape' && close()}
        placeholder="Search"
        aria-label="Search products"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="global-search-panel"
        autoComplete="off"
        enterKeyHint="search"
        className="h-11 w-full rounded-full border border-line bg-tint/55 pr-12 pl-11 text-[15px] text-ink transition-[background-color,border-color,box-shadow] duration-200 placeholder:text-muted hover:border-line-strong focus-visible:border-primary focus-visible:bg-surface focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_12%,transparent)] focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none"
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
          className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-ink/5 hover:text-ink"
        >
          <X className="size-4" />
        </button>
      ) : (
        <Link
          href="/scan"
          aria-label="Scan a QR code"
          title="Scan a QR code"
          className="absolute top-1/2 right-1 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-ink transition-colors hover:bg-primary hover:text-on-primary"
        >
          <ScanLine className="size-[18px]" strokeWidth={1.8} />
        </Link>
      )}

      {open ? (
        <div
          id="global-search-panel"
          className="fixed inset-x-3 top-[4.25rem] z-40 max-h-[70dvh] overflow-y-auto rounded-2xl border border-line bg-surface text-ink shadow-float sm:absolute sm:inset-x-auto sm:top-full sm:left-0 sm:mt-2 sm:w-[34rem]"
        >
          {active ? (
            <div className="py-1">
              {loading && hits.length === 0 ? (
                <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted">
                  <Loader2 className="size-4 animate-spin" /> Searching…
                </p>
              ) : hits.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted">No product matches “{term}”. Try a SKU, colour or category.</p>
              ) : (
                <ul>
                  {hits.map((h) => (
                    <li key={h.id}>
                      <Link
                        href={h.matchedVariant ? `/p/${encodeURIComponent(h.matchedVariant)}` : `/products/${h.id}`}
                        onClick={close}
                        className="flex items-center gap-3 px-4 py-2 hover:bg-paper"
                      >
                        <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-paper">
                          {h.thumbUrl ? <img src={h.thumbUrl} alt="" className="size-full object-cover" /> : <ImageOff className="size-4 text-muted" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{h.name}</span>
                          <span className="block text-xs text-muted">
                            {h.matchedVariant ?? h.sku_code} · {formatBrandLabel(h.brand)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {chipMatches.length ? (
                <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
                  {chipMatches.map((c) => (
                    <Link key={c.category} href={catHref(c.category)} onClick={close} className="rounded-full border border-line px-3 py-1 text-sm hover:border-primary">
                      {c.category}
                    </Link>
                  ))}
                </div>
              ) : null}
              <button type="submit" className="flex w-full items-center justify-between border-t border-line px-4 py-3 text-left text-sm font-medium hover:bg-paper">
                See all results for “{term}” <ArrowRight className="size-4" />
              </button>
            </div>
          ) : (
            <div className="px-4 py-3">
              <p className="micro mb-3 text-muted">Browse by category</p>
              {chipMatches.length ? (
                <div className="flex flex-wrap gap-2">
                  {chipMatches.map((c) => (
                    <Link
                      key={c.category}
                      href={catHref(c.category)}
                      onClick={close}
                      className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm hover:border-primary"
                    >
                      {c.category} <span className="text-muted">{c.products}</span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">Categories appear once products are added.</p>
              )}
            </div>
          )}
        </div>
      ) : null}
    </form>
  );
}
