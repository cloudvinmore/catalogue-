'use client';

import { swatchBackground } from '@/lib/color-presets';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2, Play, RotateCcw } from 'lucide-react';
import { previewSlideshowAction, startSlideshowAction } from '@/app/kiosk/actions';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { brandDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import {
  DEFAULT_SLIDESHOW_FILTER,
  KIOSK_RETURN_KEY,
  formatSlideshowCount,
  type KioskBrandFilter,
  type SlideshowAvailability,
  type SlideshowFilter,
  type SlideshowPreviewPayload,
} from '@/lib/kiosk-shared';
import { cn } from '@/lib/utils';

type FilterSnapshot = {
  filter: SlideshowFilter;
  minText: string;
  maxText: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  /** Called right after saving a valid non-empty filter cookie. Defaults to navigating to `/kiosk`. */
  onStarted?: () => void;
};

const inrNumber = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

const BRAND_LABEL: Record<KioskBrandFilter, string> = {
  ALL: 'All brands',
  WESTLA: 'VESLA',
  WONDERWOOD: 'Wonderwud',
  GENERAL: 'General',
};

function parseMrpInput(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function buildRequestFilter(
  base: SlideshowFilter,
  showMrp: boolean,
  minText: string,
  maxText: string,
): SlideshowFilter {
  const out: SlideshowFilter = {
    brand: base.brand,
    categories: base.categories,
    colour: base.colour,
    availability: base.availability,
    recentlyAdded: base.recentlyAdded,
    tags: base.tags,
  };
  if (showMrp) {
    const min = parseMrpInput(minText);
    const max = parseMrpInput(maxText);
    if (min !== null || max !== null) {
      out.mrp = { ...(min !== null ? { min } : {}), ...(max !== null ? { max } : {}) };
    }
  }
  return out;
}

const CHIP_BASE =
  'press-sm inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-[13px] font-medium transition-[background-color,border-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const CHIP_OFF = 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-tint hover:text-ink';
const CHIP_ON = 'border-primary/45 bg-primary/[0.1] font-semibold text-ink';

/**
 * Setup dialog opened when selecting "Showroom slideshow" from Present, Home, or "Change filters"
 * on an empty `/kiosk` screen. Shows only the permitted pool's options, updates the live match
 * count 300ms after changes, omits MRP inputs completely without price access, and refuses to start
 * at 0 matches.
 */
export function SlideshowSetupDialog({ open, onClose, onStarted }: Props) {
  const mrpMinId = useId();
  const mrpMaxId = useId();
  const recentLabelId = useId();

  const [filter, setFilter] = useState<SlideshowFilter>(DEFAULT_SLIDESHOW_FILTER);
  const [minText, setMinText] = useState('');
  const [maxText, setMaxText] = useState('');
  const [preview, setPreview] = useState<SlideshowPreviewPayload | null>(null);
  const [history, setHistory] = useState<FilterSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const debounceRef = useRef<number | null>(null);
  const skipNextDebounceRef = useRef(false);
  const lastEditKeyRef = useRef<string | null>(null);

  // MRP Guard #2: render MRP inputs ONLY when the server returned an `mrp` key at all.
  const hasMrp = Boolean(preview && 'mrp' in preview && preview.mrp != null);

  const minVal = parseMrpInput(minText);
  const maxVal = parseMrpInput(maxText);
  const invertedMrp = hasMrp && minVal !== null && maxVal !== null && minVal > maxVal;

  const runPreview = useCallback(async (payload: SlideshowFilter | null, seedFilter: boolean) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    const res = await previewSlideshowAction(payload);
    if (seq !== reqSeqRef.current) return;
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setPreview(res.preview);
    if (seedFilter) {
      skipNextDebounceRef.current = true;
      setFilter(res.filter);
      setMinText(res.filter.mrp?.min != null ? String(res.filter.mrp.min) : '');
      setMaxText(res.filter.mrp?.max != null ? String(res.filter.mrp.max) : '');
      setHistory([]);
    }
  }, []);

  // Load initial options + any active signed filter cookie when opened.
  useEffect(() => {
    if (!open) {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      return;
    }
    void runPreview(null, true);
  }, [open, runPreview]);

  const hasPreview = preview !== null;

  // Debounce live count updates 300ms after any filter edit.
  useEffect(() => {
    if (!open || !hasPreview) return;
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      const req = buildRequestFilter(filter, hasMrp, minText, maxText);
      void runPreview(req, false);
    }, 300);
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [open, filter, minText, maxText, hasMrp, hasPreview, runPreview]);

  const pushHistory = (editKey?: string) => {
    if (editKey && lastEditKeyRef.current === editKey) return;
    lastEditKeyRef.current = editKey ?? null;
    setHistory((prev) => [...prev.slice(-19), { filter, minText, maxText }]);
  };

  const updateFilter = (updater: (prev: SlideshowFilter) => SlideshowFilter) => {
    pushHistory();
    setFilter(updater);
  };

  const toggleCategory = (cat: string) => {
    updateFilter((prev) => {
      const exists = prev.categories.some((c) => c.toLowerCase() === cat.toLowerCase());
      return {
        ...prev,
        categories: exists
          ? prev.categories.filter((c) => c.toLowerCase() !== cat.toLowerCase())
          : [...prev.categories, cat],
      };
    });
  };

  const toggleAvailability = (status: SlideshowAvailability) => {
    updateFilter((prev) => {
      const exists = prev.availability.includes(status);
      return {
        ...prev,
        availability: exists
          ? prev.availability.filter((s) => s !== status)
          : [...prev.availability, status],
      };
    });
  };

  const toggleTag = (tag: string) => {
    updateFilter((prev) => {
      const exists = prev.tags.some((t) => t.toLowerCase() === tag.toLowerCase());
      return {
        ...prev,
        tags: exists
          ? prev.tags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
          : [...prev.tags, tag],
      };
    });
  };

  const clearLastFilter = () => {
    lastEditKeyRef.current = null;
    if (history.length > 0) {
      const prev = history[history.length - 1];
      setHistory((h) => h.slice(0, -1));
      setFilter(prev.filter);
      setMinText(prev.minText);
      setMaxText(prev.maxText);
      return;
    }
    resetFilters();
  };

  const resetFilters = () => {
    lastEditKeyRef.current = null;
    const locked = preview?.lockedBrand ?? null;
    const next: SlideshowFilter = { ...DEFAULT_SLIDESHOW_FILTER, brand: locked ?? 'ALL' };
    setHistory([]);
    setFilter(next);
    setMinText('');
    setMaxText('');
  };

  const hasAnySelection = useMemo(() => {
    const locked = preview?.lockedBrand ?? null;
    return (
      (!locked && filter.brand !== 'ALL') ||
      filter.categories.length > 0 ||
      filter.colour !== null ||
      filter.availability.length > 0 ||
      filter.recentlyAdded ||
      filter.tags.length > 0 ||
      (hasMrp && (minText.trim() !== '' || maxText.trim() !== ''))
    );
  }, [preview?.lockedBrand, filter, hasMrp, minText, maxText]);

  const handleStart = async () => {
    if (starting || loading || !preview || preview.total === 0) return;
    setStarting(true);
    setError(null);
    const req = buildRequestFilter(filter, hasMrp, minText, maxText);
    const res = await startSlideshowAction(req);
    if (!res.ok) {
      setStarting(false);
      setError(res.error);
      void runPreview(req, false);
      return;
    }
    try {
      const currentPath = window.location.pathname + window.location.search;
      if (window.location.pathname !== '/kiosk') {
        sessionStorage.setItem(KIOSK_RETURN_KEY, currentPath);
      }
    } catch {
      /* storage blocked */
    }
    if (onStarted) {
      setStarting(false);
      onStarted();
      return;
    }
    window.location.assign('/kiosk');
  };

  const total = preview?.total ?? 0;
  const zeroMatch = !loading && preview !== null && total === 0;
  const countLabel =
    preview === null
      ? 'Loading…'
      : loading
        ? 'Updating…'
        : formatSlideshowCount(total);

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Showroom slideshow"
      size="lg"
      mobileFullScreen
      busy={starting}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-0.5">
            <p
              aria-live="polite"
              role="status"
              className={cn(
                'text-sm font-semibold tabular-nums',
                zeroMatch ? 'text-danger' : 'text-ink',
              )}
            >
              {countLabel}
            </p>
            {preview?.capped && !loading ? (
              <p className="text-xs text-muted">Showing the 200 newest products.</p>
            ) : null}
          </div>

          <DialogActions className="sm:items-center">
            <Button
              variant="ghost"
              onClick={resetFilters}
              disabled={starting || !hasAnySelection}
            >
              <RotateCcw className="size-4" aria-hidden />
              Reset
            </Button>
            <Button
              onClick={() => void handleStart()}
              disabled={starting || loading || preview === null || total === 0}
            >
              {starting ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Play className="size-4" aria-hidden />
              )}
              Start slideshow
            </Button>
          </DialogActions>
        </div>
      }
    >
      {error ? (
        <div
          role="alert"
          className="rounded-card border border-danger/35 bg-danger/5 px-4 py-3 text-sm text-danger"
        >
          {error}
        </div>
      ) : null}

      {preview === null && loading ? (
        <div className="flex flex-col gap-5 py-2" aria-hidden>
          <div className="h-10 w-56 animate-pulse rounded-full bg-tint" />
          <div className="h-px bg-line" />
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-10 w-24 animate-pulse rounded-full bg-tint" />
            ))}
          </div>
          <div className="h-px bg-line" />
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 w-28 animate-pulse rounded-full bg-tint" />
            ))}
          </div>
        </div>
      ) : preview ? (
        <div className="flex flex-col divide-y divide-line">
          {/* Brand */}
          <section className="flex flex-col gap-2.5 pb-4" aria-label="Brand">
            <h3 className="text-[13px] font-semibold text-ink-2">Brand</h3>
            {preview.lockedBrand ? (
              <p className="inline-flex w-fit items-center gap-2 rounded-full bg-tint px-3.5 py-2 text-sm font-medium text-ink">
                <span className={cn('size-2 rounded-full', brandDot[preview.lockedBrand])} aria-hidden />
                {hasWordmark(preview.lockedBrand) ? (
                  <>
                    <BrandWordmark
                      brand={preview.lockedBrand}
                      height={preview.lockedBrand === 'WESTLA' ? '11px' : '13px'}
                      className="text-ink"
                    />
                    <span className="text-muted">only</span>
                  </>
                ) : (
                  <span>{formatBrandLabel(preview.lockedBrand)} only</span>
                )}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Select brand">
                {preview.brands.map((b) => {
                  const active = filter.brand === b;
                  return (
                    <button
                      key={b}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateFilter((prev) => ({ ...prev, brand: b }))}
                      className={cn(CHIP_BASE, active ? CHIP_ON : CHIP_OFF)}
                    >
                      {b !== 'ALL' ? (
                        <span
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            brandDot[b],
                            active && 'ring-1 ring-on-primary/50',
                          )}
                          aria-hidden
                        />
                      ) : null}
                      {hasWordmark(b) ? (
                        <BrandWordmark
                          brand={b}
                          height={b === 'WESTLA' ? '10px' : '12px'}
                          className={'text-ink'}
                        />
                      ) : (
                        <span>{BRAND_LABEL[b]}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Categories */}
          {preview.categories.length > 0 ? (
            <section className="flex flex-col gap-2.5 py-4" aria-label="Category">
              <h3 className="text-[13px] font-semibold text-ink-2">Category</h3>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Select categories">
                {preview.categories.map((cat) => {
                  const active = filter.categories.some((c) => c.toLowerCase() === cat.value.toLowerCase());
                  return (
                    <button
                      key={cat.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleCategory(cat.value)}
                      className={cn(CHIP_BASE, active ? CHIP_ON : CHIP_OFF)}
                    >
                      <span>{cat.value}</span>
                      <span className={cn('text-xs tabular-nums', active ? 'text-ink-2' : 'text-muted')}>
                        {cat.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Colour (single select; skips generic "Standard", out-of-stock, and photo-less colours) */}
          {preview.colours.length > 0 ? (
            <section className="flex flex-col gap-2.5 py-4" aria-label="Colour">
              <h3 className="text-[13px] font-semibold text-ink-2">Colour</h3>
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto overscroll-contain pr-1" role="group" aria-label="Select colour">
                <button
                  type="button"
                  aria-pressed={filter.colour === null}
                  onClick={() => updateFilter((prev) => ({ ...prev, colour: null }))}
                  className={cn(CHIP_BASE, filter.colour === null ? CHIP_ON : CHIP_OFF)}
                >
                  All colours
                </button>
                {preview.colours.map((c) => {
                  const active = filter.colour !== null && filter.colour.toLowerCase() === c.name.toLowerCase();
                  return (
                    <button
                      key={c.name}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        updateFilter((prev) => ({
                          ...prev,
                          colour: active ? null : c.name,
                        }))
                      }
                      className={cn(CHIP_BASE, active ? CHIP_ON : CHIP_OFF)}
                    >
                      <span
                        className={cn(
                          'size-3.5 shrink-0 rounded-full ring-1',
                          active ? 'ring-on-primary/60' : 'ring-ink/20',
                        )}
                        style={{ background: swatchBackground(c.hex, c.name) }}
                        aria-hidden
                      />
                      <span className="max-w-[10rem] truncate">{c.name}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* Availability */}
          <section className="flex flex-col gap-2.5 py-4" aria-label="Availability">
            <h3 className="text-[13px] font-semibold text-ink-2">Availability</h3>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Select availability">
              {preview.availability.map((opt) => {
                const active = filter.availability.includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleAvailability(opt.value)}
                    className={cn(CHIP_BASE, active ? CHIP_ON : CHIP_OFF)}
                  >
                    <span>{opt.value}</span>
                    <span className={cn('text-xs tabular-nums', active ? 'text-ink-2' : 'text-muted')}>
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* MRP range (STRICTLY rendered only when preview carries an `mrp` key from a priced viewer) */}
          {hasMrp && preview.mrp ? (
            <section className="flex flex-col gap-2.5 py-4" aria-label="MRP range">
              <h3 className="text-[13px] font-semibold text-ink-2">MRP range (₹)</h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={mrpMinId} className="text-xs font-medium text-muted">
                    Minimum MRP
                  </label>
                  <input
                    id={mrpMinId}
                    name="mrp_min"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    autoComplete="off"
                    value={minText}
                    placeholder={`${inrNumber.format(preview.mrp.min)}…`}
                    onChange={(e) => {
                      pushHistory('mrp-min');
                      setMinText(e.target.value);
                    }}
                    className="h-11 w-full rounded-field border border-field bg-surface px-3.5 text-sm text-ink tabular-nums placeholder:text-muted/80 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primary/25"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={mrpMaxId} className="text-xs font-medium text-muted">
                    Maximum MRP
                  </label>
                  <input
                    id={mrpMaxId}
                    name="mrp_max"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    autoComplete="off"
                    value={maxText}
                    placeholder={`${inrNumber.format(preview.mrp.max)}…`}
                    onChange={(e) => {
                      pushHistory('mrp-max');
                      setMaxText(e.target.value);
                    }}
                    className="h-11 w-full rounded-field border border-field bg-surface px-3.5 text-sm text-ink tabular-nums placeholder:text-muted/80 focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primary/25"
                  />
                </div>
              </div>
              {invertedMrp ? (
                <p className="text-xs text-danger">Minimum MRP is higher than maximum MRP.</p>
              ) : null}
            </section>
          ) : null}

          {/* Recently added (only when 0 < recentCount < poolTotal) */}
          {preview.recentAvailable ? (
            <section className="py-4" aria-label="Recently added">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span id={recentLabelId} className="block text-[13px] font-semibold text-ink-2">
                    Recently added
                  </span>
                  <span className="mt-0.5 block text-xs text-muted tabular-nums">
                    Last 30 days ({preview.recentCount})
                  </span>
                </div>
                <Switch
                  checked={filter.recentlyAdded}
                  aria-labelledby={recentLabelId}
                  onCheckedChange={(checked) => updateFilter((prev) => ({ ...prev, recentlyAdded: checked }))}
                />
              </div>
            </section>
          ) : null}

          {/* Tags (only when genuine public tags exist on 2+ products) */}
          {preview.tags.length > 0 ? (
            <section className="flex flex-col gap-2.5 pt-4" aria-label="Tags">
              <h3 className="text-[13px] font-semibold text-ink-2">Tags</h3>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Select tags">
                {preview.tags.map((tag) => {
                  const active = filter.tags.some((t) => t.toLowerCase() === tag.value.toLowerCase());
                  return (
                    <button
                      key={tag.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleTag(tag.value)}
                      className={cn(CHIP_BASE, active ? CHIP_ON : CHIP_OFF)}
                    >
                      <span>{tag.value}</span>
                      <span className={cn('text-xs tabular-nums', active ? 'text-ink-2' : 'text-muted')}>
                        {tag.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* Zero-match calm notice with 1-tap clear */}
      {zeroMatch ? (
        <div
          role="status"
          className="mt-1 flex flex-col gap-3 rounded-card border border-line bg-tint/60 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-sm font-medium text-ink">No products match these filters.</p>
          <Button variant="outline" size="sm" onClick={clearLastFilter} className="hit-44 shrink-0">
            {history.length > 0 ? 'Clear last filter' : 'Reset filters'}
          </Button>
        </div>
      ) : null}
    </FloatingDialog>
  );
}
