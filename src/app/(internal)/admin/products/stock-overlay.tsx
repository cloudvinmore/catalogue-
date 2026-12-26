'use client';

// The stock sheet of /admin/products: a multi-colour or Promotions product's row switch opens it (full managers only).

import { useEffect, useState } from 'react';
import { swatchBackground } from '@/lib/color-presets';
import { ImageOff, Loader2, Minus, Plus } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, type StockSummary } from '@/lib/specs';
import { cn } from '@/lib/utils';
import type { ProductListRow } from './product-list-rows';

type InStockOption = Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>;

export type PromoOverlaySaveInput = {
  isPromo: boolean;
  displayFloor: boolean;
  variantStocks: Record<string, number>;
  note?: string;
};

/**
 * Product stock sheet for multi-colour products and Promotions stock editing. Every number is read from the live `row`
 * (the list's optimistic copy). Full managers only: the caller never mounts it otherwise.
 */
export function StockOverlay({
  open,
  row,
  initialPromo,
  summary,
  inStockOptions,
  currentInStock,
  saving,
  error,
  onClose,
  onWhole,
  onVariant,
  onStatus,
  onPromoSave,
}: {
  open: boolean;
  /** Kept after closing so the card leaves whole during its exit animation. */
  row: ProductListRow | null;
  /** When true, pre-switches the Promotions toggle ON when opening (used by "Move to Promotions"). */
  initialPromo?: boolean;
  summary: StockSummary;
  inStockOptions: readonly InStockOption[];
  currentInStock: InStockOption;
  saving: boolean;
  error: string | undefined;
  onClose: () => void;
  onWhole: (inStock: boolean) => void;
  onVariant: (variantId: string, inStock: boolean) => void;
  onStatus: (next: InStockOption) => void;
  onPromoSave?: (input: PromoOverlaySaveInput) => Promise<string | null>;
}) {
  const variants = row?.variants ?? [];
  const [draftPromo, setDraftPromo] = useState(false);
  const [draftFloor, setDraftFloor] = useState(true);
  const [draftStocks, setDraftStocks] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [promoSaving, setPromoSaving] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !row) return;
    setDraftPromo(initialPromo ? true : row.is_promo);
    setDraftFloor(row.promo_display_floor);
    setDraftStocks(Object.fromEntries((row.variants ?? []).map((v) => [v.id, Math.max(0, v.promo_stock ?? 0)])));
    setNote('');
    setPromoError(null);
  }, [open, row, initialPromo]);

  const fullOut = summary === 'out_of_stock';
  const oos = new Set((row?.outOfStockVariantIds ?? []).map((id) => id.toLowerCase()));
  const outCount = fullOut ? variants.length : variants.filter((v) => oos.has(v.id.toLowerCase())).length;
  const total = variants.length;
  const draftPromoTotal = variants.reduce((sum, v) => sum + (draftStocks[v.id] ?? 0), 0);
  const summaryText = draftPromo
    ? draftPromoTotal === 0
      ? 'Promotions · Sold out'
      : `Promotions · ${draftPromoTotal} ${draftPromoTotal === 1 ? 'piece' : 'pieces'} remaining`
    : fullOut
      ? 'All out of stock'
      : outCount === 0
        ? `All ${total} colours in stock`
        : `${total - outCount} of ${total} colours in stock`;

  const busy = saving || promoSaving;
  const promoDirty = Boolean(
    row &&
      (draftPromo !== row.is_promo ||
        (draftPromo &&
          (draftFloor !== row.promo_display_floor ||
            variants.some((v) => (draftStocks[v.id] ?? 0) !== Math.max(0, v.promo_stock ?? 0))))),
  );

  async function savePromo() {
    if (!onPromoSave || !row || busy) return;
    setPromoSaving(true);
    setPromoError(null);
    const problem = await onPromoSave({
      isPromo: draftPromo,
      displayFloor: draftFloor,
      variantStocks: draftStocks,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setPromoSaving(false);
    if (problem) setPromoError(problem);
    else setNote('');
  }

  return (
    <FloatingDialog
      open={open && row !== null}
      onClose={onClose}
      title={row?.name ?? 'Stock'}
      size="md"
      mobileFullScreen
      busy={busy}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button variant={promoDirty ? 'ghost' : 'default'} onClick={onClose} disabled={busy}>
            Close
          </Button>
          {onPromoSave && (draftPromo || row?.is_promo) && promoDirty ? (
            <Button onClick={() => void savePromo()} disabled={busy}>
              {promoSaving ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {draftPromo ? 'Save promo stock' : 'Remove from Promotions'}
            </Button>
          ) : null}
        </DialogActions>
      }
    >
      {row ? (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint ring-1 ring-ink/10">
              {row.hero ? (
                <img src={row.hero} alt="" className="size-full object-cover object-[50%_82%]" />
              ) : (
                <ImageOff aria-label="No photo" className="size-5 text-muted" />
              )}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs text-muted">
                {formatBrandLabel(row.brand)}
                {row.categories.length ? `, ${row.categories.slice(0, 2).join(', ')}` : ''}
              </p>
              <p className="truncate font-mono text-xs text-muted tabular-nums">{row.sku_code}</p>
              <p
                role="status"
                className={cn(
                  'mt-0.5 text-sm font-semibold tabular-nums',
                  draftPromo ? (draftPromoTotal === 0 ? 'text-danger' : 'text-gold-ink') : fullOut ? 'text-danger' : outCount ? 'text-gold-ink' : 'text-ok',
                )}
              >
                {summaryText}
              </p>
            </div>
          </div>

          {onPromoSave ? (
            <div className="flex flex-col gap-2.5 rounded-card border border-line bg-paper/70 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">In Promotions catalogue</p>
                  <p className="text-xs text-muted">
                    {draftPromo ? 'Live stock counts below; excluded from regular brand tabs.' : 'Move to Promotions to track live clearance piece counts.'}
                  </p>
                </div>
                <Switch
                  checked={draftPromo}
                  disabled={busy}
                  aria-label={`Include ${row.name} in Promotions catalogue`}
                  onCheckedChange={setDraftPromo}
                />
              </div>
              {draftPromo ? (
                <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
                  <p className="text-xs font-medium text-ink-2">Physical display floor piece</p>
                  <Switch
                    checked={draftFloor}
                    disabled={busy}
                    aria-label="Physical display floor piece"
                    onCheckedChange={setDraftFloor}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {!draftPromo ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => onWhole(fullOut || outCount > 0)}
                className="min-h-11"
              >
                {fullOut || outCount > 0 ? 'Mark all in stock' : 'Mark all out of stock'}
              </Button>
              {!fullOut ? (
                <Select
                  aria-label={`Availability status for ${row.name}`}
                  value={currentInStock}
                  disabled={busy}
                  onChange={(e) => onStatus(e.target.value as InStockOption)}
                  className="h-11 w-auto min-w-[11rem] rounded-full px-4 text-sm font-semibold"
                >
                  {inStockOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
          ) : null}

          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line">
            {variants.map((v) => {
              const promoQty = draftStocks[v.id] ?? 0;
              const vOut = draftPromo ? promoQty <= 0 : fullOut || oos.has(v.id.toLowerCase());
              return (
                <li key={v.id} className={cn('flex min-h-16 items-center gap-3 py-2 pr-3 pl-2.5', vOut && 'bg-tint/60')}>
                  <span className="relative size-11 shrink-0">
                    {v.thumbUrl ? (
                      <img src={v.thumbUrl} alt="" loading="lazy" className="size-full rounded-field bg-tint object-cover object-[50%_82%] ring-1 ring-ink/10" />
                    ) : (
                      <span className="block size-full rounded-field bg-tint ring-1 ring-ink/10" />
                    )}
                    <span
                      aria-hidden
                      className="absolute -right-1 -bottom-1 size-4 rounded-full ring-2 ring-surface"
                      style={{ background: swatchBackground(v.color_hex, v.color_name) }}
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] leading-snug font-semibold break-words text-ink">{v.color_name}</p>
                    <p className="truncate font-mono text-xs text-muted tabular-nums">{v.variant_sku}</p>
                    {v.prices ? (
                      <p className="text-xs whitespace-nowrap text-muted tabular-nums">
                        Dealer {formatINR(v.prices.dp, { whole: true })}, MRP {formatINR(v.prices.mrp, { whole: true })}
                      </p>
                    ) : null}
                  </div>
                  {draftPromo ? (
                    <div
                      role="group"
                      aria-label={`${v.color_name} promotional stock`}
                      className="inline-flex shrink-0 items-center rounded-full border border-field bg-surface"
                    >
                      <button
                        type="button"
                        aria-label={`Decrease ${v.color_name} stock`}
                        disabled={busy || promoQty <= 0}
                        onClick={() => setDraftStocks((prev) => ({ ...prev, [v.id]: Math.max(0, (prev[v.id] ?? 0) - 1) }))}
                        className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                      >
                        <Minus className="size-3.5" aria-hidden />
                      </button>
                      <input
                        aria-label={`${v.color_name} stock count`}
                        inputMode="numeric"
                        autoComplete="off"
                        value={promoQty}
                        disabled={busy}
                        onChange={(e) => {
                          const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
                          setDraftStocks((prev) => ({ ...prev, [v.id]: Number.isFinite(n) ? Math.min(99999, Math.max(0, n)) : 0 }));
                        }}
                        className={cn('h-11 w-11 bg-transparent text-center text-sm font-semibold tabular-nums', promoQty <= 0 && 'text-danger')}
                      />
                      <button
                        type="button"
                        aria-label={`Increase ${v.color_name} stock`}
                        disabled={busy || promoQty >= 99999}
                        onClick={() => setDraftStocks((prev) => ({ ...prev, [v.id]: Math.min(99999, (prev[v.id] ?? 0) + 1) }))}
                        className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                      >
                        <Plus className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 flex-col items-center gap-0.5">
                      <Switch
                        checked={!vOut}
                        disabled={busy}
                        aria-label={`${row.name}, ${v.color_name} is in stock`}
                        onCheckedChange={(inStock) => onVariant(v.id, inStock)}
                      />
                      <span className={cn('text-xs leading-tight font-semibold', vOut ? 'text-danger' : 'text-muted')}>
                        {vOut ? 'Out of stock' : 'In stock'}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {draftPromo && onPromoSave ? (
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              disabled={busy}
              placeholder="Adjustment note (optional, logged in Stock activity)"
              aria-label="Stock adjustment note"
            />
          ) : null}

          {promoError || error ? (
            <p role="alert" className="text-xs text-danger">
              Not changed. {promoError ?? error}
            </p>
          ) : null}
        </div>
      ) : null}
    </FloatingDialog>
  );
}
