'use client';

import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Check, ImageOff, Loader2, Minus, Plus, SearchX } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { SearchField } from '@/components/search-field';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { runSafeAction } from '@/lib/net-action';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { BRANDS, type Brand } from '@/lib/types';
import { cn } from '@/lib/utils';
import { bulkMoveToPromotionsAction, type PromoSaveResult } from './actions';

export type PromoAdminVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  promo_stock: number;
  inDraftQty: number;
};

export type PromoAdminItem = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  categories: string[];
  hero: string | null;
  displayFloor: boolean;
  variants: PromoAdminVariant[];
  searchKey: string;
};

type SelectedDraft = {
  displayFloor: boolean;
  stocks: Record<string, number>;
};

const MAX_SELECT = 50;

/**
 * 1-tap `+ Add from catalogue` dialog for `/admin/promotions`.
 * Lists published active regular products (`is_promo = false`) with instant search + brand filter.
 * Manager selects one or many products, enters exact fixed stock per colour right inside the sheet,
 * and taps "Move to Promotions" to atomically flip `is_promo = true` + log initial piece counts.
 */
export function AddPromoDialog({
  open,
  onClose,
  candidates,
  onMoved,
}: {
  open: boolean;
  onClose: () => void;
  candidates: PromoAdminItem[];
  onMoved: (moved: PromoSaveResult[]) => void;
}) {
  const [q, setQ] = useState('');
  const [brand, setBrand] = useState<'ALL' | Brand>('ALL');
  const [selected, setSelected] = useState<Record<string, SelectedDraft>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deferredQ = useDeferredValue(q);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setBrand('ALL');
    setSelected({});
    setError(null);
  }, [open]);

  const filtered = useMemo(() => {
    const words = searchWords(deferredQ);
    return candidates.filter((p) => (brand === 'ALL' || p.brand === brand) && matchesWords(p.searchKey, words));
  }, [candidates, brand, deferredQ]);

  const selectedIds = Object.keys(selected);
  const selectedPieces = selectedIds.reduce((sum, id) => {
    const entry = selected[id];
    return sum + Object.values(entry.stocks).reduce((s, n) => s + n, 0);
  }, 0);

  function toggleProduct(item: PromoAdminItem) {
    setError(null);
    setSelected((prev) => {
      if (item.id in prev) {
        const next = { ...prev };
        delete next[item.id];
        return next;
      }
      if (Object.keys(prev).length >= MAX_SELECT) return prev;
      return {
        ...prev,
        [item.id]: {
          displayFloor: true,
          stocks: Object.fromEntries(item.variants.map((v) => [v.id, Math.max(0, v.promo_stock || 0)])),
        },
      };
    });
  }

  function setVariantQty(productId: string, variantId: string, qty: number) {
    const safe = Math.min(99999, Math.max(0, Math.floor(qty)));
    setSelected((prev) => {
      const cur = prev[productId];
      if (!cur) return prev;
      return { ...prev, [productId]: { ...cur, stocks: { ...cur.stocks, [variantId]: safe } } };
    });
  }

  function setFloor(productId: string, on: boolean) {
    setSelected((prev) => {
      const cur = prev[productId];
      if (!cur) return prev;
      return { ...prev, [productId]: { ...cur, displayFloor: on } };
    });
  }

  async function submit() {
    if (selectedIds.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    const items = selectedIds.map((productId) => ({
      productId,
      displayFloor: selected[productId].displayFloor,
      variantStocks: selected[productId].stocks,
    }));
    const res = await runSafeAction(() => bulkMoveToPromotionsAction({ items }));
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    const { moved, failed } = res.data;
    if (moved.length > 0) onMoved(moved);
    if (failed.length > 0) {
      setError(`${failed.length} product${failed.length === 1 ? '' : 's'} could not be moved: ${failed[0].reason}`);
      const failedSet = new Set(failed.map((f) => f.productId));
      setSelected((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => failedSet.has(id))));
      return;
    }
    showFlash(
      moved.length === 1
        ? 'Moved 1 model to Promotions'
        : `Moved ${moved.length} models to Promotions (${selectedPieces} pcs)`,
    );
    onClose();
  }

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Add from catalogue"
      note="Select models and enter exact per-colour stock. Moved models leave the regular brand tabs automatically."
      size="lg"
      mobileFullScreen
      busy={saving}
      focusSelector={null}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-medium text-ink-2 tabular-nums">
            {selectedIds.length === 0
              ? 'No models selected'
              : `${selectedIds.length} ${selectedIds.length === 1 ? 'model' : 'models'} · ${selectedPieces} ${selectedPieces === 1 ? 'piece' : 'pieces'}`}
          </p>
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} disabled={saving || selectedIds.length === 0}>
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Move to Promotions
            </Button>
          </DialogActions>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <SearchField
          name="add-promo-search"
          label="Search regular catalogue products"
          placeholder="Search name, code or colour"
          value={q}
          onChange={setQ}
        />

        <div role="group" aria-label="Filter by brand" className="flex flex-wrap gap-1.5">
          {(['ALL', ...BRANDS] as const).map((b) => {
            const on = brand === b;
            return (
              <button
                key={b}
                type="button"
                aria-pressed={on}
                onClick={() => setBrand(b)}
                className={cn(
                  'press-sm hit-44 inline-flex h-9 items-center rounded-full border px-3.5 text-xs font-semibold transition-colors',
                  on ? 'border-primary/45 bg-primary/[0.1] text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                )}
              >
                {b === 'ALL' ? 'All brands' : formatBrandLabel(b)}
              </button>
            );
          })}
        </div>

        {error ? (
          <p role="alert" className="rounded-field border border-danger/30 bg-danger/[0.05] px-3.5 py-2.5 text-sm font-medium text-danger">
            {error}
          </p>
        ) : null}

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-card border border-line bg-tint/40 px-4 py-10 text-center">
            <SearchX className="size-6 text-muted" aria-hidden />
            <p className="text-sm font-semibold text-ink">No regular catalogue models match</p>
            <p className="text-xs text-muted">Only published, active products outside Promotions are listed here.</p>
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {filtered.slice(0, 80).map((item) => {
              const draft = selected[item.id];
              const isPicked = Boolean(draft);
              return (
                <li key={item.id} className={cn('transition-colors', isPicked && 'bg-gold-soft/25')}>
                  <button
                    type="button"
                    disabled={saving}
                    aria-pressed={isPicked}
                    onClick={() => toggleProduct(item)}
                    className="flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-tint/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'flex size-6 shrink-0 items-center justify-center rounded-full border transition-colors',
                        isPicked ? 'border-primary bg-primary text-on-primary' : 'border-field bg-surface',
                      )}
                    >
                      {isPicked ? <Check className="size-3.5" /> : null}
                    </span>
                    <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint ring-1 ring-ink/8">
                      {item.hero ? (
                        <img src={item.hero} alt="" loading="lazy" className="size-full object-cover" />
                      ) : (
                        <ImageOff className="size-4 text-muted" aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{item.name}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted tabular-nums">
                        {formatBrandLabel(item.brand)} · {item.sku_code} · {item.variants.length}{' '}
                        {item.variants.length === 1 ? 'colour' : 'colours'}
                      </span>
                    </span>
                  </button>

                  {isPicked && draft ? (
                    <div className="border-t border-line/70 bg-paper/65 px-3 py-3 sm:px-4">
                      <div className="mb-2.5 flex items-center justify-between gap-3">
                        <span className="text-xs font-medium text-ink-2">On G3 display floor</span>
                        <Switch
                          checked={draft.displayFloor}
                          disabled={saving}
                          aria-label={`${item.name} on G3 display floor`}
                          onCheckedChange={(on) => setFloor(item.id, on)}
                        />
                      </div>
                      <ul className="divide-y divide-line overflow-hidden rounded-field border border-line bg-surface">
                        {item.variants.map((v) => {
                          const qty = draft.stocks[v.id] ?? 0;
                          return (
                            <li key={v.id} className="flex items-center justify-between gap-2 px-3 py-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <ColourSwatch hex={v.color_hex} name={v.color_name} size="dot" />
                                <span className="truncate text-sm font-medium text-ink">{v.color_name}</span>
                              </div>
                              <div
                                role="group"
                                aria-label={`${item.name} ${v.color_name} stock`}
                                className="inline-flex shrink-0 items-center rounded-full border border-field bg-surface"
                              >
                                <button
                                  type="button"
                                  aria-label={`Decrease ${v.color_name} quantity`}
                                  disabled={saving || qty <= 0}
                                  onClick={() => setVariantQty(item.id, v.id, qty - 1)}
                                  className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                                >
                                  <Minus className="size-4" aria-hidden />
                                </button>
                                <input
                                  aria-label={`${v.color_name} quantity`}
                                  inputMode="numeric"
                                  autoComplete="off"
                                  value={qty}
                                  disabled={saving}
                                  onChange={(e) => {
                                    const n = Number(e.target.value.replace(/\D/g, ''));
                                    setVariantQty(item.id, v.id, Number.isFinite(n) ? n : 0);
                                  }}
                                  className="h-11 w-12 bg-transparent text-center text-sm font-semibold tabular-nums"
                                />
                                <button
                                  type="button"
                                  aria-label={`Increase ${v.color_name} quantity`}
                                  disabled={saving || qty >= 99999}
                                  onClick={() => setVariantQty(item.id, v.id, qty + 1)}
                                  className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                                >
                                  <Plus className="size-4" aria-hidden />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {filtered.length > 80 ? (
          <p className="text-center text-xs text-muted tabular-nums">Showing first 80 of {filtered.length}. Type a name or code to narrow.</p>
        ) : null}
      </div>
    </FloatingDialog>
  );
}
