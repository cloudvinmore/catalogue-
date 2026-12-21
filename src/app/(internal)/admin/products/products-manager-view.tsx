'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from '@/components/app-link';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, EyeOff, ImageOff, RotateCcw, SearchX, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { StatusDot } from '@/components/ledger';
import { Expand } from '@/components/motion/expand';
import { SearchField } from '@/components/search-field';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel, parseBrand } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock, stockSummary, type StockSummary } from '@/lib/specs';
import { BRANDS } from '@/lib/types';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';
import { deleteProduct, hideProduct, restoreProductToInStock, setProductStockState } from './actions';
import { LifecycleDialog, type LifecycleKind } from './lifecycle-dialog';
import type { ProductListRow } from './product-list-rows';
import { StockOverlay } from './stock-overlay';
import { ADMIN_PRODUCTS_PATH, buildProductsFilterSearch, withAdminProductsReturn } from './return-href';

const PAGE = 40;
/** Show the slim A–Z rail only once a filtered A–Z list has 15+ items (short lists like Out of stock get 100% width). */
const RAIL_MIN = 15;
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] as const;

type Sort = 'az' | 'recent';

type StockOverride = { availability: string | null; outOfStockVariantIds: string[] };

/** The heading a product sits under: its first letter A to Z (accents dropped), else `#`. */
function letterOf(name: string): string {
  const c = name.trim().normalize('NFD').charAt(0).toUpperCase();
  return c >= 'A' && c <= 'Z' ? c : '#';
}

const byName = (a: ProductListRow, b: ProductListRow) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }) || a.sku_code.localeCompare(b.sku_code);

const colourKey = (name: string) => name.trim().toLowerCase();

function rowStockSummary(p: ProductListRow): StockSummary {
  // A hidden product is archived, not a stock problem: it lives under Hidden only.
  if (p.publish_status !== 'PUBLISHED' || !p.is_active) return 'in_stock';
  const activeIds = (p.variants ?? []).map((v) => v.id);
  return stockSummary({ availability: p.availability, out_of_stock_variants: p.outOfStockVariantIds }, activeIds);
}

function rowOosSet(p: ProductListRow): Set<string> {
  return new Set(p.outOfStockVariantIds.map((id) => id.toLowerCase()));
}

/** True when `p` has a colour matching `targetKey`; when `outOnly` is true, that matching colour must itself be out of stock. */
function rowMatchesColour(p: ProductListRow, targetKey: string, outOnly: boolean): boolean {
  const variants = p.variants ?? [];
  if (!variants.length) return false;
  if (!outOnly) return variants.some((v) => colourKey(v.color_name) === targetKey);
  const fullOut = isOutOfStock(p.availability);
  const oos = rowOosSet(p);
  return variants.some((v) => colourKey(v.color_name) === targetKey && (fullOut || oos.has(v.id.toLowerCase())));
}

/** Slim right-edge A to Z rail: tap a letter or drag along it. Letters with no product are dimmed and ignored. */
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
    <div aria-label="Jump to letter" role="group" className="absolute inset-y-0 right-0 w-6">
      <div className="sticky top-[4.5rem] h-[min(34rem,calc(100dvh-11.5rem))]">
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
                'flex w-full flex-1 items-center justify-center text-[10px] leading-none',
                available.has(l) ? 'font-semibold text-ink-2' : 'pointer-events-none text-muted/30',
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
            className="pointer-events-none absolute right-8 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-lg font-semibold text-on-primary shadow-float"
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
const IN_STOCK = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o)) as Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>[];
const BACK_IN_STOCK = IN_STOCK[0];

const STATUSES = [
  { slug: 'all', label: 'All', test: () => true },
  // Includes BOTH full-product OOS and partial-colour OOS so managers see every stock issue in one tap.
  { slug: 'out-of-stock', label: OUT_OF_STOCK, test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && rowStockSummary(p) !== 'in_stock' },
  { slug: 'pending-pricing', label: 'Needs pricing', test: (p: ProductListRow) => p.publish_status === 'PENDING_PRICING' },
  { slug: 'awaiting-approval', label: 'Pending', test: (p: ProductListRow) => p.publish_status === 'PENDING_APPROVAL' },
  { slug: 'pending-photos', label: 'Pending photos', test: (p: ProductListRow) => p.publish_status === 'PENDING_MEDIA' },
  { slug: 'changes-requested', label: 'Changes requested', test: (p: ProductListRow) => p.publish_status === 'CHANGES_REQUESTED' },
  { slug: 'rejected', label: 'Rejected', test: (p: ProductListRow) => p.publish_status === 'REJECTED' },
  { slug: 'missing-photos', label: 'Missing photos', test: (p: ProductListRow) => p.colours === 0 || p.uncovered > 0 },
  { slug: 'inactive', label: 'Hidden', test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && !p.is_active },
] as const;
type StatusSlug = (typeof STATUSES)[number]['slug'];

function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  const rest = { ...record };
  delete rest[id];
  return rest;
}

/** Compact colour swatch dot: always the true colour (stock state is said in words, never drawn over the colour). */
function SwatchDot({ hex, size = 'sm' }: { hex: string | null; size?: 'xs' | 'sm' }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block shrink-0 rounded-full ring-1 ring-ink/20', size === 'xs' ? 'size-2.5' : 'size-3')}
      style={{ background: hex ?? 'var(--tint)' }}
    />
  );
}

// TEMP_STOCK_UX_AB: 'overlay' (switch opens the stock sheet) or 'inline' (switch + chevron accordion); remembered per browser.
type StockMode = 'overlay' | 'inline';
const STOCK_MODE_KEY = 'indfurn_admin_stock_ux_mode';

/**
 * Two-part right-side stock control on every published row (sibling outside `<Link>` so taps never navigate away):
 * - Top: 1-tap whole-product `Switch` (`In stock` / `Out` / `1/3 out`)
 * - Bottom (when variants exist): small rotating `ChevronDown` arrow to expand the inline colour & price panel.
 * Hit areas are vertically separated so the switch and arrow never overlap.
 */
function RowStockControl({
  name,
  summary,
  outCount,
  total,
  control,
  expanded,
  saving,
  panelId,
  onToggleWhole,
  onToggleExpand,
}: {
  name: string;
  summary: StockSummary;
  outCount: number;
  total: number;
  /** single = one colour (switch only); inline = switch + chevron; overlay = switch opens the sheet (TEMP_STOCK_UX_AB). */
  control: 'single' | 'inline' | 'overlay';
  expanded: boolean;
  saving: boolean;
  panelId: string;
  onToggleWhole: (inStock: boolean) => void;
  onToggleExpand: () => void;
}) {
  const fullOut = summary === 'out_of_stock';
  const partialOut = summary === 'partial';
  const statusLabel = fullOut ? 'Out' : partialOut ? `${outCount}/${total} out` : control === 'overlay' && total > 1 ? `${total} colours` : 'In stock';

  return (
    <div className="flex w-[4.75rem] shrink-0 flex-col items-center justify-center py-2 pr-2.5 pl-1">
      <div className="flex h-8 items-center justify-center">
        <Switch
          checked={!fullOut}
          disabled={saving}
          aria-label={
            control === 'overlay'
              ? `${name} stock. Opens the colour stock sheet`
              : partialOut
                ? `${name}, ${outCount} of ${total} colours out of stock. Switch off to mark all out of stock`
                : `${name} is in stock`
          }
          onCheckedChange={onToggleWhole}
          className="after:-inset-x-1.5 after:-top-1.5 after:-bottom-0.5"
        />
      </div>
      <span
        aria-hidden
        className={cn(
          'mt-0.5 text-[10px] leading-none font-semibold whitespace-nowrap tabular-nums',
          fullOut ? 'text-danger' : partialOut ? 'text-gold-ink' : 'text-muted',
        )}
      >
        {statusLabel}
      </span>
      {control === 'inline' ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={expanded ? `Hide colours and prices for ${name}` : `Show colours and prices for ${name}`}
          onClick={onToggleExpand}
          className="press-sm relative mt-0.5 flex h-8 w-12 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary after:absolute after:-inset-x-1 after:top-0 after:-bottom-2 after:content-['']"
        >
          <ChevronDown
            aria-hidden
            strokeWidth={2}
            className={cn('size-4 transition-transform duration-200 ease-[var(--ease-arch)] motion-reduce:transition-none', expanded && 'rotate-180')}
          />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Redesigned `/admin/products` manager view:
 * - Row 1: Search + `Filters` dialog button on `< lg` (inline Brand, Category, Colour & Sort on `lg:` so nothing wraps!)
 * - Row 2: Single scrollable quick-status rail (`All`, `Out of stock`, and active secondary tabs only)
 * - Dedicated Colour Filter Strip (visible whenever `Out of stock` is selected, or inside `Filters` for any view!)
 * - Compact scannable colour-aware cards (3–4 fit on a 375×812 screen!) with subtle OOS tints & sibling stock controls.
 */
export function ProductsManagerView({ rows: saved, full }: { rows: ProductListRow[]; full: boolean }) {
  const [overrides, setOverrides] = useState<Record<string, StockOverride>>({});
  // Hide / Retrieve / Delete (full managers): applied at once, the revalidated list then replaces them.
  const [activeOverrides, setActiveOverrides] = useState<Record<string, boolean>>({});
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set());
  const [lifecycle, setLifecycle] = useState<{ id: string; kind: LifecycleKind } | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  // TEMP_STOCK_UX_AB
  const [stockMode, setStockMode] = useState<StockMode>('overlay');
  const [overlayId, setOverlayId] = useState<string | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STOCK_MODE_KEY);
      if (saved === 'inline' || saved === 'overlay') setStockMode(saved);
    } catch {}
  }, []);
  function chooseStockMode(next: StockMode) {
    setStockMode(next);
    setOverlayOpen(false);
    try {
      window.localStorage.setItem(STOCK_MODE_KEY, next);
    } catch {}
  }
  const inFlight = useRef(new Set<string>());
  const wasInStock = useRef(new Map<string, Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>>());

  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setOverrides((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => saving.has(id))));
    setActiveOverrides({});
    setDeletedIds(new Set());
  }

  const rows = useMemo(
    () =>
      saved
        .filter((p) => !deletedIds.has(p.id))
        .map((p) => {
          const o = overrides[p.id];
          const withStock = o ? { ...p, availability: o.availability, outOfStockVariantIds: o.outOfStockVariantIds } : p;
          const active = activeOverrides[p.id];
          return active === undefined ? withStock : { ...withStock, is_active: active };
        }),
    [saved, overrides, activeOverrides, deletedIds],
  );

  const params = useSearchParams();
  const paramsKey = params.toString();
  const normalizedParams = paramsKey ? `?${paramsKey}` : '';
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [brand, setBrand] = useState(() => {
    const asked = parseBrand(params.get('brand'));
    return asked ? formatBrandLabel(asked) : 'All';
  });
  const [category, setCategory] = useState(() => params.get('category') ?? '');
  const [color, setColor] = useState(() => params.get('color') ?? '');
  const [status, setStatus] = useState<StatusSlug>(() => STATUSES.find((s) => s.slug === params.get('status'))?.slug ?? 'all');
  const [sort, setSort] = useState<Sort>(() => (params.get('sort') === 'recent' ? 'recent' : 'az'));
  const [limit, setLimit] = useState(PAGE);
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const clearLetter = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusRailRef = useRef<HTMLDivElement>(null);
  const colorRailRef = useRef<HTMLDivElement>(null);
  useScrollFade(statusRailRef);
  useScrollFade(colorRailRef);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastParamsRef = useRef(normalizedParams);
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
  const colorNorm = colourKey(color);

  const filterSearch = useMemo(
    () => buildProductsFilterSearch({ q, brand, category: inCategory, color: colorNorm ? color : '', status, sort }),
    [q, brand, inCategory, color, colorNorm, status, sort],
  );
  const returnHref = filterSearch ? `${ADMIN_PRODUCTS_PATH}${filterSearch}` : ADMIN_PRODUCTS_PATH;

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
    setColor(params.get('color') ?? '');
    setStatus(STATUSES.find((s) => s.slug === params.get('status'))?.slug ?? 'all');
    setSort(params.get('sort') === 'recent' ? 'recent' : 'az');
    setLimit(PAGE);
  }, [normalizedParams, params]);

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

  const deferredQ = useDeferredValue(q);
  const oosView = status === 'out-of-stock';

  const { shown, statusCounts, colourOptions, activeColourTotal } = useMemo(() => {
    const words = searchWords(deferredQ);
    const stored = parseBrand(brand);
    const current = STATUSES.find((s) => s.slug === status) ?? STATUSES[0];

    const base = rows.filter(
      (p) => matchesWords(p.key, words) && (!inCategory || p.categories.includes(inCategory)) && (!stored || p.brand === stored),
    );
    const afterStatus = base.filter(current.test);

    // Build colour chip options from the current filtered set:
    // - On `Out of stock`, list only colours that are ACTUALLY out of stock (full OOS product colours + partial OOS variant colours).
    // - On any other status, list all colours present so managers can filter any view by colour via `Filters`.
    const cMap = new Map<string, { name: string; hex: string | null; count: number }>();
    if (full) {
      for (const p of afterStatus) {
        const variants = p.variants ?? [];
        const fullOut = isOutOfStock(p.availability);
        const oos = rowOosSet(p);
        const seenInProduct = new Set<string>();
        for (const v of variants) {
          if (oosView && !fullOut && !oos.has(v.id.toLowerCase())) continue;
          const k = colourKey(v.color_name);
          if (!k || seenInProduct.has(k)) continue;
          seenInProduct.add(k);
          const prev = cMap.get(k);
          if (prev) {
            prev.count += 1;
            if (!prev.hex && v.color_hex) prev.hex = v.color_hex;
          } else {
            cMap.set(k, { name: v.color_name.trim(), hex: v.color_hex, count: 1 });
          }
        }
      }
    }
    const opts = [...cMap.entries()]
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

    const matchesActiveColour = (p: ProductListRow) => !colorNorm || !full || rowMatchesColour(p, colorNorm, oosView);
    const baseWithColour = base.filter(matchesActiveColour);

    return {
      shown: afterStatus.filter(matchesActiveColour),
      statusCounts: Object.fromEntries(STATUSES.map((s) => [s.slug, baseWithColour.filter(s.test).length])) as Record<StatusSlug, number>,
      colourOptions: opts,
      activeColourTotal: afterStatus.length,
    };
  }, [rows, deferredQ, brand, inCategory, status, colorNorm, full, oosView]);

  const { main, tail } = useMemo(() => {
    const ordered = sort === 'az' ? [...shown].sort(byName) : shown;
    if (status === 'rejected') return { main: ordered, tail: [] as ProductListRow[] };
    return { main: ordered.filter((p) => p.publish_status !== 'REJECTED'), tail: ordered.filter((p) => p.publish_status === 'REJECTED') };
  }, [shown, sort, status]);

  const railOn = sort === 'az' && main.length >= RAIL_MIN;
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

  function jumpToLetter(letter: string) {
    const idx = firstOfLetter.get(letter);
    if (idx === undefined) return;
    if (idx >= limit) flushSync(() => setLimit(idx + PAGE));
    document.getElementById(`az-${letter === '#' ? 'other' : letter}`)?.scrollIntoView({ block: 'start' });
    setActiveLetter(letter);
    if (clearLetter.current) clearTimeout(clearLetter.current);
    clearLetter.current = setTimeout(() => setActiveLetter(null), 1500);
  }

  // Hide 0-count secondary status tabs cleanly unless active.
  const statusItems = STATUSES.filter((s) => {
    if (s.slug === 'all') return true;
    if (s.slug === 'out-of-stock' || s.slug === 'inactive') return full;
    if (s.slug === status) return true;
    return statusCounts[s.slug] > 0;
  });

  const activeFilterCount = (brand !== 'All' ? 1 : 0) + (inCategory ? 1 : 0) + (colorNorm ? 1 : 0);
  const filtered = !!q.trim() || activeFilterCount > 0 || status !== 'all';
  const showGaps = status === 'missing-photos' || status === 'pending-photos';

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function apply<T>(set: (value: T) => void, value: T) {
    set(value);
    setLimit(PAGE);
  }

  function reset() {
    prevQRef.current = '';
    setQ('');
    setBrand('All');
    setCategory('');
    setColor('');
    setStatus('all');
    setSort('az');
    setLimit(PAGE);
    syncUrl('');
  }

  const inStockOptionOf = (availability: string | null) =>
    IN_STOCK.find((o) => o.toLowerCase() === (availability ?? '').trim().toLowerCase()) ?? BACK_IN_STOCK;

  /** Commit an optimistic whole-product or per-colour stock update via `setProductStockState` with rollback on error. */
  async function commitStock(
    p: ProductListRow,
    next: StockOverride,
    payload: { availability: (typeof AVAILABILITY_OPTIONS)[number]; outOfStockVariantIds: string[] },
    toast: string,
  ) {
    if (inFlight.current.has(p.id)) return;
    const before: StockOverride = { availability: p.availability, outOfStockVariantIds: p.outOfStockVariantIds };

    inFlight.current.add(p.id);
    setSaving(new Set(inFlight.current));
    setFailed((prev) => without(prev, p.id));
    setOverrides((prev) => ({ ...prev, [p.id]: next }));

    const res = await runSafeAction(() => setProductStockState({ id: p.id, ...payload }));

    inFlight.current.delete(p.id);
    setSaving(new Set(inFlight.current));
    if (res.ok) {
      setOverrides((prev) => ({
        ...prev,
        [p.id]: { availability: res.data.availability, outOfStockVariantIds: res.data.outOfStockVariantIds },
      }));
      if (res.data.outOfStockVariantIds.length === 0 && !isOutOfStock(res.data.availability)) {
        wasInStock.current.delete(p.id);
      }
      showFlash(toast);
    } else {
      setOverrides((prev) => ({ ...prev, [p.id]: before }));
      setFailed((prev) => ({ ...prev, [p.id]: res.error }));
    }
  }

  /** One tap on the main stock switch: toggles the ENTIRE product between In stock and Out of stock. */
  function setWholeStock(p: ProductListRow, inStock: boolean) {
    const variants = p.variants ?? [];
    if (inStock) {
      const nextAvailability = wasInStock.current.get(p.id) ?? BACK_IN_STOCK;
      void commitStock(
        p,
        { availability: nextAvailability, outOfStockVariantIds: [] },
        { availability: nextAvailability, outOfStockVariantIds: [] },
        `${p.name} back in stock (${nextAvailability})`,
      );
    } else {
      const kept = IN_STOCK.find((o) => o.toLowerCase() === (p.availability ?? '').trim().toLowerCase());
      if (kept) wasInStock.current.set(p.id, kept);
      else wasInStock.current.delete(p.id);
      const allIds = variants.map((v) => v.id);
      void commitStock(
        p,
        { availability: OUT_OF_STOCK, outOfStockVariantIds: allIds },
        { availability: OUT_OF_STOCK, outOfStockVariantIds: allIds },
        `${p.name} marked out of stock`,
      );
    }
  }

  /** One tap on a single colour switch inside the inline expanded drawer. */
  function setVariantInStock(p: ProductListRow, variantId: string, inStock: boolean) {
    const variants = p.variants ?? [];
    const targetKey = variantId.toLowerCase();
    const currentOut = isOutOfStock(p.availability)
      ? new Set(variants.map((v) => v.id.toLowerCase()))
      : rowOosSet(p);
    if (inStock) currentOut.delete(targetKey);
    else currentOut.add(targetKey);

    const nextOosIds = variants.filter((v) => currentOut.has(v.id.toLowerCase())).map((v) => v.id);
    const allOut = variants.length > 0 && nextOosIds.length === variants.length;
    const colourName = variants.find((v) => v.id === variantId)?.color_name ?? 'Colour';

    if (allOut) {
      const kept = IN_STOCK.find((o) => o.toLowerCase() === (p.availability ?? '').trim().toLowerCase());
      if (kept) wasInStock.current.set(p.id, kept);
      void commitStock(
        p,
        { availability: OUT_OF_STOCK, outOfStockVariantIds: nextOosIds },
        { availability: OUT_OF_STOCK, outOfStockVariantIds: nextOosIds },
        `${p.name} marked out of stock`,
      );
      return;
    }

    const nextAvailability = isOutOfStock(p.availability)
      ? (wasInStock.current.get(p.id) ?? BACK_IN_STOCK)
      : inStockOptionOf(p.availability);
    const toast =
      nextOosIds.length === 0
        ? `${p.name} · all colours in stock (${nextAvailability})`
        : `${p.name} · ${colourName} ${inStock ? 'in stock' : 'out of stock'} (${nextOosIds.length}/${variants.length} out)`;
    void commitStock(
      p,
      { availability: nextAvailability, outOfStockVariantIds: nextOosIds },
      { availability: nextAvailability, outOfStockVariantIds: nextOosIds },
      toast,
    );
  }

  /** Change the in-stock availability label (`Ready stock` / `Limited stock` / `Made to order`) while preserving partial OOS colours. */
  function setInStockStatus(p: ProductListRow, nextStatus: Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>) {
    if (inFlight.current.has(p.id)) return;
    wasInStock.current.set(p.id, nextStatus);
    void commitStock(
      p,
      { availability: nextStatus, outOfStockVariantIds: p.outOfStockVariantIds },
      { availability: nextStatus, outOfStockVariantIds: p.outOfStockVariantIds },
      `${p.name} set to ${nextStatus}`,
    );
  }

  /** Hide (from Out of stock), Retrieve (from Hidden) and Delete: one confirmation for hide and delete, a single tap for retrieve. */
  async function retrieveRow(p: ProductListRow) {
    if (inFlight.current.has(p.id)) return;
    inFlight.current.add(p.id);
    setSaving(new Set(inFlight.current));
    setFailed((prev) => without(prev, p.id));
    const res = await runSafeAction(() => restoreProductToInStock({ id: p.id }));
    inFlight.current.delete(p.id);
    setSaving(new Set(inFlight.current));
    if (res.ok) {
      setActiveOverrides((prev) => ({ ...prev, [p.id]: true }));
      setOverrides((prev) => ({ ...prev, [p.id]: { availability: res.data.availability, outOfStockVariantIds: [] } }));
      showFlash(`${p.name} is back in stock and in the catalogue`);
    } else setFailed((prev) => ({ ...prev, [p.id]: res.error }));
  }

  async function confirmLifecycle() {
    const target = lifecycle && rows.find((r) => r.id === lifecycle.id);
    if (!lifecycle || !target) return;
    setLifecycleBusy(true);
    setLifecycleError(null);
    const res =
      lifecycle.kind === 'hide'
        ? await runSafeAction(() => hideProduct({ id: target.id }))
        : await runSafeAction(() => deleteProduct(target.id));
    setLifecycleBusy(false);
    if (!res.ok) return setLifecycleError(res.error);
    if (lifecycle.kind === 'hide') {
      setActiveOverrides((prev) => ({ ...prev, [target.id]: false }));
      showFlash(`${target.name} hidden. Find it under Hidden.`);
    } else {
      setDeletedIds((prev) => new Set(prev).add(target.id));
      showFlash(`${target.name} deleted`);
    }
    setLifecycle(null);
  }

  const lifecycleRow = lifecycle ? (rows.find((r) => r.id === lifecycle.id) ?? null) : null;
  const overlayRow = overlayId ? (rows.find((r) => r.id === overlayId) ?? null) : null;

  function renderRow(p: ProductListRow) {
    const waiting = p.publish_status !== 'PUBLISHED';
    const variants = p.variants ?? [];
    const hiddenRow = full && !waiting && !p.is_active;
    const summary = full ? rowStockSummary(p) : 'in_stock';
    const fullOut = summary === 'out_of_stock';
    const partialOut = summary === 'partial';
    const oos = rowOosSet(p);
    const outCount = fullOut ? variants.length : variants.filter((v) => oos.has(v.id.toLowerCase())).length;
    const problem = failed[p.id];
    const isSaving = saving.has(p.id);
    const multi = variants.length > 1;
    const control: 'single' | 'inline' | 'overlay' = !multi ? 'single' : stockMode === 'inline' ? 'inline' : 'overlay';
    const expanded = full && !waiting && control === 'inline' && expandedIds.has(p.id);
    const panelId = `stock-panel-${p.id}`;
    const showNamedSwatches = variants.length > 0 && variants.length <= 2;
    const currentInStockStatus = inStockOptionOf(p.availability);

    return (
      <li
        key={p.id}
        className={cn(
          'transition-colors',
          fullOut
            ? 'border-l-2 border-l-danger/60 bg-tint/65'
            : partialOut
              ? 'border-l-2 border-l-gold bg-gold-soft/35'
              : 'bg-surface',
        )}
      >
        {/* Sibling link + 2-part stock control so tapping the switch or arrow never opens the product editor. */}
        <div className="flex items-center">
          <Link
            href={withAdminProductsReturn(waiting ? `/pending/products/${p.id}` : `/admin/products/${p.id}`, returnHref)}
            onClick={() => syncUrl(filterSearch)}
            className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2 pl-3 hover:bg-paper/45 focus-visible:-outline-offset-2"
          >
            <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint ring-1 ring-ink/8">
              {p.hero ? (
                <img
                  src={p.hero}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover object-[50%_82%]"
                />
              ) : (
                <ImageOff className="size-5 text-muted" aria-label="No photo" />
              )}
            </span>

            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              {/* Line 1: Name + status ONLY when NOT Published */}
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="line-clamp-1 text-[14px] leading-snug font-semibold text-ink">{p.name}</span>
                {waiting ? (
                  <StatusDot dot={PUBLISH_DOT[p.publish_status]} className="shrink-0">
                    {PUBLISH_LABEL[p.publish_status]}
                  </StatusDot>
                ) : !p.is_active ? (
                  <span className="shrink-0 rounded-full bg-danger/10 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-danger">
                    Hidden
                  </span>
                ) : null}
              </span>

              {/* Line 2: SKU · Brand + MRP/DP on the same clean baseline (full priced users only) */}
              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs tabular-nums">
                <span className="truncate text-muted">
                  {p.sku_code} · {formatBrandLabel(p.brand)}
                </span>
                {p.prices ? (
                  <span className="inline-flex shrink-0 items-baseline gap-x-1.5 whitespace-nowrap">
                    <span className="font-semibold text-ink">DP {formatINR(p.prices.dp, { whole: true })}</span>
                    <span className="text-muted">MRP {formatINR(p.prices.mrp, { whole: true })}</span>
                  </span>
                ) : null}
              </span>

              {/* Line 3: Colour swatches (always the true colour, no strike; OOS is said in words) */}
              <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                {variants.length > 0 ? (
                  showNamedSwatches ? (
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                      {variants.map((v) => {
                        const vOut = fullOut || oos.has(v.id.toLowerCase());
                        return (
                          <span
                            key={v.id}
                            title={vOut ? `${v.color_name} (${OUT_OF_STOCK})` : v.color_name}
                            className={cn(
                              'inline-flex min-w-0 items-center gap-1 text-[11px] leading-tight',
                              vOut ? 'text-muted' : 'text-ink-2',
                            )}
                          >
                            <SwatchDot hex={v.color_hex} size="xs" />
                            <span className="max-w-[5.5rem] truncate">{v.color_name}</span>
                            {vOut ? <span className="shrink-0 text-[10px] font-semibold text-danger">Out</span> : null}
                          </span>
                        );
                      })}
                    </span>
                  ) : (
                    <span className="flex min-w-0 items-center gap-1">
                      {variants.slice(0, 4).map((v) => {
                        const vOut = fullOut || oos.has(v.id.toLowerCase());
                        return (
                          <span key={v.id} title={vOut ? `${v.color_name} (${OUT_OF_STOCK})` : v.color_name} className="inline-flex">
                            <SwatchDot hex={v.color_hex} size="sm" />
                          </span>
                        );
                      })}
                      {variants.length > 4 ? <span className="text-[11px] text-muted tabular-nums">+{variants.length - 4}</span> : null}
                      {showGaps && p.uncovered ? (
                        <span className="ml-1 truncate text-[11px] text-muted">· {p.uncovered} no photo</span>
                      ) : partialOut ? (
                        <span className="ml-1 truncate text-[11px] font-medium text-gold-ink">
                          · {variants.filter((v) => oos.has(v.id.toLowerCase())).map((v) => v.color_name).join(', ')} out
                        </span>
                      ) : null}
                    </span>
                  )
                ) : (
                  <span className="truncate text-[11px] text-muted">
                    {p.colours} {p.colours === 1 ? 'colour' : 'colours'}
                    {showGaps && p.uncovered ? ` · ${p.uncovered} without photos` : ''}
                  </span>
                )}
              </span>
            </span>
          </Link>

          {full && !waiting && !hiddenRow ? (
            <RowStockControl
              name={p.name}
              summary={summary}
              outCount={outCount}
              total={variants.length}
              control={control}
              expanded={expanded}
              saving={isSaving}
              panelId={panelId}
              onToggleWhole={(inStock) => {
                if (control === 'overlay') {
                  setOverlayId(p.id);
                  setOverlayOpen(true);
                } else setWholeStock(p, inStock);
              }}
              onToggleExpand={() => toggleExpanded(p.id)}
            />
          ) : null}
        </div>

        {/* Inline expandable panel: colour variants, exact DP/MRP prices (full managers only), and 1-tap per-colour switches. */}
        {full && !waiting && control === 'inline' ? (
          <Expand open={expanded}>
            <div id={panelId} className="border-t border-line bg-paper/70">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-ink-2 tabular-nums">
                    {variants.length} {variants.length === 1 ? 'colour' : 'colours'}
                  </span>
                  {partialOut ? (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setWholeStock(p, true)}
                      className="press-sm hit-44 inline-flex h-8 items-center rounded-full px-2.5 text-xs font-semibold text-primary transition-colors hover:bg-tint disabled:opacity-50"
                    >
                      Mark all in stock
                    </button>
                  ) : null}
                </div>
                {!fullOut ? (
                  <Select
                    aria-label={`Availability status for ${p.name}`}
                    value={currentInStockStatus}
                    disabled={isSaving}
                    onChange={(e) => setInStockStatus(p, e.target.value as Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>)}
                    className="h-11 w-auto min-w-[9.5rem] rounded-full px-3 text-xs font-semibold"
                  >
                    {IN_STOCK.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </Select>
                ) : null}
              </div>

              <ul className="divide-y divide-line/70">
                {variants.map((v) => {
                  const vOut = fullOut || oos.has(v.id.toLowerCase());
                  return (
                    <li
                      key={v.id}
                      className={cn('flex min-h-14 items-center gap-2.5 py-2.5 pl-3 transition-colors', vOut && 'bg-tint/55')}
                    >
                      <span
                        aria-hidden
                        className="size-4 shrink-0 rounded-full ring-1 ring-ink/15"
                        style={{ background: v.color_hex ?? 'var(--tint)' }}
                      />

                      {v.thumbUrl ? (
                        <span className="size-9 shrink-0 overflow-hidden rounded-field bg-tint ring-1 ring-black/10">
                          <img src={v.thumbUrl} alt="" loading="lazy" className="size-full object-cover object-[50%_82%]" />
                        </span>
                      ) : null}

                      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-4">
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5">
                            <span className={cn('truncate text-[13px] leading-snug font-semibold', vOut ? 'text-muted' : 'text-ink')}>
                              {v.color_name}
                            </span>
                            {vOut ? <span className="shrink-0 text-[10px] leading-none font-semibold whitespace-nowrap text-danger">Out</span> : null}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted tabular-nums">{v.variant_sku}</p>
                        </div>

                        {v.prices ? (
                          <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-xs whitespace-nowrap tabular-nums sm:mt-0 sm:shrink-0">
                            <span className="font-semibold text-ink">DP {formatINR(v.prices.dp, { whole: true })}</span>
                            <span className="text-muted">MRP {formatINR(v.prices.mrp, { whole: true })}</span>
                          </p>
                        ) : null}
                      </div>

                      <div className="flex w-[4.75rem] shrink-0 items-center justify-center pr-2.5 pl-1">
                        <Switch
                          checked={!vOut}
                          disabled={isSaving}
                          aria-label={`${p.name}, ${v.color_name} is in stock`}
                          onCheckedChange={(inStock) => setVariantInStock(p, v.id, inStock)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </Expand>
        ) : null}

        {/* Lifecycle: only an out-of-stock product can be hidden or deleted from here; a hidden one can be retrieved or deleted.
            An in-stock product has no delete on the row (open it to hide or delete). */}
        {full && !waiting && (fullOut || hiddenRow) ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line/70 px-3 py-1.5">
            {hiddenRow ? (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void retrieveRow(p)}
                className="press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-50"
              >
                <RotateCcw aria-hidden className="size-3.5" /> Retrieve to In stock
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setWholeStock(p, true)}
                  className="press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink transition-colors hover:bg-tint disabled:opacity-50"
                >
                  <RotateCcw aria-hidden className="size-3.5" /> Mark in stock
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setLifecycleError(null);
                    setLifecycle({ id: p.id, kind: 'hide' });
                  }}
                  className="press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink transition-colors hover:bg-tint disabled:opacity-50"
                >
                  <EyeOff aria-hidden className="size-3.5" /> Hide
                </button>
              </>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                setLifecycleError(null);
                setLifecycle({ id: p.id, kind: 'delete' });
              }}
              className="press-sm hit-44 ml-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-danger transition-colors hover:bg-danger/10 disabled:opacity-50"
            >
              <Trash2 aria-hidden className="size-3.5" /> Delete
            </button>
          </div>
        ) : null}

        {problem ? (
          <p role="alert" className="px-3 pb-2.5 text-xs text-danger">
            {p.name} was not changed. {problem}
          </p>
        ) : null}
      </li>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {/* 2-Tier Smart Toolbar */}
      <div className="flex flex-col gap-2">
        {/* Row 1: Search + Filters button (< lg) OR inline Brand / Category / Colour / Sort (lg+) */}
        <div className="flex items-center gap-2">
          <SearchField
            name="product-search"
            label="Search products by name, SKU or colour"
            placeholder="Name, SKU, colour…"
            className="min-w-0 flex-1"
            value={q}
            onChange={(v) => apply(setQ, v)}
          />

          {/* Mobile & tablet compact Filters trigger */}
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            aria-label={activeFilterCount > 0 ? `Filters (${activeFilterCount} active)` : 'Filters'}
            aria-haspopup="dialog"
            className={cn(
              'press-sm relative inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold whitespace-nowrap transition-colors lg:hidden',
              activeFilterCount > 0
                ? 'border-primary bg-primary text-on-primary shadow-sm'
                : 'border-field bg-surface text-ink hover:bg-tint',
            )}
          >
            <SlidersHorizontal aria-hidden className="size-4" />
            <span>Filters</span>
            {activeFilterCount > 0 ? (
              <span className="inline-flex size-4.5 items-center justify-center rounded-full bg-on-primary text-[11px] leading-none font-bold text-primary tabular-nums">
                {activeFilterCount}
              </span>
            ) : null}
          </button>

          {/* Desktop inline selects — single row, zero wrap */}
          <div className="hidden shrink-0 items-center gap-2 lg:flex">
            <Select aria-label="Brand" className="w-36" value={brand} onChange={(e) => apply(setBrand, e.target.value)}>
              {BRAND_OPTIONS.map((b) => (
                <option key={b} value={b}>
                  {b === 'All' ? 'All brands' : b}
                </option>
              ))}
            </Select>
            <Select aria-label="Category" className="w-44" value={inCategory} onChange={(e) => apply(setCategory, e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            {full && colourOptions.length > 0 ? (
              <Select aria-label="Colour" className="w-36" value={colorNorm ? (colourOptions.find((o) => o.key === colorNorm)?.name ?? color) : ''} onChange={(e) => apply(setColor, e.target.value)}>
                <option value="">All colours</option>
                {colourOptions.map((c) => (
                  <option key={c.key} value={c.name}>
                    {c.name} ({c.count})
                  </option>
                ))}
              </Select>
            ) : null}
            <div role="group" aria-label="Sort products" className="inline-flex h-11 shrink-0 items-center rounded-full border border-line bg-surface p-0.5">
              {([['az', 'A–Z'], ['recent', 'Recent']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={sort === value}
                  onClick={() => apply(setSort, value)}
                  className={cn(
                    'hit-44 h-9.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                    sort === value ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 2: Single scrollable quick-status rail */}
        <div
          ref={statusRailRef}
          role="group"
          aria-label="Status"
          className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] md:mx-0 md:px-0"
        >
          <div className="flex w-max items-center gap-1.5">
            {statusItems.map((s) => {
              const on = status === s.slug;
              const count = statusCounts[s.slug];
              return (
                <button
                  key={s.slug}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    apply(setStatus, s.slug);
                    if (s.slug !== status && colorNorm) setColor('');
                  }}
                  className={cn(
                    'press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                    on
                      ? 'border-transparent bg-primary text-on-primary shadow-sm'
                      : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                  )}
                >
                  <span>{s.label}</span>
                  <span className={cn('tabular-nums', on ? 'text-on-primary/75' : 'text-muted')}>{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dedicated Colour Filter Strip (always shown on Out of stock; shown as active pill when filtering by colour elsewhere) */}
        {full && oosView && colourOptions.length > 0 ? (
          <div
            ref={colorRailRef}
            role="group"
            aria-label="Filter out-of-stock products by colour"
            className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] md:mx-0 md:px-0"
          >
            <div className="flex w-max items-center gap-1.5">
              <button
                type="button"
                aria-pressed={!colorNorm}
                onClick={() => apply(setColor, '')}
                className={cn(
                  'press-sm hit-44 inline-flex h-8.5 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                  !colorNorm
                    ? 'border-primary/40 bg-gold-soft/75 font-semibold text-ink'
                    : 'border-line bg-surface text-ink-2 hover:border-line-strong',
                )}
              >
                <span>All colours</span>
                <span className="text-muted tabular-nums">{activeColourTotal}</span>
              </button>
              {colourOptions.map((c) => {
                const on = colorNorm === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => apply(setColor, on ? '' : c.name)}
                    className={cn(
                      'press-sm hit-44 inline-flex h-8.5 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                      on
                        ? 'border-primary bg-primary font-semibold text-on-primary shadow-sm'
                        : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn('size-2.5 shrink-0 rounded-full ring-1', on ? 'ring-on-primary/50' : 'ring-ink/25')}
                      style={{ background: c.hex ?? 'var(--tint)' }}
                    />
                    <span>{c.name}</span>
                    <span className={cn('tabular-nums', on ? 'text-on-primary/75' : 'text-muted')}>{c.count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : !oosView && colorNorm ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => apply(setColor, '')}
              className="press-sm hit-44 inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-tint px-3 text-xs font-semibold text-ink"
            >
              <span>Colour: {color}</span>
              <X aria-hidden className="size-3.5 text-muted" />
            </button>
          </div>
        ) : null}
      </div>

      {/* Compact meta row */}
      <div className="flex min-h-7 items-center justify-between gap-3 text-xs text-muted">
        <p role="status" className="tabular-nums">
          {filtered
            ? `Showing ${shown.length} of ${rows.length}`
            : `${rows.length} ${rows.length === 1 ? 'product' : 'products'}${sort === 'recent' ? ' · Recent first' : ''}`}
        </p>
        {full ? (
          <div role="group" aria-label="Stock editing style" className="ml-auto inline-flex h-9 shrink-0 items-center rounded-full border border-line bg-surface p-0.5">
            {([['overlay', 'Overlay'], ['inline', 'Inline']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={stockMode === value}
                onClick={() => chooseStockMode(value)}
                className={cn(
                  'hit-44 h-8 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                  stockMode === value ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {filtered ? (
          <button
            type="button"
            onClick={reset}
            className="hit-44 text-xs font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
          >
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
          Try clearing filters or searching by name, SKU or colour.
        </EmptyState>
      ) : (
        <div className="relative">
          <div className={cn(railOn && 'pr-7')}>
            <div className="overflow-clip rounded-card border border-line bg-surface shadow-contact">
              {groups.map((g) => (
                <section key={g.letter ?? 'all'} id={g.letter ? `az-${g.letter === '#' ? 'other' : g.letter}` : undefined} className="-scroll-mt-6">
                  {g.letter ? (
                    <h2 className="sticky top-14 z-10 border-y border-line bg-paper/95 px-3 py-1 text-[11px] font-bold tracking-wider text-muted backdrop-blur-sm first:border-t-0">
                      {g.letter}
                    </h2>
                  ) : null}
                  <ul className="divide-y divide-line">{g.items.map(renderRow)}</ul>
                </section>
              ))}
              {visibleTail.length ? (
                <section className="-scroll-mt-6">
                  {main.length ? (
                    <h2 className="border-y border-line bg-paper px-3 py-1.5 text-[11px] font-bold tracking-wider text-muted">
                      Rejected · {tail.length}
                    </h2>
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
        <div className="flex flex-col items-center gap-2 pt-1">
          <Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>
            Load {Math.min(PAGE, shown.length - limit)} more
          </Button>
          <p className="text-xs text-muted tabular-nums">
            {limit} of {shown.length} on screen
          </p>
        </div>
      ) : null}

      {full ? (
        <StockOverlay
          open={overlayOpen}
          row={overlayRow}
          summary={overlayRow ? rowStockSummary(overlayRow) : 'in_stock'}
          inStockOptions={IN_STOCK}
          currentInStock={inStockOptionOf(overlayRow?.availability ?? null)}
          saving={overlayRow ? saving.has(overlayRow.id) : false}
          error={overlayRow ? failed[overlayRow.id] : undefined}
          onClose={() => setOverlayOpen(false)}
          onWhole={(inStock) => overlayRow && setWholeStock(overlayRow, inStock)}
          onVariant={(id, inStock) => overlayRow && setVariantInStock(overlayRow, id, inStock)}
          onStatus={(next) => overlayRow && setInStockStatus(overlayRow, next)}
        />
      ) : null}

      {lifecycleRow ? (
        <LifecycleDialog
          kind={lifecycle?.kind ?? null}
          name={lifecycleRow.name}
          sku={lifecycleRow.sku_code}
          busy={lifecycleBusy}
          error={lifecycleError}
          onConfirm={() => void confirmLifecycle()}
          onClose={() => {
            if (!lifecycleBusy) setLifecycle(null);
          }}
        />
      ) : null}

      {/* Mobile / Tablet Filters Dialog */}
      <FloatingDialog
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filter products"
        size="md"
        focusSelector={null}
        footer={
          <DialogActions>
            <Button
              variant="ghost"
              onClick={() => {
                setBrand('All');
                setCategory('');
                setColor('');
                setSort('az');
                setLimit(PAGE);
              }}
            >
              Reset
            </Button>
            <Button onClick={() => setFiltersOpen(false)}>Show {shown.length}</Button>
          </DialogActions>
        }
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="text-[13px] font-semibold text-ink-2">Brand</legend>
          <div className="flex flex-wrap gap-1.5">
            {BRAND_OPTIONS.map((b) => {
              const on = brand === b;
              return (
                <button
                  key={b}
                  type="button"
                  aria-pressed={on}
                  onClick={() => apply(setBrand, b)}
                  className={cn(
                    'press-sm hit-44 h-10 rounded-full border px-3.5 text-sm font-medium transition-colors',
                    on ? 'border-transparent bg-primary text-on-primary shadow-sm' : 'border-line bg-surface text-ink hover:border-line-strong',
                  )}
                >
                  {b === 'All' ? 'All brands' : b}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="filter-category" className="text-[13px] font-semibold text-ink-2">
            Category
          </label>
          <Select id="filter-category" value={inCategory} onChange={(e) => apply(setCategory, e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>

        {full && colourOptions.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="filter-colour" className="text-[13px] font-semibold text-ink-2">
              {oosView ? 'Out-of-stock colour' : 'Colour'}
            </label>
            <Select
              id="filter-colour"
              value={colorNorm ? (colourOptions.find((o) => o.key === colorNorm)?.name ?? color) : ''}
              onChange={(e) => apply(setColor, e.target.value)}
            >
              <option value="">All colours</option>
              {colourOptions.map((c) => (
                <option key={c.key} value={c.name}>
                  {c.name} ({c.count})
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        <fieldset className="flex flex-col gap-2">
          <legend className="text-[13px] font-semibold text-ink-2">Sort order</legend>
          <div role="radiogroup" aria-label="Sort order" className="grid grid-cols-2 gap-1.5 rounded-field border border-line bg-tint/60 p-1">
            {([['az', 'A–Z'], ['recent', 'Recent first']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={sort === value}
                onClick={() => apply(setSort, value)}
                className={cn(
                  'press-sm min-h-11 rounded-[calc(var(--radius-field)-3px)] text-sm font-semibold transition-colors',
                  sort === value ? 'bg-primary text-on-primary shadow-sm' : 'text-ink-2 hover:bg-surface/80',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </FloatingDialog>
    </div>
  );
}
