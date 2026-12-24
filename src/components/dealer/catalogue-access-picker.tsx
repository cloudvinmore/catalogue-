'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ImageOff, Search, X } from 'lucide-react';
import { m } from 'motion/react';
import { loadCatalogueIndex } from '@/app/(internal)/admin/dealers/actions';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { Expand } from '@/components/motion/expand';
import { GLIDE } from '@/components/motion/presets';
import { OutOfStockTag } from '@/components/out-of-stock-mark';
import { Badge, brandDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import {
  ACCESS_CAPS,
  accessChips,
  countByBrand,
  countByCategory,
  isDefaultAccess,
  isLockedPrice,
  priceVisible,
  productInScope,
  variantInScope,
  visibleSet,
  type AccessDraft,
  type CatalogueIndex,
  type IndexProduct,
  type PriceBasis,
  type PriceLimit,
} from '@/lib/dealer/catalogue-access';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { formatRupees, round2 } from '@/lib/money';
import { isOutOfStock } from '@/lib/specs';
import type { Brand } from '@/lib/types';
import { TRAY_FILL } from '@/components/ui/pill-styles';
import { cn } from '@/lib/utils';
import { OFFLINE_ERROR } from '@/lib/net-action';

const OFFLINE_INDEX_ERROR = OFFLINE_ERROR;
const PRICE_PRESETS = [
  { label: 'No limit', max: null },
  { label: '≤ ₹10k', max: 10_000 },
  { label: '≤ ₹25k', max: 25_000 },
  { label: '≤ ₹50k', max: 50_000 },
] as const;
const PAGE_SIZE = 50;
const PRICE_RE = /^\d{1,10}(\.\d{1,2})?$/;

let cachedIndex: CatalogueIndex | null = null;
let inflightIndex: Promise<{ ok: true; data: CatalogueIndex } | { ok: false; error: string }> | null = null;

function fetchIndexOnce(): Promise<{ ok: true; data: CatalogueIndex } | { ok: false; error: string }> {
  if (cachedIndex) return Promise.resolve({ ok: true, data: cachedIndex });
  if (!inflightIndex) {
    inflightIndex = loadCatalogueIndex()
      .then((res) => {
        if (res.ok) cachedIndex = res.data;
        return res;
      })
      .catch(() => ({ ok: false as const, error: OFFLINE_INDEX_ERROR }))
      .finally(() => {
        inflightIndex = null;
      });
  }
  return inflightIndex;
}

/**
 * Loads the approver catalogue index (migration 055) once per page load and caches it at module scope.
 * Pass `{ enabled: open }` so pages never fetch until a dialog actually opens.
 */
export function useCatalogueIndex(opts?: { enabled?: boolean }) {
  const enabled = opts?.enabled ?? true;
  const [index, setIndex] = useState<CatalogueIndex | null>(() => cachedIndex);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    if (cachedIndex) {
      setIndex(cachedIndex);
      setError(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    fetchIndexOnce().then((res) => {
      if (!alive) return;
      setLoading(false);
      if (res.ok) setIndex(res.data);
      else setError(res.error);
    });
    return () => {
      alive = false;
    };
  }, [enabled, round]);

  const reload = useCallback(() => {
    cachedIndex = null;
    setError(null);
    setRound((n) => n + 1);
  }, []);

  return { index, loading, error, reload };
}

function isPriceLockedForViewer(draft: AccessDraft, can: { mrp: boolean; dp: boolean }): boolean {
  if (isLockedPrice(draft.price)) return true;
  if (draft.price === null) return false;
  return draft.price.basis === 'DP' ? !can.dp : !can.mrp;
}

/** Validates raw min/max text inputs without fighting in-progress typing. */
function validatePriceInputs(minText: string, maxText: string): {
  error: string | null;
  min: number | null;
  max: number | null;
  ready: boolean;
} {
  const minTrim = minText.trim();
  const maxTrim = maxText.trim();
  let min: number | null = null;
  let max: number | null = null;

  if (minTrim) {
    if (!PRICE_RE.test(minTrim)) return { error: 'Enter a valid minimum price (up to 2 decimal places).', min: null, max: null, ready: false };
    min = Number(minTrim);
    if (!Number.isFinite(min) || min <= 0 || min > ACCESS_CAPS.maxPrice) {
      return { error: 'Minimum price must be above zero.', min: null, max: null, ready: false };
    }
  }
  if (maxTrim) {
    if (!PRICE_RE.test(maxTrim)) return { error: 'Enter a valid maximum price (up to 2 decimal places).', min: null, max: null, ready: false };
    max = Number(maxTrim);
    if (!Number.isFinite(max) || max <= 0 || max > ACCESS_CAPS.maxPrice) {
      return { error: 'Maximum price must be above zero.', min: null, max: null, ready: false };
    }
  }
  if (min !== null && max !== null && min > max) {
    return { error: 'Minimum price cannot be above maximum price.', min, max, ready: false };
  }
  return { error: null, min, max, ready: true };
}

function toggleItem(list: string[], id: string, add: boolean): string[] {
  if (add) return list.includes(id) ? list : [...list, id];
  return list.filter((x) => x !== id);
}

function formatPriceSummary(price: AccessDraft['price'], locked: boolean): string {
  if (locked) return 'Restricted by price limit';
  if (!price || isLockedPrice(price)) return 'No limit';
  const basis = price.basis === 'DP' ? 'DP' : 'MRP';
  if (price.min !== null && price.max !== null) return `${formatRupees(price.min)}–${formatRupees(price.max)} ${basis}`;
  if (price.max !== null) return `Up to ${formatRupees(price.max)} ${basis}`;
  if (price.min !== null) return `From ${formatRupees(price.min)} ${basis}`;
  return 'No limit';
}

function canResetDraft(draft: AccessDraft, can: { mrp: boolean; dp: boolean }): boolean {
  const locked = isPriceLockedForViewer(draft, can);
  if (isDefaultAccess(draft)) return false;
  if (
    locked &&
    draft.categories === null &&
    draft.mode === 'EXCLUDE' &&
    draft.hidden_product_ids.length === 0 &&
    draft.allowed_product_ids.length === 0 &&
    draft.hidden_variant_ids.length === 0
  ) {
    return false;
  }
  return true;
}

/**
 * Three tactile brand selector cards (reused by Approve's Setup tab and the Catalogue Access picker).
 * Keeps at least one brand selected so the draft is always valid.
 */
export function BrandPills({
  index,
  draft,
  onChange,
}: {
  index: CatalogueIndex | null;
  draft: AccessDraft;
  onChange: (next: AccessDraft) => void;
}) {
  const uid = useId();
  const counts = useMemo(() => (index ? countByBrand(index, draft) : null), [index, draft]);
  const emptySelected = counts ? DEALER_BRANDS.filter((b) => draft.brands.includes(b.value) && counts[b.value] === 0) : [];

  function toggleBrand(brand: Brand) {
    const active = draft.brands.includes(brand);
    if (active && draft.brands.length === 1) return; // keep at least one brand
    const nextBrands = active ? draft.brands.filter((b) => b !== brand) : DEALER_BRANDS.map((b) => b.value).filter((b) => b === brand || draft.brands.includes(b));
    onChange({ ...draft, brands: nextBrands });
  }

  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Brands this dealer may see" className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-3">
        {DEALER_BRANDS.map((b) => {
          const active = draft.brands.includes(b.value);
          const count = counts?.[b.value];
          const onlyOne = active && draft.brands.length === 1;
          return (
            <button
              key={b.value}
              type="button"
              aria-pressed={active}
              title={onlyOne ? 'At least one brand is required' : undefined}
              onClick={() => toggleBrand(b.value)}
              className={cn(
                'press-sm relative flex min-h-14 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-card border px-3 py-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                active ? 'border-primary text-ink' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-tint/60',
              )}
            >
              {active ? <m.span layoutId={`${uid}-brand-${b.value}`} transition={GLIDE} aria-hidden className="absolute inset-0 bg-primary/[0.1]" /> : null}
              <span className="relative z-10 flex min-h-[16px] items-center justify-center" translate="no">
                {hasWordmark(b.value) ? (
                  <BrandWordmark brand={b.value} height={b.value === 'WESTLA' ? '10px' : '12px'} align="center" decorative />
                ) : (
                  <span className="text-[13px] leading-none font-semibold">{b.label}</span>
                )}
                {hasWordmark(b.value) ? <span className="sr-only">{b.label}</span> : null}
              </span>
              {count !== undefined ? (
                <span className={cn('relative z-10 text-[11px] leading-none font-medium tabular-nums', active ? 'text-ink-2' : 'text-muted')}>
                  {count} {count === 1 ? 'product' : 'products'}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {emptySelected.map((b) => (
        <p key={b.value} className="text-xs text-muted">
          No {b.label} product is visible with these filters.
        </p>
      ))}
    </div>
  );
}

/**
 * Calm sticky footer readout for the dialog: visible model count, 0-visible warning, and Reset filters action.
 * Active filter chips live once in the picker's top summary strip so nothing is repeated.
 */
export function AccessImpactBar({
  index,
  draft,
  onReset,
}: {
  index: CatalogueIndex;
  draft: AccessDraft;
  onReset: () => void;
}) {
  const vis = useMemo(() => visibleSet(index, draft), [index, draft]);
  const total = index.products.length;
  const locked = isPriceLockedForViewer(draft, index.can);
  const canReset = canResetDraft(draft, index.can);
  const zero = vis.products.size === 0;

  return (
    <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 pb-1">
      <div className="min-w-0">
        <p className={cn('text-sm font-semibold tabular-nums', zero ? 'text-danger' : 'text-ink')}>
          {locked ? `Up to ${vis.products.size} of ${total} products visible` : `${vis.products.size} of ${total} products visible`}
        </p>
        {zero ? <p className="text-xs font-medium text-danger">Widen the filter so at least one product stays visible.</p> : null}
      </div>
      {canReset ? (
        <Button variant="ghost" size="sm" className="hit-44 -mr-2 text-xs text-muted hover:text-ink" onClick={onReset}>
          Reset filters
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Redesigned calm per-dealer catalogue access picker with progressive disclosure:
 * Scope summary -> Brand cards -> Collapsible Category & Price rows -> Model & Colour overrides.
 * Controlled component; all predicates come straight from `lib/dealer/catalogue-access.ts`.
 */
export function DealerCatalogueAccessPicker({
  index,
  draft,
  onChange,
  showBrands = true,
  onPriceErrorChange,
}: {
  index: CatalogueIndex;
  draft: AccessDraft;
  onChange: (next: AccessDraft) => void;
  showBrands?: boolean;
  onPriceErrorChange?: (hasError: boolean) => void;
}) {
  const uid = useId();
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [listView, setListView] = useState<'all' | 'marked'>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [openColours, setOpenColours] = useState<ReadonlySet<string>>(() => new Set());
  // Progressive disclosure: start closed on default rules so models stay immediately reachable on 375px phones; auto-open when customized.
  const [categoriesOpen, setCategoriesOpen] = useState(() => draft.categories !== null);
  const [priceOpen, setPriceOpen] = useState(() => draft.price !== null && !isLockedPrice(draft.price));
  const [showMin, setShowMin] = useState(() => draft.price !== null && !isLockedPrice(draft.price) && draft.price.min !== null);

  const locked = isPriceLockedForViewer(draft, index.can);
  const editablePrice = !locked && !isLockedPrice(draft.price) ? draft.price : null;
  const activeLimit = priceVisible(draft.price, index.can);
  const canShowPriceBlock = index.can.mrp || draft.price !== null;

  const [basisChoice, setBasisChoice] = useState<PriceBasis>(() => editablePrice?.basis ?? 'MRP');
  const [minText, setMinText] = useState(() => (editablePrice?.min != null ? String(editablePrice.min) : ''));
  const [maxText, setMaxText] = useState(() => (editablePrice?.max != null ? String(editablePrice.max) : ''));
  const [priceTouched, setPriceTouched] = useState(false);

  // Sync text inputs if the draft price was cleared or changed externally (e.g. Reset filters in the footer).
  const prevPriceRef = useRef(draft.price);
  useEffect(() => {
    const prev = prevPriceRef.current;
    prevPriceRef.current = draft.price;
    if (prev === draft.price) return;
    if (draft.price === null) {
      setMinText('');
      setMaxText('');
      setPriceTouched(false);
    } else if (!isLockedPrice(draft.price)) {
      setBasisChoice(draft.price.basis);
      const parsed = validatePriceInputs(minText, maxText);
      if (parsed.min !== draft.price.min) setMinText(draft.price.min != null ? String(draft.price.min) : '');
      if (parsed.max !== draft.price.max) setMaxText(draft.price.max != null ? String(draft.price.max) : '');
      if (draft.price.min !== null) setShowMin(true);
    }
  }, [draft.price, minText, maxText]);

  const priceCheck = useMemo(() => (locked ? { error: null, min: null, max: null, ready: true } : validatePriceInputs(minText, maxText)), [locked, minText, maxText]);
  const showPriceError = priceTouched && priceCheck.error !== null;

  useEffect(() => {
    onPriceErrorChange?.(!locked && priceCheck.error !== null);
  }, [locked, priceCheck.error, onPriceErrorChange]);

  const effectiveBasis: PriceBasis = basisChoice === 'DP' && index.can.dp ? 'DP' : 'MRP';

  function commitPrice(nextBasis: PriceBasis, nextMinText: string, nextMaxText: string) {
    if (locked) return;
    const safeBasis: PriceBasis = nextBasis === 'DP' && index.can.dp ? 'DP' : 'MRP';
    const check = validatePriceInputs(nextMinText, nextMaxText);
    if (!check.ready) return;
    if (check.min === null && check.max === null) {
      const next: AccessDraft = { ...draft, price: null };
      prevPriceRef.current = next.price;
      onChange(next);
      return;
    }
    const nextPrice: PriceLimit = { basis: safeBasis, min: check.min, max: check.max };
    prevPriceRef.current = nextPrice;
    onChange({ ...draft, price: nextPrice });
  }

  function applyPreset(max: number | null) {
    if (locked) return;
    setPriceTouched(false);
    if (max === null) {
      setMinText('');
      setMaxText('');
      const next: AccessDraft = { ...draft, price: null };
      prevPriceRef.current = null;
      onChange(next);
      return;
    }
    const currentMin = validatePriceInputs(minText, '').min;
    const keepMin = currentMin !== null && currentMin <= max ? currentMin : null;
    const nextMinText = keepMin !== null ? String(keepMin) : '';
    const nextMaxText = String(max);
    setMinText(nextMinText);
    setMaxText(nextMaxText);
    const nextPrice: PriceLimit = { basis: effectiveBasis, min: keepMin, max };
    prevPriceRef.current = nextPrice;
    onChange({ ...draft, price: nextPrice });
  }

  const vis = useMemo(() => visibleSet(index, draft), [index, draft]);
  const summaryChips = useMemo(() => accessChips(draft), [draft]);
  const categoryCounts = useMemo(() => countByCategory(index, draft), [index, draft]);
  const validProductIds = useMemo(() => new Set(index.products.map((p) => p.id)), [index.products]);
  const markedSet = useMemo(
    () => new Set((draft.mode === 'INCLUDE' ? draft.allowed_product_ids : draft.hidden_product_ids).filter((id) => validProductIds.has(id))),
    [draft.mode, draft.allowed_product_ids, draft.hidden_product_ids, validProductIds],
  );

  // Products in the selected brand + category + visible price pool (ignoring manual model/colour toggles so toggled-off rows stay toggleable).
  const poolProducts = useMemo(() => {
    const neutralDraft: AccessDraft = {
      ...draft,
      mode: 'EXCLUDE',
      hidden_product_ids: [],
      allowed_product_ids: [],
    };
    return index.products.filter((p) => productInScope(p, neutralDraft, index.can));
  }, [index, draft]);

  const outsidePoolCount = index.products.length - poolProducts.length;
  const needle = deferredSearch.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    const base = listView === 'marked' ? index.products.filter((p) => markedSet.has(p.id)) : poolProducts;
    if (!needle) return base;
    return base.filter((p) => {
      if (p.name.toLowerCase().includes(needle)) return true;
      if (p.sku_code.toLowerCase().includes(needle)) return true;
      if (p.categories.some((c) => c.toLowerCase().includes(needle))) return true;
      return p.variants.some((v) => v.color_name.toLowerCase().includes(needle) || v.variant_sku.toLowerCase().includes(needle));
    });
  }, [index.products, listView, markedSet, poolProducts, needle]);

  const shownProducts = filteredProducts.slice(0, visibleCount);
  const remaining = filteredProducts.length - shownProducts.length;

  function toggleCategory(cat: string) {
    if (draft.categories === null) {
      onChange({ ...draft, categories: [cat] });
      return;
    }
    const next = draft.categories.includes(cat) ? draft.categories.filter((c) => c !== cat) : [...draft.categories, cat];
    onChange({ ...draft, categories: next.length === 0 ? null : next });
  }

  function toggleColoursOpen(id: string) {
    setOpenColours((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allCategoriesActive = draft.categories === null;
  const categorySummary = allCategoriesActive
    ? 'All categories'
    : draft.categories!.length <= 2
      ? draft.categories!.join(', ')
      : `${draft.categories!.length} categories selected`;

  return (
    <div className="flex flex-col gap-6">
      {/* Live scope summary: calm single-line overview with active rule chips */}
      <div className="flex flex-col gap-2 border-b border-line pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className={cn('text-base font-semibold tabular-nums', vis.products.size === 0 ? 'text-danger' : 'text-ink')}>
            {locked ? `Up to ${vis.products.size} of ${index.products.length} products visible` : `${vis.products.size} of ${index.products.length} products visible`}
          </p>
          <span className="text-xs text-muted">{isDefaultAccess(draft) ? 'Full brand access' : 'Custom rules active'}</span>
        </div>
        {summaryChips.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {summaryChips.map((chip) => (
              <Badge key={chip} className="border-line bg-tint/70 px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                {chip}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      {/* Section 1: Brands (full width so official wordmarks always breathe cleanly) */}
      {showBrands ? (
        <section className="flex flex-col gap-2.5">
          <h3 className="text-sm font-semibold text-ink">Brands</h3>
          <BrandPills index={index} draft={draft} onChange={onChange} />
        </section>
      ) : null}

      {/* Section 2: Progressive-disclosure scope filters inside one clean hairline panel */}
      <section className="flex flex-col gap-2.5">
        <h3 className="text-sm font-semibold text-ink">Scope filters</h3>
        <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {/* Categories row */}
          <div>
            <button
              type="button"
              aria-expanded={categoriesOpen}
              onClick={() => setCategoriesOpen((v) => !v)}
              className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-tint/45 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-ink">Categories</span>
                <span className="mt-0.5 block truncate text-[13px] text-muted">{categorySummary}</span>
              </span>
              <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none', categoriesOpen && 'rotate-180')} aria-hidden />
            </button>
            <Expand open={categoriesOpen}>
              <div className="border-t border-line/70 px-4 py-3.5">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={allCategoriesActive}
                    onClick={() => onChange({ ...draft, categories: null })}
                    className={cn(
                      'press-sm inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors',
                      allCategoriesActive ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                    )}
                  >
                    All categories
                  </button>
                  {categoryCounts.map(({ category, count }) => {
                    const active = draft.categories !== null && draft.categories.includes(category);
                    return (
                      <button
                        key={category}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleCategory(category)}
                        className={cn(
                          'press-sm inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                          active ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                        )}
                      >
                        <span>{category}</span>
                        <span className={cn('text-xs tabular-nums', active ? 'text-ink-2' : 'text-muted')}>{count}</span>
                      </button>
                    );
                  })}
                </div>
                {categoryCounts.length === 0 ? <p className="text-xs text-muted">No categories in the selected brands.</p> : null}
              </div>
            </Expand>
          </div>

          {/* Price limit row */}
          {canShowPriceBlock ? (
            <div>
              <button
                type="button"
                aria-expanded={priceOpen}
                onClick={() => !locked && setPriceOpen((v) => !v)}
                disabled={locked}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-tint/45 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-medium text-ink">Price limit</span>
                  <span className="mt-0.5 block truncate text-[13px] text-muted tabular-nums">{formatPriceSummary(draft.price, locked)}</span>
                </span>
                {locked ? (
                  <span className="shrink-0 text-xs font-medium text-muted">Locked</span>
                ) : (
                  <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none', priceOpen && 'rotate-180')} aria-hidden />
                )}
              </button>
              {!locked ? (
                <Expand open={priceOpen}>
                  <div className="flex flex-col gap-4 border-t border-line/70 px-4 py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div role="radiogroup" aria-label="Price comparison basis" className="grid grid-cols-2 gap-1 rounded-full bg-tint p-1 sm:inline-grid sm:w-auto sm:min-w-56">
                        {(['MRP', ...(index.can.dp ? (['DP'] as const) : [])] as PriceBasis[]).map((basis) => {
                          const active = effectiveBasis === basis;
                          return (
                            <button
                              key={basis}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => {
                                setBasisChoice(basis);
                                commitPrice(basis, minText, maxText);
                              }}
                              className={cn(
                                'press-sm min-h-10 hit-44 rounded-full px-4 text-[13px] font-semibold transition-colors',
                                active ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                                !index.can.dp && 'col-span-2',
                              )}
                            >
                              {basis === 'DP' ? 'Dealer price' : 'MRP'}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {PRICE_PRESETS.map((preset) => {
                          const active =
                            preset.max === null
                              ? draft.price === null && !minText.trim() && !maxText.trim()
                              : editablePrice !== null && editablePrice.max === preset.max && editablePrice.min === null;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              aria-pressed={active}
                              onClick={() => applyPreset(preset.max)}
                              className={cn(
                                'press-sm inline-flex min-h-11 items-center rounded-full border px-3 text-xs font-semibold tabular-nums transition-colors',
                                active ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                              )}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <label htmlFor={`${uid}-max-price`} className="text-[13px] font-semibold text-ink-2">
                          Maximum {effectiveBasis} (₹)
                        </label>
                        <Input
                          id={`${uid}-max-price`}
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="No limit"
                          value={maxText}
                          aria-invalid={showPriceError && !priceCheck.ready && maxText.trim() !== '' ? true : undefined}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMaxText(val);
                            commitPrice(effectiveBasis, minText, val);
                          }}
                          onBlur={() => setPriceTouched(true)}
                          className="tabular-nums"
                        />
                      </div>

                      {showMin ? (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label htmlFor={`${uid}-min-price`} className="text-[13px] font-semibold text-ink-2">
                              Minimum {effectiveBasis} (₹)
                            </label>
                            <button
                              type="button"
                              className="hit-44 text-xs font-medium text-muted hover:text-ink"
                              onClick={() => {
                                setShowMin(false);
                                setMinText('');
                                commitPrice(effectiveBasis, '', maxText);
                              }}
                            >
                              Clear
                            </button>
                          </div>
                          <Input
                            id={`${uid}-min-price`}
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            placeholder="No minimum"
                            value={minText}
                            aria-invalid={showPriceError && minText.trim() !== '' ? true : undefined}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMinText(val);
                              commitPrice(effectiveBasis, val, maxText);
                            }}
                            onBlur={() => setPriceTouched(true)}
                            className="tabular-nums"
                          />
                        </div>
                      ) : (
                        <div className="flex items-end">
                          <button
                            type="button"
                            onClick={() => setShowMin(true)}
                            className="inline-flex min-h-11 items-center text-[13px] font-semibold text-primary hover:underline"
                          >
                            + Add minimum price
                          </button>
                        </div>
                      )}
                    </div>

                    {showPriceError ? (
                      <p role="alert" className="text-xs font-medium text-danger">
                        {priceCheck.error}
                      </p>
                    ) : null}
                  </div>
                </Expand>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Section 3: Model & Colour Overrides */}
      <section className="flex flex-col gap-3.5 border-t border-line pt-5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink">Product exceptions</h3>
            <p className="mt-0.5 text-xs text-muted">
              {draft.mode === 'EXCLUDE' ? 'New matching products appear automatically unless turned off.' : 'Only products switched on here appear. New products stay hidden.'}
            </p>
          </div>
          <div role="radiogroup" aria-label="Product selection mode" className="grid shrink-0 grid-cols-2 gap-1 rounded-full bg-tint p-1">
            {(
              [
                { mode: 'EXCLUDE', label: 'Include all' },
                { mode: 'INCLUDE', label: 'Selected only' },
              ] as const
            ).map((opt) => {
              const active = draft.mode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    onChange({ ...draft, mode: opt.mode });
                    setListView('all');
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={cn(
                    'press-sm relative min-h-10 hit-44 rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors',
                    active ? 'text-ink' : 'text-ink-2 hover:text-ink',
                  )}
                >
                  {active ? <m.span layoutId={`${uid}-mode`} transition={GLIDE} aria-hidden className={TRAY_FILL} /> : null}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              type="search"
              autoComplete="off"
              aria-label="Search products"
              placeholder="Search name, code, colour or category"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              className="pr-11 pl-10"
            />
            {search ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  setVisibleCount(PAGE_SIZE);
                }}
                className="absolute top-1/2 right-0 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-ink"
              >
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <div className="flex shrink-0 gap-1.5">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'marked', label: draft.mode === 'INCLUDE' ? `Selected (${markedSet.size})` : `Hidden (${markedSet.size})` },
              ] as const
            ).map((pill) => {
              const active = listView === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setListView(pill.key);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={cn(
                    'press-sm inline-flex min-h-11 items-center rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap tabular-nums transition-colors',
                    active ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                  )}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        {shownProducts.length > 0 ? (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {shownProducts.map((p) => (
              <ModelRow
                key={p.id}
                product={p}
                index={index}
                draft={draft}
                activeLimit={activeLimit}
                coloursOpen={openColours.has(p.id)}
                onToggleColours={() => toggleColoursOpen(p.id)}
                onToggleProduct={(show) => {
                  if (draft.mode === 'INCLUDE') {
                    onChange({ ...draft, allowed_product_ids: toggleItem(draft.allowed_product_ids, p.id, show) });
                  } else {
                    onChange({ ...draft, hidden_product_ids: toggleItem(draft.hidden_product_ids, p.id, !show) });
                  }
                }}
                onToggleVariant={(variantId, show) => {
                  onChange({ ...draft, hidden_variant_ids: toggleItem(draft.hidden_variant_ids, variantId, !show) });
                }}
              />
            ))}
          </ul>
        ) : (
          <div className="rounded-card border border-line bg-tint/35 px-4 py-8 text-center">
            <p className="text-sm font-medium text-ink">
              {needle
                ? `No products match “${search.trim()}”.`
                : listView === 'marked'
                  ? draft.mode === 'INCLUDE'
                    ? 'No products selected yet.'
                    : 'No products hidden.'
                  : 'No products match these brands, categories or price limit.'}
            </p>
            {needle || listView === 'marked' ? (
              <Button
                variant="outline"
                size="sm"
                className="hit-44 mt-3"
                onClick={() => {
                  setSearch('');
                  setListView('all');
                }}
              >
                Show matching products
              </Button>
            ) : null}
          </div>
        )}

        {remaining > 0 ? (
          <Button variant="outline" className="w-full" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
            Show {Math.min(PAGE_SIZE, remaining)} more ({remaining} left)
          </Button>
        ) : null}

        {listView === 'all' && outsidePoolCount > 0 ? (
          <p className="text-xs text-muted tabular-nums">
            {outsidePoolCount} more {outsidePoolCount === 1 ? 'product is' : 'products are'} outside the selected brands, categories or price limit.
          </p>
        ) : null}
      </section>
    </div>
  );
}

function ModelRow({
  product: p,
  index,
  draft,
  activeLimit,
  coloursOpen,
  onToggleColours,
  onToggleProduct,
  onToggleVariant,
}: {
  product: IndexProduct;
  index: CatalogueIndex;
  draft: AccessDraft;
  activeLimit: PriceLimit | null;
  coloursOpen: boolean;
  onToggleColours: () => void;
  onToggleProduct: (show: boolean) => void;
  onToggleVariant: (variantId: string, show: boolean) => void;
}) {
  const soldOut = isOutOfStock(p.availability);
  const included = draft.mode === 'INCLUDE' ? draft.allowed_product_ids.includes(p.id) : !draft.hidden_product_ids.includes(p.id);
  const neutralVariantsDraft = useMemo(() => ({ ...draft, hidden_variant_ids: [] as string[] }), [draft]);
  const hiddenCount = p.variants.filter((v) => draft.hidden_variant_ids.includes(v.id)).length;
  const visibleColourCount = p.variants.filter((v) => variantInScope(v, p, draft, index.can)).length;
  const noColourLeft = included && p.variants.length > 0 && visibleColourCount === 0;

  return (
    <li className="flex flex-col">
      <div className="flex items-start gap-3 px-4 py-3.5">
        <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-field border border-line/70 bg-tint text-muted">
          {p.heroUrl ? (
            <img src={p.heroUrl} alt="" width={44} height={44} loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" />
          ) : (
            <ImageOff className="size-4" aria-hidden />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('text-sm leading-snug font-semibold break-words', included ? 'text-ink' : 'text-muted')}>{p.name}</span>
            {soldOut ? <OutOfStockTag /> : null}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <span className={cn('size-1.5 shrink-0 rounded-full', brandDot[p.brand])} aria-hidden />
              {p.sku_code}
            </span>
            {p.mrp_price != null ? <span>MRP {formatRupees(p.mrp_price)}</span> : null}
            {index.can.dp && p.dp_price != null ? <span>DP {formatRupees(p.dp_price)}</span> : null}
          </p>
          {noColourLeft ? <p className="mt-1 text-xs font-medium text-danger">No colour visible, so this product stays hidden.</p> : null}

          {p.variants.length > 0 ? (
            <button
              type="button"
              aria-expanded={coloursOpen}
              onClick={onToggleColours}
              className="mt-0.5 inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-ink-2 transition-colors hover:text-primary"
            >
              <span>
                {p.variants.length} {p.variants.length === 1 ? 'colour' : 'colours'}
                {hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ''}
              </span>
              <ChevronDown className={cn('size-3.5 transition-transform duration-200 motion-reduce:transition-none', coloursOpen && 'rotate-180')} aria-hidden />
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center pt-1.5">
          <Switch checked={included} onCheckedChange={onToggleProduct} aria-label={`Show ${p.name} to this dealer`} />
        </div>
      </div>

      {coloursOpen && p.variants.length > 0 ? (
        <div className="grid grid-cols-1 gap-2 border-t border-line bg-tint/25 px-4 py-3 sm:grid-cols-2">
          {p.variants.map((v) => {
            const withinLimit = variantInScope(v, p, neutralVariantsDraft, index.can);
            const active = withinLimit && !draft.hidden_variant_ids.includes(v.id);
            let statusLabel = active ? 'Shown' : 'Hidden';
            if (!withinLimit && activeLimit) {
              const base = activeLimit.basis === 'DP' ? p.dp_price : p.mrp_price;
              const vPrice = base != null ? round2(base + (v.price_delta ?? 0)) : null;
              if (vPrice === null) statusLabel = 'No price';
              else if (activeLimit.max !== null && vPrice > activeLimit.max) statusLabel = 'Over limit';
              else statusLabel = 'Below minimum';
            }
            return (
              <button
                key={v.id}
                type="button"
                aria-pressed={active}
                disabled={!withinLimit}
                onClick={() => onToggleVariant(v.id, !active)}
                className={cn(
                  'press-sm flex min-h-11 w-full items-center gap-2.5 rounded-field border px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed',
                  !withinLimit
                    ? 'border-dashed border-line-strong bg-soft/60 text-muted'
                    : active
                      ? 'border-primary/40 bg-surface text-ink'
                      : 'border-line bg-tint/60 text-muted hover:border-line-strong',
                )}
              >
                <span className="size-4 shrink-0 rounded-full ring-1 ring-ink/15" style={{ background: swatchBackground(v.color_hex, v.color_name) }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{v.color_name}</span>
                <span className={cn('shrink-0 text-[11px] font-semibold', !withinLimit ? 'text-muted' : active ? 'text-ok' : 'text-muted')}>{statusLabel}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </li>
  );
}
