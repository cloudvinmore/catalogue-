'use client';

import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ImageOff, Search, X } from 'lucide-react';
import { m } from 'motion/react';
import { loadCatalogueIndex } from '@/app/(internal)/admin/dealers/actions';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { GLIDE } from '@/components/motion/presets';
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
import { OutOfStockTag } from '@/components/out-of-stock-mark';
import { formatRupees, round2 } from '@/lib/money';
import { isOutOfStock } from '@/lib/specs';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

const OFFLINE_INDEX_ERROR = 'No connection. Check the network and try again.';
const PRICE_PRESETS = [
  { label: 'No limit', max: null },
  { label: '≤ ₹10,000', max: 10_000 },
  { label: '≤ ₹25,000', max: 25_000 },
  { label: '≤ ₹50,000', max: 50_000 },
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

/**
 * Three tactile brand selector pills (reused by Approve's Setup tab and the full catalogue access picker).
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
      <div role="group" aria-label="Brands this dealer may see" className="grid grid-cols-3 gap-2">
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
                'press-sm relative flex min-h-14 flex-col items-center justify-center gap-1 overflow-hidden rounded-card border px-2 py-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                active ? 'border-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-tint/60',
              )}
            >
              {active ? <m.span layoutId={`${uid}-brand-${b.value}`} transition={GLIDE} aria-hidden className="absolute inset-0 bg-primary" /> : null}
              <span className="relative z-10 flex min-h-[16px] items-center justify-center" translate="no">
                {hasWordmark(b.value) ? (
                  <BrandWordmark brand={b.value} height={b.value === 'WESTLA' ? '10px' : '12px'} align="center" decorative />
                ) : (
                  <span className="text-[13px] leading-none font-semibold">{b.label}</span>
                )}
                {hasWordmark(b.value) ? <span className="sr-only">{b.label}</span> : null}
              </span>
              {count !== undefined ? (
                <span className={cn('relative z-10 text-[11px] leading-none font-medium tabular-nums', active ? 'text-on-primary/80' : 'text-muted')}>
                  {count} {count === 1 ? 'model' : 'models'}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {emptySelected.map((b) => (
        <p key={b.value} className="text-xs text-muted">
          No {b.label} model is visible with these filters.
        </p>
      ))}
    </div>
  );
}

/**
 * Sticky impact bar for the dialog footer: live model count, active filter chips, 0-visible warning and reset button.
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
  const canReset = !isDefaultAccess(draft) && !(locked && draft.categories === null && draft.mode === 'EXCLUDE' && draft.hidden_product_ids.length === 0 && draft.allowed_product_ids.length === 0 && draft.hidden_variant_ids.length === 0);
  const chips = accessChips(draft);
  const zero = vis.products.size === 0;

  return (
    <div aria-live="polite" className="flex flex-col gap-1.5 border-b border-line pb-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn('text-sm font-semibold tabular-nums', zero ? 'text-danger' : 'text-ink')}>
          {locked ? `Up to ${vis.products.size} of ${total} models visible` : `${vis.products.size} of ${total} models visible`}
        </p>
        <Button variant="ghost" size="sm" className="hit-44 -mr-2 h-8 px-2.5 text-xs text-muted hover:text-ink" disabled={!canReset} onClick={onReset}>
          Reset filters
        </Button>
      </div>
      {zero ? (
        <p className="text-xs font-medium text-danger">No model would be visible. Widen the filter.</p>
      ) : chips.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <Badge key={c} className="px-2 py-0.5 text-[11px] leading-tight">
              {c}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Full per-dealer catalogue access picker:
 * Brands → Categories → Price limit (gated by can.mrp / can.dp) → Models + collapsible Colours (N).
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

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
      {/* Left column: Brands, Categories, Price limit (sticky on desktop/tablet) */}
      <div className="flex min-w-0 flex-col gap-5 md:sticky md:top-0 md:self-start">
        {showBrands ? (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[15px] font-semibold text-ink">Brands</h3>
            <BrandPills index={index} draft={draft} onChange={onChange} />
          </section>
        ) : null}

        <section className="flex flex-col gap-2.5">
          <h3 className="text-[15px] font-semibold text-ink">Categories</h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={allCategoriesActive}
              onClick={() => onChange({ ...draft, categories: null })}
              className={cn(
                'press-sm inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors',
                allCategoriesActive ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-tint/60',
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
                    active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-tint/60',
                  )}
                >
                  <span>{category}</span>
                  <span className={cn('text-xs tabular-nums', active ? 'text-on-primary/80' : 'text-muted')}>{count}</span>
                </button>
              );
            })}
          </div>
          {categoryCounts.length === 0 ? <p className="text-xs text-muted">No categories in the selected brands.</p> : null}
        </section>

        {canShowPriceBlock ? (
          <section className="flex flex-col gap-2.5">
            <h3 className="text-[15px] font-semibold text-ink">Price limit</h3>
            {locked ? (
              <p className="rounded-field border border-line bg-tint/60 px-3.5 py-3 text-xs leading-relaxed text-muted">
                A price limit set by someone with price access also applies.
              </p>
            ) : (
              <div className="flex flex-col gap-3 rounded-card border border-line bg-tint/35 p-3.5">
                <div className="flex flex-col gap-1.5">
                  <div role="radiogroup" aria-label="Price comparison basis" className="grid grid-cols-2 gap-1 rounded-field border border-line bg-surface p-1">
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
                            'press-sm min-h-11 rounded-tag px-3 text-[13px] font-semibold transition-colors',
                            active ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint',
                            !index.can.dp && 'col-span-2',
                          )}
                        >
                          {basis === 'DP' ? 'Dealer price' : 'MRP'}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted">{effectiveBasis === 'DP' ? 'Compared with dealer price.' : 'Compared with MRP.'}</p>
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
                          active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-tint/60',
                        )}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${uid}-max-price`} className="text-[13px] font-semibold text-ink-2">
                    Max price (₹)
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
                  />
                </div>

                {showMin ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={`${uid}-min-price`} className="text-[13px] font-semibold text-ink-2">
                        Min price (₹)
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
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowMin(true)}
                    className="inline-flex min-h-11 w-fit items-center text-[13px] font-semibold text-primary hover:underline"
                  >
                    Add a minimum
                  </button>
                )}

                {showPriceError ? (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {priceCheck.error}
                  </p>
                ) : null}
              </div>
            )}
          </section>
        ) : null}
      </div>

      {/* Right column: Mode switch, search, models + collapsible Colours (N) */}
      <section className="flex min-w-0 flex-col gap-3.5">
        <div className="flex flex-col gap-2">
          <h3 className="text-[15px] font-semibold text-ink">Models</h3>
          <div role="radiogroup" aria-label="Model selection mode" className="grid grid-cols-1 gap-1 rounded-field border border-line bg-tint/60 p-1 sm:grid-cols-2">
            {(
              [
                { mode: 'EXCLUDE', label: 'All matching, hide some' },
                { mode: 'INCLUDE', label: 'Only the models I pick' },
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
                    'press-sm relative min-h-11 rounded-tag px-3 text-[13px] font-semibold transition-colors',
                    active ? 'text-on-primary' : 'text-ink-2 hover:bg-surface/60 hover:text-ink',
                  )}
                >
                  {active ? <m.span layoutId={`${uid}-mode`} transition={GLIDE} aria-hidden className="absolute inset-0 rounded-tag bg-primary" /> : null}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted">
            {draft.mode === 'EXCLUDE' ? 'New products appear automatically.' : 'New products stay hidden until you add them.'}
          </p>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              type="search"
              autoComplete="off"
              aria-label="Search models"
              placeholder="Name, SKU, colour or category"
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
                    active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-tint/60',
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
          <div className="rounded-card border border-line bg-tint/40 px-4 py-8 text-center">
            <p className="text-sm font-medium text-ink">
              {needle
                ? `No models match “${search.trim()}”.`
                : listView === 'marked'
                  ? draft.mode === 'INCLUDE'
                    ? 'No models selected yet.'
                    : 'No models hidden.'
                  : 'No models match these brands, categories or price limit.'}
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
                Show matching models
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
            {outsidePoolCount} more {outsidePoolCount === 1 ? 'is' : 'are'} outside the brands, categories or price limit.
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
      <div className="flex items-start gap-3 px-3.5 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint text-muted">
          {p.heroUrl ? (
            <img src={p.heroUrl} alt="" width={40} height={40} loading="lazy" decoding="async" className={cn('size-full object-cover object-[50%_82%]', soldOut && 'opacity-90 saturate-[0.35]')} />
          ) : (
            <ImageOff className="size-4" aria-hidden />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm leading-snug font-semibold break-words text-ink">{p.name}</span>
            {soldOut ? <OutOfStockTag /> : null}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <span className={cn('size-1.5 shrink-0 rounded-full', brandDot[p.brand])} aria-hidden />
              {p.sku_code}
            </span>
            {p.mrp_price != null ? <span>MRP {formatRupees(p.mrp_price)}</span> : null}
            {index.can.dp && p.dp_price != null ? <span>DP {formatRupees(p.dp_price)}</span> : null}
          </p>
          {noColourLeft ? <p className="mt-1 text-xs font-medium text-danger">No colour left · this model is hidden.</p> : null}

          {p.variants.length > 0 ? (
            <button
              type="button"
              aria-expanded={coloursOpen}
              onClick={onToggleColours}
              className="mt-0.5 inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-ink-2 hover:text-primary"
            >
              <span>
                Colours ({p.variants.length}){hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ''}
              </span>
              <ChevronDown className={cn('size-3.5 transition-transform duration-200', coloursOpen && 'rotate-180')} aria-hidden />
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center pt-1.5">
          <Switch checked={included} onCheckedChange={onToggleProduct} aria-label={`Show ${p.name} to this dealer`} />
        </div>
      </div>

      {coloursOpen && p.variants.length > 0 ? (
        <div className="flex flex-wrap gap-2 border-t border-line bg-tint/30 px-3.5 py-2.5">
          {p.variants.map((v) => {
            const withinLimit = variantInScope(v, p, neutralVariantsDraft, index.can);
            const active = withinLimit && !draft.hidden_variant_ids.includes(v.id);
            let limitNote: string | null = null;
            if (!withinLimit && activeLimit) {
              const base = activeLimit.basis === 'DP' ? p.dp_price : p.mrp_price;
              const vPrice = base != null ? round2(base + (v.price_delta ?? 0)) : null;
              if (vPrice === null) limitNote = 'No price';
              else if (activeLimit.max !== null && vPrice > activeLimit.max) limitNote = 'Over the limit';
              else limitNote = 'Under minimum';
            }
            return (
              <button
                key={v.id}
                type="button"
                aria-pressed={active}
                disabled={!withinLimit}
                onClick={() => onToggleVariant(v.id, !active)}
                className={cn(
                  'press-sm inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55',
                  !withinLimit
                    ? 'border-dashed border-line-strong bg-soft text-muted'
                    : active
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-line bg-surface text-ink-2 line-through hover:border-line-strong hover:bg-tint/60',
                )}
              >
                <span className="size-3 shrink-0 rounded-full ring-1 ring-ink/20" style={{ background: v.color_hex ?? 'var(--tint)' }} aria-hidden />
                <span>{v.color_name}</span>
                {limitNote ? <span className="text-[11px] font-normal no-underline">({limitNote})</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </li>
  );
}
