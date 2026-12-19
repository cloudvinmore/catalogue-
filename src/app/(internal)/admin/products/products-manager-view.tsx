'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from '@/components/app-link';
import { useSearchParams } from 'next/navigation';
import { ImageOff, SearchX } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { Pills } from '@/components/filter-pills';
import { StatusDot } from '@/components/ledger';
import { SearchField } from '@/components/search-field';
import { Badge, BrandBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel, parseBrand } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock } from '@/lib/specs';
import { BRANDS } from '@/lib/types';
import { cn } from '@/lib/utils';
import { setProductAvailability } from './actions';
import type { ProductListRow } from './product-list-rows';
import { ADMIN_PRODUCTS_PATH, buildProductsFilterSearch, withAdminProductsReturn } from './return-href';

const PAGE = 40;
/** The A to Z rail and letter headings only appear with more than this many products (nothing to jump over in a short list). */
const RAIL_MIN = 8;
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] as const;

type Sort = 'az' | 'recent';

/** The heading a product sits under: its first letter A to Z (accents dropped), else `#`. */
function letterOf(name: string): string {
  const c = name.trim().normalize('NFD').charAt(0).toUpperCase();
  return c >= 'A' && c <= 'Z' ? c : '#';
}

const byName = (a: ProductListRow, b: ProductListRow) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }) || a.sku_code.localeCompare(b.sku_code);

/** Right-edge A to Z rail: tap a letter or drag along it. Letters with no product are dimmed and ignored. */
function LetterRail({ available, active, onPick }: { available: ReadonlySet<string>; active: string | null; onPick: (letter: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  function letterAt(clientY: number): string | null {
    const box = ref.current?.getBoundingClientRect();
    if (!box || box.height === 0) return null;
    const i = Math.min(LETTERS.length - 1, Math.max(0, Math.floor(((clientY - box.top) / box.height) * LETTERS.length)));
    return LETTERS[i];
  }
  function move(clientY: number) {
    const l = letterAt(clientY);
    if (l && available.has(l) && l !== dragging) {
      setDragging(l);
      onPick(l);
    }
  }
  const shownLetter = dragging ?? active;
  const at = shownLetter ? LETTERS.indexOf(shownLetter as (typeof LETTERS)[number]) : -1;

  return (
    <div aria-label="Jump to letter" role="group" className="absolute inset-y-0 right-0 w-7">
      <div className="sticky top-[4.5rem] h-[min(36rem,calc(100dvh-11rem))]">
        <div
          ref={ref}
          className="flex h-full touch-none flex-col justify-between rounded-full py-1 select-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(null);
            move(e.clientY);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientY);
          }}
          onPointerUp={(e) => {
            e.currentTarget.releasePointerCapture(e.pointerId);
            setDragging(null);
          }}
          onPointerCancel={() => setDragging(null)}
        >
          {LETTERS.map((l) => (
            <button
              key={l}
              type="button"
              tabIndex={available.has(l) ? 0 : -1}
              aria-label={`Jump to ${l === '#' ? 'numbers and symbols' : l}`}
              disabled={!available.has(l)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPick(l);
                }
              }}
              className={cn(
                'flex w-full flex-1 items-center justify-center text-[11px] leading-none',
                available.has(l) ? 'font-semibold text-ink' : 'pointer-events-none text-muted/35',
                l === active && 'text-primary',
              )}
            >
              {l}
            </button>
          ))}
        </div>
        {dragging && at >= 0 ? (
          <span
            aria-hidden
            className="pointer-events-none absolute right-9 flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-xl font-semibold text-on-primary shadow-float"
            style={{ top: `${((at + 0.5) / LETTERS.length) * 100}%` }}
          >
            {dragging}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const BRAND_OPTIONS = ['All', ...BRANDS.map(formatBrandLabel)];

/** What "In stock" means for a product with nothing remembered: the availability choices without "Out of stock". */
const IN_STOCK = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o));
const BACK_IN_STOCK: string = IN_STOCK[0];

const STATUSES = [
  { slug: 'all', label: 'All', test: () => true },
  { slug: 'published', label: 'Published', test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && p.is_active },
  // Counts the live (optimistic) availability, so a switch tapped in the list moves the number at once.
  { slug: 'out-of-stock', label: OUT_OF_STOCK, test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && isOutOfStock(p.availability) },
  { slug: 'pending-photos', label: 'Pending photos', test: (p: ProductListRow) => p.publish_status === 'PENDING_MEDIA' },
  { slug: 'awaiting-approval', label: 'Awaiting approval', test: (p: ProductListRow) => p.publish_status === 'PENDING_APPROVAL' },
  { slug: 'changes-requested', label: 'Changes requested', test: (p: ProductListRow) => p.publish_status === 'CHANGES_REQUESTED' },
  { slug: 'pending-pricing', label: 'Pending pricing', test: (p: ProductListRow) => p.publish_status === 'PENDING_PRICING' },
  { slug: 'rejected', label: 'Rejected', test: (p: ProductListRow) => p.publish_status === 'REJECTED' },
  { slug: 'missing-photos', label: 'Missing photos', test: (p: ProductListRow) => p.colours === 0 || p.uncovered > 0 },
  // Waiting products are saved switched off; "Inactive" means a live one that somebody hid.
  { slug: 'inactive', label: 'Inactive', test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && !p.is_active },
] as const;
type Status = (typeof STATUSES)[number];
type StatusSlug = Status['slug'];

/** One width for every stock cell (the longest label, "Out of stock", fits), so prices stay in a column whatever the row says. */
const STOCK_CELL = 'w-[5.25rem]';

/**
 * In stock / Out of stock at the end of a live row. ON = in stock, like Active on the staff list. The switch's invisible tap
 * area is widened to 58 x 50px (the shared one is 46 x 43), which also takes in the top of the label under it.
 */
function StockSwitch({ name, out, saving, onChange }: { name: string; out: boolean; saving: boolean; onChange: (inStock: boolean) => void }) {
  return (
    <div className={cn('flex shrink-0 flex-col items-center justify-center gap-1 py-2 pr-2', STOCK_CELL)}>
      <Switch checked={!out} disabled={saving} aria-label={`${name} is in stock`} onCheckedChange={onChange} className="after:-inset-x-1.5 after:-inset-y-3" />
      <span aria-hidden className={cn('text-xs leading-none font-semibold whitespace-nowrap', out ? 'text-danger' : 'text-muted')}>
        {out ? OUT_OF_STOCK : 'In stock'}
      </span>
    </div>
  );
}

function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  const rest = { ...record };
  delete rest[id];
  return rest;
}

/**
 * The product list with its search and filters. Everything happens on the rows already loaded, so there is no reload; the
 * filters are mirrored into the address so that coming back from a product keeps them. `full` = manage_products, which is
 * also who gets the In stock / Out of stock switch at the end of each live row (a media-only list has neither the switch nor
 * any stock value: its rows carry `availability: null`).
 */
export function ProductsManagerView({ rows: saved, full }: { rows: ProductListRow[]; full: boolean }) {
  // Stock switches show what was tapped at once. `stock` holds those values until the page's own rows are read again.
  const [stock, setStock] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  const inFlight = useRef(new Set<string>());
  /** The in-stock choice a product had before it was switched to Out of stock, so switching back puts it right again. */
  const wasInStock = useRef(new Map<string, string>());

  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    // A save revalidates the page and its rows arrive again: drop what they now answer for, keep what is still being saved.
    setSeen(saved);
    setStock((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => saving.has(id))));
  }
  const rows = useMemo(() => saved.map((p) => (p.id in stock ? { ...p, availability: stock[p.id] } : p)), [saved, stock]);

  const params = useSearchParams();
  const paramsKey = params.toString();
  const normalizedParams = paramsKey ? `?${paramsKey}` : '';
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [brand, setBrand] = useState(() => {
    const asked = parseBrand(params.get('brand'));
    return asked ? formatBrandLabel(asked) : 'All';
  });
  const [category, setCategory] = useState(() => params.get('category') ?? '');
  const [status, setStatus] = useState<StatusSlug>(() => STATUSES.find((s) => s.slug === params.get('status'))?.slug ?? 'all');
  const [sort, setSort] = useState<Sort>(() => (params.get('sort') === 'recent' ? 'recent' : 'az'));
  const [limit, setLimit] = useState(PAGE);
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const clearLetter = useRef<ReturnType<typeof setTimeout> | null>(null);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastParamsRef = useRef(normalizedParams);
  /** History searches written by this component, so their async `useSearchParams` echo never clobbers newer typing. */
  const pendingUrlWrites = useRef<string[]>([]);
  const prevQRef = useRef(q);

  const syncUrl = useCallback((search: string) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (search !== window.location.search) {
      pendingUrlWrites.current.push(search);
      window.history.replaceState(null, '', `${window.location.pathname}${search}`);
    }
  }, []);

  const categories = useMemo(() => [...new Set(rows.flatMap((p) => p.categories))].sort((a, b) => a.localeCompare(b)), [rows]);
  const inCategory = categories.includes(category) ? category : '';
  // Computed synchronously from React state so row links carry the active filters even inside the typing debounce window.
  const filterSearch = useMemo(() => buildProductsFilterSearch({ q, brand, category: inCategory, status, sort }), [q, brand, inCategory, status, sort]);
  const returnHref = filterSearch ? `${ADMIN_PRODUCTS_PATH}${filterSearch}` : ADMIN_PRODUCTS_PATH;

  // Keep filter state in sync with external URL navigations (soft Back/Forward, dock tab tap to bare /admin/products).
  useEffect(() => {
    if (normalizedParams === lastParamsRef.current) return;
    lastParamsRef.current = normalizedParams;
    const ownIdx = pendingUrlWrites.current.indexOf(normalizedParams);
    if (ownIdx !== -1) {
      pendingUrlWrites.current.splice(0, ownIdx + 1);
      return;
    }
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const nextQ = params.get('q') ?? '';
    const asked = parseBrand(params.get('brand'));
    prevQRef.current = nextQ;
    setQ(nextQ);
    setBrand(asked ? formatBrandLabel(asked) : 'All');
    setCategory(params.get('category') ?? '');
    setStatus(STATUSES.find((s) => s.slug === params.get('status'))?.slug ?? 'all');
    setSort(params.get('sort') === 'recent' ? 'recent' : 'az');
    setLimit(PAGE);
  }, [normalizedParams, params]);

  // Mirror filters into the address bar: immediate for dropdown/pill changes, debounced for typing (Safari refuses rapid writes).
  useEffect(() => {
    if (filterSearch === window.location.search) {
      prevQRef.current = q;
      return;
    }
    const qChanged = prevQRef.current !== q;
    prevQRef.current = q;
    if (!qChanged) {
      syncUrl(filterSearch);
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (filterSearch !== window.location.search) {
        pendingUrlWrites.current.push(filterSearch);
        window.history.replaceState(null, '', `${window.location.pathname}${filterSearch}`);
      }
    }, 300);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [filterSearch, q, syncUrl]);

  // Typing stays ahead of the list.
  const deferredQ = useDeferredValue(q);
  const { shown, brandCounts, statusCounts } = useMemo(() => {
    const words = searchWords(deferredQ);
    const stored = parseBrand(brand);
    const current = STATUSES.find((s) => s.slug === status) ?? STATUSES[0];
    const found = rows.filter((p) => matchesWords(p.key, words) && (!inCategory || p.categories.includes(inCategory)));
    // Each pill row counts what tapping it would show.
    const ofStatus = found.filter(current.test);
    const ofBrand = found.filter((p) => !stored || p.brand === stored);
    return {
      shown: ofBrand.filter(current.test),
      brandCounts: Object.fromEntries(BRAND_OPTIONS.map((b) => [b, ofStatus.filter((p) => b === 'All' || formatBrandLabel(p.brand) === b).length])),
      statusCounts: Object.fromEntries(STATUSES.map((s) => [s.label, ofBrand.filter(s.test).length])),
    };
  }, [rows, deferredQ, brand, inCategory, status]);

  // Order: the page reads products newest first, so Recent keeps that order. A to Z sorts by name. Rejected products never lead
  // the whole list: they follow the rest under their own heading (the Rejected pill shows them alone, at the top).
  const { main, tail } = useMemo(() => {
    const ordered = sort === 'az' ? [...shown].sort(byName) : shown;
    if (status === 'rejected') return { main: ordered, tail: [] as ProductListRow[] };
    return { main: ordered.filter((p) => p.publish_status !== 'REJECTED'), tail: ordered.filter((p) => p.publish_status === 'REJECTED') };
  }, [shown, sort, status]);
  const railOn = sort === 'az' && main.length > RAIL_MIN;
  const firstOfLetter = useMemo(() => {
    const first = new Map<string, number>();
    main.forEach((p, i) => {
      const l = letterOf(p.name);
      if (!first.has(l)) first.set(l, i);
    });
    return first;
  }, [main]);
  const availableLetters = useMemo(() => new Set(firstOfLetter.keys()), [firstOfLetter]);
  const visibleMain = main.slice(0, limit);
  const visibleTail = tail.slice(0, Math.max(0, limit - main.length));
  const groups = useMemo(() => {
    if (!railOn) return [{ letter: null as string | null, items: visibleMain }];
    const out: { letter: string | null; items: ProductListRow[] }[] = [];
    for (const p of visibleMain) {
      const l = letterOf(p.name);
      const last = out[out.length - 1];
      if (last && last.letter === l) last.items.push(p);
      else out.push({ letter: l, items: [p] });
    }
    return out;
  }, [railOn, visibleMain]);

  /** Opens that letter's section (raising the page size first when it sits beyond what is on screen) and scrolls to it. */
  function jumpToLetter(letter: string) {
    const idx = firstOfLetter.get(letter);
    if (idx === undefined) return;
    if (idx >= limit) flushSync(() => setLimit(idx + PAGE));
    document.getElementById(`az-${letter === '#' ? 'other' : letter}`)?.scrollIntoView({ block: 'start' });
    setActiveLetter(letter);
    if (clearLetter.current) clearTimeout(clearLetter.current);
    clearLetter.current = setTimeout(() => setActiveLetter(null), 1500);
  }

  // A pill stays while it has products at all, or is part of this person's job.
  const relevant: StatusSlug[] = full ? ['all', 'published', 'out-of-stock', 'awaiting-approval', 'pending-photos'] : ['all', 'published', 'awaiting-approval', 'pending-photos', 'missing-photos'];
  const statusOptions = STATUSES.filter((s) => s.slug === status || relevant.includes(s.slug) || rows.some(s.test)).map((s) => s.label);
  const statusLabel = (STATUSES.find((s) => s.slug === status) ?? STATUSES[0]).label;

  const filtered = !!q.trim() || brand !== 'All' || !!inCategory || status !== 'all';
  const showGaps = status === 'missing-photos' || status === 'pending-photos';

  /** Any change of search or filter starts again from the first page. */
  function apply<T>(set: (value: T) => void, value: T) {
    set(value);
    setLimit(PAGE);
  }

  function reset() {
    prevQRef.current = '';
    setQ('');
    setBrand('All');
    setCategory('');
    setStatus('all');
    setLimit(PAGE);
    syncUrl('');
  }

  /**
   * One tap on a row's stock switch. The row changes at once; a refusal or a dropped connection puts it back and says why on the
   * row. Other rows stay usable meanwhile (one save per product at a time).
   */
  async function setInStock(p: ProductListRow, inStock: boolean) {
    if (inFlight.current.has(p.id)) return;
    const before = p.availability;
    let next: string;
    if (inStock) {
      next = wasInStock.current.get(p.id) ?? BACK_IN_STOCK;
    } else {
      // A value outside the four choices (an old free-text one) is not remembered: it would be refused when saved again.
      const kept = IN_STOCK.find((o) => o.toLowerCase() === (before ?? '').trim().toLowerCase());
      if (kept) wasInStock.current.set(p.id, kept);
      else wasInStock.current.delete(p.id);
      next = OUT_OF_STOCK;
    }

    inFlight.current.add(p.id);
    setSaving(new Set(inFlight.current));
    setFailed((prev) => without(prev, p.id));
    setStock((prev) => ({ ...prev, [p.id]: next }));

    const res = await runSafeAction(() => setProductAvailability({ id: p.id, availability: next }));

    inFlight.current.delete(p.id);
    setSaving(new Set(inFlight.current));
    if (res.ok) {
      if (inStock) wasInStock.current.delete(p.id);
      showFlash(inStock ? `${p.name} back in stock (${next})` : `${p.name} marked out of stock`);
    } else {
      setStock((prev) => ({ ...prev, [p.id]: before }));
      setFailed((prev) => ({ ...prev, [p.id]: res.error }));
    }
  }

  function renderRow(p: ProductListRow) {
      const waiting = p.publish_status !== 'PUBLISHED';
      const out = isOutOfStock(p.availability);
      const problem = failed[p.id];
      return (
        <li key={p.id}>
          {/* The link and the stock switch are siblings, so a tap on the switch can never open the product. */}
          <div className="flex items-center hover:bg-paper">
            <Link
              href={withAdminProductsReturn(waiting ? `/pending/products/${p.id}` : `/admin/products/${p.id}`, returnHref)}
              onClick={() => syncUrl(filterSearch)}
              className="flex min-w-0 flex-1 items-center gap-3 p-3 focus-visible:-outline-offset-2"
            >
              <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-paper">
                {p.hero ? <img src={p.hero} alt="" loading="lazy" className="size-full object-cover" /> : <ImageOff className="size-5 text-muted" aria-label="No photo" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold">{p.name}</span>
                  <BrandBadge brand={p.brand} subBrand={p.sub_brand} />
                  {waiting ? (
                    <StatusDot dot={PUBLISH_DOT[p.publish_status]}>{PUBLISH_LABEL[p.publish_status]}</StatusDot>
                  ) : !p.is_active ? (
                    <span className="text-xs text-danger">Hidden</span>
                  ) : null}
                  {out ? <Badge className="border-danger/40 text-danger">{OUT_OF_STOCK}</Badge> : null}
                </span>
                <span className="block text-sm break-words text-muted">
                  {p.sku_code} · {p.categories.join(', ')}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1">
                  {p.swatches?.slice(0, 8).map((v) => (
                    <span key={v.id} title={v.color_name} className="size-3.5 rounded-full border border-line" style={{ background: v.color_hex ?? 'var(--tint)' }} />
                  ))}
                  <span className={cn('text-xs text-muted', p.swatches?.length && 'ml-1')}>
                    {p.colours} {p.colours === 1 ? 'colour' : 'colours'}
                    {showGaps && p.uncovered ? ` · ${p.uncovered} without photos` : ''}
                  </span>
                </span>
              </span>
              {p.prices ? (
                <span className="hidden shrink-0 text-right text-sm tabular-nums sm:block">
                  <span className="block">DP {formatINR(p.prices.dp, { whole: true })}</span>
                  <span className="block text-muted">MRP {formatINR(p.prices.mrp, { whole: true })}</span>
                </span>
              ) : null}
            </Link>
            {full && !waiting ? (
              <StockSwitch name={p.name} out={out} saving={saving.has(p.id)} onChange={(inStock) => void setInStock(p, inStock)} />
            ) : full ? (
              // Keeps the price column in line with the rows that have a switch (prices show from `sm`).
              <span aria-hidden className={cn('hidden shrink-0 sm:block', STOCK_CELL)} />
            ) : null}
          </div>
          {problem ? (
            <p role="alert" className="px-3 pb-3 text-sm text-danger">
              {p.name} was not changed. {problem}
            </p>
          ) : null}
        </li>
      );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchField
            name="product-search"
            label="Search products by name, SKU, colour or category"
            placeholder="Name, SKU, colour or category…"
            className="sm:max-w-md sm:flex-1"
            value={q}
            onChange={(v) => apply(setQ, v)}
          />
          <Select aria-label="Category" className="sm:w-60" value={inCategory} onChange={(e) => apply(setCategory, e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
        <Pills label="Brand" value={brand} options={BRAND_OPTIONS} counts={brandCounts} onChange={(v) => apply(setBrand, v)} />
        <Pills
          label="Status"
          value={statusLabel}
          options={statusOptions}
          counts={statusCounts}
          onChange={(label) => apply(setStatus, STATUSES.find((s) => s.label === label)?.slug ?? 'all')}
        />
      </div>

      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
        <p role="status" className="text-sm text-muted tabular-nums">
          Showing {shown.length} of {rows.length} {rows.length === 1 ? 'product' : 'products'}
        </p>
        <div role="group" aria-label="Sort products" className="inline-flex rounded-full border border-line bg-surface p-0.5">
          {([['az', 'A–Z'], ['recent', 'Recent']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={sort === value}
              onClick={() => apply(setSort, value as Sort)}
              className={cn('hit-44 rounded-full px-3.5 text-sm font-semibold', sort === value ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-paper')}
            >
              {label}
            </button>
          ))}
        </div>
        {filtered ? (
          <button type="button" onClick={reset} className="hit-44 text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover">
            Reset filters
          </button>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No products match"
          actions={<Button onClick={reset}>Clear search &amp; filters</Button>}
        >
          Search by name, SKU, colour or category.
        </EmptyState>
      ) : (
        <div className="relative">
          <div className={cn(railOn && 'pr-7')}>
            <div className="overflow-clip rounded-card border border-line bg-surface">
              {groups.map((g) => (
                <section key={g.letter ?? 'all'} id={g.letter ? `az-${g.letter === '#' ? 'other' : g.letter}` : undefined} className="-scroll-mt-6">
                  {g.letter ? (
                    <h2 className="sticky top-14 z-10 border-y border-line bg-paper/95 px-3 py-1 text-xs font-bold tracking-wider text-muted backdrop-blur-sm first:border-t-0">{g.letter}</h2>
                  ) : null}
                  <ul className="divide-y divide-line">{g.items.map(renderRow)}</ul>
                </section>
              ))}
              {visibleTail.length ? (
                <section className="-scroll-mt-6">
                  {main.length ? (
                    <h2 className="border-y border-line bg-paper px-3 py-2 text-xs font-bold tracking-wider text-muted">Rejected · {tail.length}</h2>
                  ) : null}
                  <ul className="divide-y divide-line">{visibleTail.map(renderRow)}</ul>
                </section>
              ) : null}
            </div>
          </div>
          {railOn ? <LetterRail available={availableLetters} active={activeLetter} onPick={jumpToLetter} /> : null}
        </div>
      )}

      {shown.length > limit ? (
        <div className="flex flex-col items-center gap-2">
          <Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>
            Load {Math.min(PAGE, shown.length - limit)} more
          </Button>
          <p className="text-xs text-muted tabular-nums">
            {limit} of {shown.length} on screen
          </p>
        </div>
      ) : null}
    </div>
  );
}
