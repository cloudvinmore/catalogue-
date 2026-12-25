'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import { EyeOff, ListChecks, RotateCcw, SearchX, Settings2, SlidersHorizontal, Tag, Trash2, X } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { PointMenu } from '@/components/ui/action-menu';
import { SearchField } from '@/components/search-field';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/form';
import { formatBrandLabel, parseBrand } from '@/lib/catalogue-shared';
import { runSafeAction } from '@/lib/net-action';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { DEFAULT_PROMO_SETTINGS, promoCampaignStatus, type PromoSettings } from '@/lib/promo-shared';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock } from '@/lib/specs';
import { BRANDS } from '@/lib/types';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';
import { ActionBar, CancelButton } from './action-bar';
import { bulkProductLifecycle, deleteProduct, hideProduct, loadVariantThumbs, restoreProductToInStock, setProductPromoState, setProductStockState } from './actions';
import { ANGLE_TARGET, needsAngles } from './angles';
import { BulkLifecycleDialog, productCount, type BulkKind, type BulkRun } from './bulk-lifecycle-dialog';
import { LifecycleDialog, type LifecycleKind } from './lifecycle-dialog';
import type { ProductListRow } from './product-list-rows';
import { ProductRow, canActOn, isHiddenRow, type ProductRowApi } from './product-row';
import { PromoSettingsSheet } from './promo-settings-sheet';
import { rowOosSet, rowPromoTotal, rowStockSummary } from './row-stock';
import { StockOverlay, type PromoOverlaySaveInput } from './stock-overlay';
import { ADMIN_PRODUCTS_PATH, buildProductsFilterSearch } from './return-href';

const PAGE = 40;
/** Show the slim A–Z rail only once a filtered A–Z list has 15+ items (short lists like Out of stock get 100% width). */
const RAIL_MIN = 15;
const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] as const;
/** The most one bulk run takes; the server refuses more. */
const MAX_SELECTED = 100;

type Sort = 'az' | 'recent';

type StockOverride = { availability: string | null; outOfStockVariantIds: string[] };
type PromoOverride = { isPromo: boolean; displayFloor: boolean; variantStocks: Record<string, number> };

/** The heading a product sits under: its first letter A to Z (accents dropped), else `#`. */
function letterOf(name: string): string {
  const c = name.trim().normalize('NFD').charAt(0).toUpperCase();
  return c >= 'A' && c <= 'Z' ? c : '#';
}

const byName = (a: ProductListRow, b: ProductListRow) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }) || a.sku_code.localeCompare(b.sku_code);

/** "Needs angles" order: most quoted first, then fewest photos of the main colour, then A to Z. */
const byQuoteRank = (a: ProductListRow, b: ProductListRow) =>
  (a.quoteRank ?? Number.MAX_SAFE_INTEGER) - (b.quoteRank ?? Number.MAX_SAFE_INTEGER) || a.heroPhotoCount - b.heroPhotoCount || byName(a, b);

const colourKey = (name: string) => name.trim().toLowerCase();

/** True when `p` has a colour matching `targetKey`; when `outOnly` is true, that matching colour must itself be out of stock. */
function rowMatchesColour(p: ProductListRow, targetKey: string, outOnly: boolean): boolean {
  const variants = p.variants ?? [];
  if (!variants.length) return false;
  if (!outOnly) return variants.some((v) => colourKey(v.color_name) === targetKey);
  const fullOut = isOutOfStock(p.availability);
  const oos = rowOosSet(p);
  return variants.some((v) => colourKey(v.color_name) === targetKey && (fullOut || oos.has(v.id.toLowerCase())));
}

/**
 * Slim right-edge A to Z rail: tap a letter or drag along it. Letters with no product are dimmed and ignored.
 * Measures the visible space between the list's current top (down to the 72px sticky top bar) and the floating bottom dock
 * so every letter (# through Z) stays completely clear of the dock from scroll 0 without overlapping the page header.
 */
function LetterRail({
  available,
  active,
  selecting,
  onPick,
}: {
  available: ReadonlySet<string>;
  active: string | null;
  selecting: boolean;
  onPick: (letter: string) => void;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const sticky = stickyRef.current;
    if (!outer || !sticky) return;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const isDesktop = window.innerWidth >= 1024;
      // Reserve dock height (64px + 8px on mobile; 72px + 20px on lg) + 20px air, plus ActionBar when selecting.
      const dockClearance = (isDesktop ? 112 : 92) + (selecting ? 64 : 0);
      const stickyTop = 72; // 4.5rem under the 56px top bar
      const rect = outer.getBoundingClientRect();
      const topEdge = Math.max(stickyTop, rect.top);
      const bottomEdge = Math.min(vh - dockClearance, rect.bottom);
      const availableHeight = Math.max(250, Math.min(544, Math.floor(bottomEdge - topEdge)));
      sticky.style.height = `${availableHeight}px`;
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    window.visualViewport?.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
    };
  }, [selecting]);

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
    <div ref={outerRef} aria-label="Jump to letter" role="group" className="absolute inset-y-0 right-0 w-6 sm:w-8">
      <div ref={stickyRef} className="sticky top-[4.5rem] h-[min(22rem,calc(100dvh-11.5rem))] sm:h-[min(34rem,calc(100dvh-11.5rem))]">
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
                'flex w-full flex-1 items-center justify-center text-[10px] leading-none sm:text-xs',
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
            className="pointer-events-none absolute right-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-lg font-semibold text-on-primary shadow-float"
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
  { slug: 'promotions', label: 'Promotions', test: (p: ProductListRow) => p.is_promo },
  // Includes BOTH full-product OOS and partial-colour OOS so managers see every stock issue in one tap.
  { slug: 'out-of-stock', label: OUT_OF_STOCK, test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && rowStockSummary(p) !== 'in_stock' },
  { slug: 'needs-angles', label: 'Needs more photos', test: needsAngles },
  { slug: 'pending-pricing', label: 'Price to set', test: (p: ProductListRow) => p.publish_status === 'PENDING_PRICING' },
  { slug: 'awaiting-approval', label: 'Waiting for approval', test: (p: ProductListRow) => p.publish_status === 'PENDING_APPROVAL' },
  { slug: 'pending-photos', label: 'Waiting for photos', test: (p: ProductListRow) => p.publish_status === 'PENDING_MEDIA' },
  { slug: 'changes-requested', label: 'Changes requested', test: (p: ProductListRow) => p.publish_status === 'CHANGES_REQUESTED' },
  { slug: 'rejected', label: 'Rejected', test: (p: ProductListRow) => p.publish_status === 'REJECTED' },
  { slug: 'missing-photos', label: 'No photo', test: (p: ProductListRow) => p.colours === 0 || p.uncovered > 0 },
  { slug: 'inactive', label: 'Hidden', test: isHiddenRow },
] as const;
type StatusSlug = (typeof STATUSES)[number]['slug'];

function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  const rest = { ...record };
  delete rest[id];
  return rest;
}

/**
 * Redesigned `/admin/products` manager view:
 * - Row 1: Search + `Filters` dialog button on `< lg` (inline Brand, Category, Colour & Sort on `lg:` so nothing wraps!)
 * - Row 2: Single scrollable quick-status rail (`All`, `Out of stock`, and active secondary tabs only)
 * - Dedicated Colour Filter Strip (visible whenever `Out of stock` is selected, or inside `Filters` for any view!)
 * - Compact scannable colour-aware cards (3–4 fit on a 375×812 screen!) with subtle OOS tints & sibling stock controls.
 */
export function ProductsManagerView({
  rows: saved,
  full,
  initialPromoSettings,
  isOwner = false,
}: {
  rows: ProductListRow[];
  full: boolean;
  initialPromoSettings?: PromoSettings;
  isOwner?: boolean;
}) {
  const [overrides, setOverrides] = useState<Record<string, StockOverride>>({});
  const [promoOverrides, setPromoOverrides] = useState<Record<string, PromoOverride>>({});
  const [promoSettings, setPromoSettings] = useState<PromoSettings>(() => initialPromoSettings ?? DEFAULT_PROMO_SETTINGS);
  const [promoSheetOpen, setPromoSheetOpen] = useState(false);
  // Hide / Restore / Delete (full managers): applied at once, the revalidated list then replaces them.
  const [activeOverrides, setActiveOverrides] = useState<Record<string, boolean>>({});
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set());
  // Name and code travel with it, so the dialog can finish closing after its row has gone.
  const [lifecycle, setLifecycle] = useState<{ id: string; kind: LifecycleKind; name: string; sku: string; open: boolean } | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  // A product with several colours (or in Promotions): its row switch opens the stock sheet for that product.
  const [overlayId, setOverlayId] = useState<string | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlayStartPromo, setOverlayStartPromo] = useState(false);
  const [variantThumbs, setVariantThumbs] = useState<Record<string, Record<string, string>>>({});
  const thumbsRequested = useRef<Set<string>>(new Set());
  // Full managers only: the one swiped-open row, the right-click menu and the selection.
  const [openId, setOpenId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulk, setBulk] = useState<BulkRun | null>(null);
  const selectButton = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(new Set<string>());
  const wasInStock = useRef(new Map<string, Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>>());

  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setOverrides((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => saving.has(id))));
    setPromoOverrides((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => saving.has(id))));
    setActiveOverrides({});
    setDeletedIds(new Set());
  }

  const rows = useMemo(
    () =>
      saved
        .filter((p) => !deletedIds.has(p.id))
        .map((p) => {
          const o = overrides[p.id];
          let row = o ? { ...p, availability: o.availability, outOfStockVariantIds: o.outOfStockVariantIds } : p;
          const po = promoOverrides[p.id];
          if (po) {
            row = {
              ...row,
              is_promo: po.isPromo,
              promo_display_floor: po.displayFloor,
              variants: row.variants
                ? row.variants.map((v) => ({
                    ...v,
                    promo_stock: v.id in po.variantStocks ? po.variantStocks[v.id] : v.promo_stock,
                  }))
                : row.variants,
            };
          }
          const active = activeOverrides[p.id];
          return active === undefined ? row : { ...row, is_active: active };
        }),
    [saved, overrides, promoOverrides, activeOverrides, deletedIds],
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
  // "Needs angles" has its own order, so the A–Z / Recent choice (and the letter rail) step aside without being forgotten.
  const anglesView = status === 'needs-angles';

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
    const ordered = anglesView ? [...shown].sort(byQuoteRank) : sort === 'az' ? [...shown].sort(byName) : shown;
    if (status === 'rejected') return { main: ordered, tail: [] as ProductListRow[] };
    return { main: ordered.filter((p) => p.publish_status !== 'REJECTED'), tail: ordered.filter((p) => p.publish_status === 'REJECTED') };
  }, [shown, sort, status, anglesView]);

  const railOn = !anglesView && sort === 'az' && main.length >= RAIL_MIN;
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
    if (s.slug === 'promotions' || s.slug === 'out-of-stock' || s.slug === 'inactive') return full;
    if (s.slug === status) return true;
    return statusCounts[s.slug] > 0;
  });

  const promoStats = useMemo(() => {
    if (!full) return { models: 0, pieces: 0, soldOut: 0 };
    const promoRows = rows.filter((p) => p.is_promo && p.publish_status === 'PUBLISHED' && p.is_active);
    let pieces = 0;
    let soldOut = 0;
    for (const r of promoRows) {
      const total = rowPromoTotal(r);
      pieces += total;
      if (total <= 0) soldOut += 1;
    }
    return { models: promoRows.length, pieces, soldOut };
  }, [rows, full]);

  const activeFilterCount = (brand !== 'All' ? 1 : 0) + (inCategory ? 1 : 0) + (colorNorm ? 1 : 0);
  const filtered = !!q.trim() || activeFilterCount > 0 || status !== 'all';
  const showGaps = status === 'missing-photos' || status === 'pending-photos';

  function apply<T>(set: (value: T) => void, value: T) {
    set(value);
    setLimit(PAGE);
  }

  function reset() {
    if (status !== 'all') setSelected(new Set());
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
        ? `${p.name}: all colours in stock`
        : `${p.name}: ${colourName} ${inStock ? 'in stock' : 'out of stock'}`;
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

  /** Atomically updates Promotions membership and per-colour live stock counts via `admin_set_promo_product`. */
  async function commitPromo(p: ProductListRow, input: PromoOverlaySaveInput): Promise<string | null> {
    if (inFlight.current.has(p.id)) return 'Another update is in progress.';
    inFlight.current.add(p.id);
    setSaving(new Set(inFlight.current));
    setFailed((prev) => without(prev, p.id));

    const res = await runSafeAction(() =>
      setProductPromoState({
        productId: p.id,
        isPromo: input.isPromo,
        displayFloor: input.displayFloor,
        ...(input.isPromo ? { variantStocks: input.variantStocks } : {}),
        ...(input.note ? { note: input.note } : {}),
      }),
    );

    inFlight.current.delete(p.id);
    setSaving(new Set(inFlight.current));
    if (!res.ok) {
      setFailed((prev) => ({ ...prev, [p.id]: res.error }));
      return res.error;
    }
    setPromoOverrides((prev) => ({
      ...prev,
      [p.id]: {
        isPromo: res.data.isPromo,
        displayFloor: res.data.displayFloor,
        variantStocks: res.data.variantStocks,
      },
    }));
    showFlash(
      res.data.isPromo
        ? `${p.name} in Promotions (${res.data.totalStock === 0 ? 'Sold out' : `${res.data.totalStock} pcs`})`
        : `${p.name} returned to regular catalogue`,
    );
    return null;
  }

  /** Hide (from Out of stock), Restore (from Hidden) and Delete: one confirmation for hide and delete, a single tap for retrieve. */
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
      showFlash(`${p.name} is back in the catalogue`);
    } else setFailed((prev) => ({ ...prev, [p.id]: res.error }));
  }

  async function confirmLifecycle() {
    const target = lifecycle;
    if (!target) return;
    setLifecycleBusy(true);
    setLifecycleError(null);
    const res =
      target.kind === 'hide'
        ? await runSafeAction(() => hideProduct({ id: target.id }))
        : await runSafeAction(() => deleteProduct(target.id));
    setLifecycleBusy(false);
    if (!res.ok) return setLifecycleError(res.error);
    setFailed((prev) => without(prev, target.id));
    if (target.kind === 'hide') {
      setActiveOverrides((prev) => ({ ...prev, [target.id]: false }));
      showFlash(`${target.name} hidden. Find it under Hidden.`);
    } else {
      setDeletedIds((prev) => new Set(prev).add(target.id));
      showFlash(`${target.name} deleted`);
    }
    setLifecycle({ ...target, open: false });
  }

  function askLifecycle(id: string, kind: LifecycleKind) {
    const target = rows.find((r) => r.id === id);
    if (!target || inFlight.current.has(id)) return;
    setLifecycleError(null);
    setLifecycle({ id, kind, name: target.name, sku: target.sku_code, open: true });
  }

  /* ---- selection and bulk actions ---- */

  const picked = useMemo(() => rows.filter((p) => selected.has(p.id) && canActOn(p)), [rows, selected]);
  const anySelectable = full && shown.some(canActOn);
  // Restore under Hidden, or whenever everything selected is already hidden.
  const restoring = status === 'inactive' || (picked.length > 0 && picked.every(isHiddenRow));

  function startSelecting(id?: string) {
    setOpenId(null);
    setMenu(null);
    setSelecting(true);
    setSelected(new Set(id ? [id] : []));
  }

  // The bar that had focus is going: hand it back to the button that started this. In an effect, so it runs after a
  // confirmation in the same update has closed (a child's effects run first) and the page takes focus again.
  const refocusSelect = useRef(false);
  const stopSelecting = useCallback(() => {
    refocusSelect.current = true;
    setSelecting(false);
    setSelected(new Set());
  }, []);
  useEffect(() => {
    if (selecting || !refocusSelect.current) return;
    refocusSelect.current = false;
    selectButton.current?.focus({ preventScroll: true });
  }, [selecting]);

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_SELECTED) next.add(id);
      return next;
    });
  }

  function askBulk(kind: BulkKind) {
    const items = picked
      .filter((p) => (kind === 'delete' ? true : kind === 'hide' ? p.is_active : !p.is_active))
      .map((p) => ({ id: p.id, name: p.name, sku: p.sku_code }));
    if (items.length) setBulk({ open: true, kind, items, busy: false, error: null, result: null });
  }

  async function runBulk() {
    if (!bulk || bulk.busy) return;
    const { kind, items } = bulk;
    setBulk({ ...bulk, busy: true, error: null });
    const res = await runSafeAction(() => bulkProductLifecycle({ action: kind, ids: items.map((i) => i.id) }));
    if (!res.ok) return setBulk({ ...bulk, busy: false, error: res.error });

    const { done, failed: refused } = res.data;
    if (kind === 'delete') setDeletedIds((prev) => new Set([...prev, ...done.map((d) => d.id)]));
    else {
      setActiveOverrides((prev) => ({ ...prev, ...Object.fromEntries(done.map((d) => [d.id, kind === 'restore'])) }));
      if (kind === 'restore') {
        setOverrides((prev) => ({
          ...prev,
          ...Object.fromEntries(done.map((d) => [d.id, { availability: d.availability ?? BACK_IN_STOCK, outOfStockVariantIds: [] }])),
        }));
      }
    }
    setFailed((prev) => {
      const next = { ...prev };
      for (const d of done) delete next[d.id];
      for (const f of refused) next[f.id] = f.reason;
      return next;
    });

    if (refused.length) {
      // What did not change stays selected, ready for another go.
      setSelected(new Set(refused.map((f) => f.id)));
      const reasons = new Map(refused.map((f) => [f.id, f.reason]));
      setBulk({
        ...bulk,
        busy: false,
        result: { succeeded: done.length, failed: items.flatMap((i) => (reasons.has(i.id) ? [{ ...i, reason: reasons.get(i.id)! }] : [])) },
      });
      return;
    }
    setBulk({ ...bulk, busy: false, open: false });
    stopSelecting();
    const what = productCount(done.length);
    showFlash(
      kind === 'delete' ? `${what} deleted` : kind === 'hide' ? `${what} hidden. Find ${done.length === 1 ? 'it' : 'them'} under Hidden.` : `${what} is back in the catalogue`,
    );
  }

  // The open row closes when the list scrolls or a tap lands anywhere else.
  useEffect(() => {
    if (!openId) return;
    const shut = () => setOpenId(null);
    const away = (e: PointerEvent) => {
      if ((e.target as Element).closest('[data-row]')?.getAttribute('data-row') !== openId) shut();
    };
    window.addEventListener('scroll', shut, { passive: true });
    document.addEventListener('pointerdown', away, true);
    return () => {
      window.removeEventListener('scroll', shut);
      document.removeEventListener('pointerdown', away, true);
    };
  }, [openId]);

  // Escape closes the open row, then leaves selection. Dialogs and the menu answer their own.
  useEffect(() => {
    if (!selecting && !openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.target instanceof Element && e.target.matches('input:not([type="checkbox"]), select, textarea')) return;
      if (openId) setOpenId(null);
      else stopSelecting();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, openId, stopSelecting]);

  /* ---- the rows' one stable handle on all of the above ---- */

  const byId = (id: string) => rows.find((r) => r.id === id);
  const live: ProductRowApi = {
    beforeOpen: () => syncUrl(filterSearch),
    setWholeStock: (id, inStock) => {
      const row = byId(id);
      if (row) setWholeStock(row, inStock);
    },
    openStock: (id) => {
      setOverlayStartPromo(false);
      setOverlayId(id);
      setOverlayOpen(true);
      if (full && !thumbsRequested.current.has(id)) {
        thumbsRequested.current.add(id);
        void runSafeAction(() => loadVariantThumbs(id)).then((res) => {
          if (!res.ok) {
            thumbsRequested.current.delete(id); // asked again the next time it is opened
            return;
          }
          setVariantThumbs((prev) => ({ ...prev, [id]: res.data }));
        });
      }
    },
    restore: (id) => {
      const row = byId(id);
      if (row) void retrieveRow(row);
    },
    ask: askLifecycle,
    swipeStart: (id) => {
      setMenu(null);
      setOpenId((current) => (current === id ? current : null));
    },
    setOpen: (id, open) => setOpenId((current) => (open ? id : current === id ? null : current)),
    startSelecting,
    toggle: toggleSelected,
    menu: (id, x, y) => setMenu({ id, x, y }),
  };
  const latest = useRef(live);
  useLayoutEffect(() => {
    latest.current = live;
  });
  const [api] = useState<ProductRowApi>(() => ({
    beforeOpen: () => latest.current.beforeOpen(),
    setWholeStock: (id, inStock) => latest.current.setWholeStock(id, inStock),
    openStock: (id) => latest.current.openStock(id),
    restore: (id) => latest.current.restore(id),
    ask: (id, kind) => latest.current.ask(id, kind),
    swipeStart: (id) => latest.current.swipeStart(id),
    setOpen: (id, open) => latest.current.setOpen(id, open),
    startSelecting: (id) => latest.current.startSelecting(id),
    toggle: (id) => latest.current.toggle(id),
    menu: (id, x, y) => latest.current.menu(id, x, y),
  }));

  const rawOverlayRow = overlayId ? (rows.find((r) => r.id === overlayId) ?? null) : null;
  const overlayRow =
    rawOverlayRow && rawOverlayRow.variants && variantThumbs[rawOverlayRow.id]
      ? {
          ...rawOverlayRow,
          variants: rawOverlayRow.variants.map((v) => ({ ...v, thumbUrl: variantThumbs[rawOverlayRow.id][v.id] ?? v.thumbUrl })),
        }
      : rawOverlayRow;
  const menuRow = menu ? (byId(menu.id) ?? null) : null;

  const renderRow = (p: ProductListRow) => (
    <ProductRow
      key={p.id}
      row={p}
      full={full}
      returnHref={returnHref}
      anglesView={anglesView}
      showGaps={showGaps}
      saving={saving.has(p.id)}
      problem={failed[p.id]}
      open={openId === p.id}
      selecting={selecting}
      selected={selected.has(p.id)}
      api={api}
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {/* 2-Tier Smart Toolbar */}
      <div className="flex flex-col gap-2">
        {/* Row 1: Search + Filters button (< lg) OR inline Brand / Category / Colour / Sort (lg+) */}
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            name="product-search"
            label="Search products by name, code or colour"
            placeholder="Search name or code"
            className="min-w-0 flex-1 max-sm:basis-full"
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
                ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink'
                : 'border-field bg-surface text-ink hover:bg-tint',
            )}
          >
            <SlidersHorizontal aria-hidden className="size-4" />
            <span>Filters</span>
            {activeFilterCount > 0 ? <span className="tabular-nums">{activeFilterCount}</span> : null}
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
            {anglesView ? null : (
              <div role="group" aria-label="Sort products" className="inline-flex h-11 shrink-0 items-center rounded-full border border-line bg-tint/80 p-0.5">
                {([['az', 'A–Z'], ['recent', 'Recent']] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={sort === value}
                    onClick={() => apply(setSort, value)}
                    className={cn(
                      'hit-44 h-9.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                      sort === value ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {full ? (
            <button
              ref={selectButton}
              type="button"
              aria-pressed={selecting}
              disabled={!selecting && !anySelectable}
              onClick={() => (selecting ? stopSelecting() : startSelecting())}
              className={cn(
                'press-sm inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold whitespace-nowrap transition-colors disabled:opacity-45',
                selecting ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-field bg-surface text-ink hover:bg-tint',
                'max-sm:ml-auto',
              )}
            >
              <ListChecks aria-hidden className="size-4 max-sm:hidden" />
              Select
            </button>
          ) : null}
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
                    // Hide and Restore swap between views, so a selection does not carry across.
                    if (s.slug !== status) setSelected(new Set());
                    if (s.slug !== status && colorNorm) setColor('');
                  }}
                  className={cn(
                    'press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                    on
                      ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink'
                      : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                  )}
                >
                  <span>{s.label}</span>
                  <span className={cn('tabular-nums', on ? 'text-ink-2' : 'text-muted')}>{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Promotions command bar: live summary metrics + settings & stock ledger trigger (full managers only) */}
        {full && status === 'promotions' ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-contact">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm tabular-nums">
              <span>
                <span className="font-semibold text-ink">{promoStats.models}</span>{' '}
                <span className="text-muted">{promoStats.models === 1 ? 'promo model' : 'promo models'}</span>
              </span>
              <span>
                <span className="font-semibold text-ink">{promoStats.pieces}</span>{' '}
                <span className="text-muted">{promoStats.pieces === 1 ? 'piece left' : 'pieces left'}</span>
              </span>
              <span>
                <span className={cn('font-semibold', promoStats.soldOut > 0 ? 'text-danger' : 'text-ink')}>{promoStats.soldOut}</span>{' '}
                <span className="text-muted">sold out</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                <span aria-hidden className={cn('size-1.5 rounded-full', promoSettings.enabled ? 'bg-ok' : 'bg-muted')} />
                {promoCampaignStatus(promoSettings)}
                {promoSettings.enabled && !promoSettings.dealer_visible ? ' · Staff only' : ''}
              </span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setPromoSheetOpen(true)}>
              <Settings2 aria-hidden className="size-4" />
              Settings &amp; activity
            </Button>
          </div>
        ) : null}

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
                        ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink'
                        : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn('size-2.5 shrink-0 rounded-full ring-1', on ? 'ring-on-primary/50' : 'ring-ink/25')}
                      style={{ background: swatchBackground(c.hex, c.name) }}
                    />
                    <span>{c.name}</span>
                    <span className={cn('tabular-nums', on ? 'text-ink-2' : 'text-muted')}>{c.count}</span>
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

      {filtered ? (
        <div className="flex min-h-11 items-center justify-between gap-3 text-[13px] text-muted">
          <p role="status" className="tabular-nums">
            {anglesView ? (
              <>
                {shown.length} live {shown.length === 1 ? 'product' : 'products'} under {ANGLE_TARGET} photos, most quoted first
              </>
            ) : status === 'missing-photos' ? (
              (() => {
                const hiddenShown = shown.filter(isHiddenRow).length;
                return (
                  <>
                    {shown.length} {shown.length === 1 ? 'product' : 'products'} without all colour photos
                    {hiddenShown ? ` (${shown.length - hiddenShown} live, ${hiddenShown} hidden)` : ''}
                  </>
                );
              })()
            ) : (
              <>
                {shown.length} of {rows.length} {rows.length === 1 ? 'product' : 'products'}
              </>
            )}
          </p>
          <button type="button" onClick={reset} className="hit-44 shrink-0 font-semibold text-primary underline underline-offset-4">
            Show all
          </button>
        </div>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No products match"
          actions={<Button onClick={reset}>Clear search and filters</Button>}
        >
          Check the spelling, or clear the filters.
        </EmptyState>
      ) : (
        <div className="relative">
          <div className={cn(railOn && 'pr-7 sm:pr-9')}>
            <div className="overflow-clip rounded-card border border-line bg-surface shadow-contact">
              {groups.map((g) => (
                <section key={g.letter ?? 'all'} id={g.letter ? `az-${g.letter === '#' ? 'other' : g.letter}` : undefined} className="-scroll-mt-6">
                  {g.letter ? (
                    <h2 className="sticky top-14 z-10 border-y border-line bg-paper/95 px-3 py-1 text-xs font-semibold text-muted backdrop-blur-sm first:border-t-0">
                      {g.letter}
                    </h2>
                  ) : null}
                  <ul className="divide-y divide-line">{g.items.map(renderRow)}</ul>
                </section>
              ))}
              {visibleTail.length ? (
                <section className="-scroll-mt-6">
                  {main.length ? (
                    <h2 className="border-y border-line bg-paper px-3 py-1.5 text-xs font-semibold text-muted">
                      Rejected ({tail.length})
                    </h2>
                  ) : null}
                  <ul className="divide-y divide-line">{visibleTail.map(renderRow)}</ul>
                </section>
              ) : null}
            </div>
          </div>
          {railOn ? <LetterRail available={availableLetters} active={activeLetter} selecting={selecting} onPick={jumpToLetter} /> : null}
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
          initialPromo={overlayStartPromo}
          summary={overlayRow ? rowStockSummary(overlayRow) : 'in_stock'}
          inStockOptions={IN_STOCK}
          currentInStock={inStockOptionOf(overlayRow?.availability ?? null)}
          saving={overlayRow ? saving.has(overlayRow.id) : false}
          error={overlayRow ? failed[overlayRow.id] : undefined}
          onClose={() => setOverlayOpen(false)}
          onWhole={(inStock) => overlayRow && setWholeStock(overlayRow, inStock)}
          onVariant={(id, inStock) => overlayRow && setVariantInStock(overlayRow, id, inStock)}
          onStatus={(next) => overlayRow && setInStockStatus(overlayRow, next)}
          onPromoSave={(input) => (overlayRow ? commitPromo(overlayRow, input) : Promise.resolve('Product not found.'))}
        />
      ) : null}

      {full ? (
        <PromoSettingsSheet
          open={promoSheetOpen}
          onClose={() => setPromoSheetOpen(false)}
          settings={promoSettings}
          isOwner={isOwner}
          onSaved={setPromoSettings}
        />
      ) : null}

      {lifecycle ? (
        <LifecycleDialog
          kind={lifecycle.kind}
          open={lifecycle.open}
          name={lifecycle.name}
          sku={lifecycle.sku}
          busy={lifecycleBusy}
          error={lifecycleError}
          onConfirm={() => void confirmLifecycle()}
          onClose={() => {
            if (!lifecycleBusy) setLifecycle({ ...lifecycle, open: false });
          }}
        />
      ) : null}

      {bulk ? (
        <BulkLifecycleDialog
          run={bulk}
          onConfirm={() => void runBulk()}
          onClose={() => {
            if (!bulk.busy) setBulk({ ...bulk, open: false });
          }}
        />
      ) : null}

      {menu && menuRow ? (
        <PointMenu
          at={menu}
          label={`Actions for ${menuRow.name}`}
          onClose={() => setMenu(null)}
          items={[
            menuRow.is_promo
              ? { key: 'promo-stock', label: 'Edit promo stock', icon: <Tag aria-hidden />, onSelect: () => api.openStock(menuRow.id) }
              : {
                  key: 'promo-move',
                  label: 'Move to Promotions',
                  icon: <Tag aria-hidden />,
                  onSelect: () => {
                    api.openStock(menuRow.id);
                    setOverlayStartPromo(true);
                  },
                },
            ...(menuRow.is_promo
              ? [
                  {
                    key: 'promo-remove',
                    label: 'Remove from Promotions',
                    icon: <RotateCcw aria-hidden />,
                    onSelect: () =>
                      void commitPromo(menuRow, {
                        isPromo: false,
                        displayFloor: menuRow.promo_display_floor,
                        variantStocks: {},
                      }),
                  },
                ]
              : []),
            isHiddenRow(menuRow)
              ? { key: 'restore', label: 'Restore', icon: <RotateCcw aria-hidden />, onSelect: () => api.restore(menuRow.id) }
              : { key: 'hide', label: 'Hide', icon: <EyeOff aria-hidden />, onSelect: () => askLifecycle(menuRow.id, 'hide') },
            { key: 'delete', label: 'Delete', icon: <Trash2 aria-hidden />, tone: 'danger', onSelect: () => askLifecycle(menuRow.id, 'delete') },
          ]}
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
                    on ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink hover:border-line-strong',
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

        {anglesView ? null : (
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
                    sort === value ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
        )}
      </FloatingDialog>

      {selecting ? (
        <ActionBar
          width="max-w-[1440px]"
          status={
            <span className="font-semibold tabular-nums">
              {picked.length} selected{picked.length >= MAX_SELECTED ? ' (the most at one time)' : ''}
            </span>
          }
        >
          <Button onClick={() => askBulk(restoring ? 'restore' : 'hide')} disabled={!picked.length}>
            {restoring ? <RotateCcw aria-hidden /> : <EyeOff aria-hidden />}
            {restoring ? 'Restore' : 'Hide'}
          </Button>
          <Button variant="outline" className="text-danger" onClick={() => askBulk('delete')} disabled={!picked.length}>
            <Trash2 aria-hidden />
            Delete
          </Button>
          <CancelButton onClick={stopSelecting} />
        </ActionBar>
      ) : null}
    </div>
  );
}
