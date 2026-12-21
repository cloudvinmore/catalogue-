'use client';

import { useState, useTransition } from 'react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, isOutOfStock } from '@/lib/specs';
import { cn } from '@/lib/utils';
import { setProductStockState } from './actions';

export type StockVariantItem = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  thumbUrl: string | null;
};

type AvailabilityChoice = (typeof AVAILABILITY_OPTIONS)[number];
const IN_STOCK_CHOICES = AVAILABILITY_OPTIONS.filter((o) => !isOutOfStock(o)) as Exclude<AvailabilityChoice, typeof OUT_OF_STOCK>[];

function normalizeSet(ids: readonly string[]) {
  return new Set(ids.map((id) => id.trim().toLowerCase()));
}

/**
 * Reusable per-colour stock manager overlay (`FloatingDialog size="md"`).
 * Used on both `/admin/products` (tapping the stock pill on multi-colour rows) and `/admin/products/[id]` (`AvailabilityCard`).
 */
export function StockVariantDialog({
  open,
  onClose,
  productId,
  productName,
  availability,
  outOfStockVariantIds,
  variants,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  productId: string;
  productName: string;
  availability: string | null;
  outOfStockVariantIds: readonly string[];
  variants: StockVariantItem[];
  onSaved: (next: { availability: AvailabilityChoice; outOfStockVariantIds: string[] }) => void;
}) {
  const [wasOpen, setWasOpen] = useState(open);
  const [oosIds, setOosIds] = useState<Set<string>>(() =>
    isOutOfStock(availability) ? normalizeSet(variants.map((v) => v.id)) : normalizeSet(outOfStockVariantIds),
  );
  const initialInStock: Exclude<AvailabilityChoice, typeof OUT_OF_STOCK> =
    IN_STOCK_CHOICES.find((o) => o.toLowerCase() === (availability ?? '').trim().toLowerCase()) ?? 'Ready stock';
  const [inStockChoice, setInStockChoice] = useState<Exclude<AvailabilityChoice, typeof OUT_OF_STOCK>>(initialInStock);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  // Reset local draft each time the dialog opens with fresh props.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setOosIds(isOutOfStock(availability) ? normalizeSet(variants.map((v) => v.id)) : normalizeSet(outOfStockVariantIds));
      setInStockChoice(initialInStock);
      setError(null);
    }
  }

  const wasAllOut =
    isOutOfStock(availability) || (variants.length > 0 && variants.every((v) => normalizeSet(outOfStockVariantIds).has(v.id.toLowerCase())));
  const outCount = variants.filter((v) => oosIds.has(v.id.toLowerCase())).length;
  const allOut = variants.length > 0 && outCount === variants.length;
  const restoringFromFullOos = wasAllOut && !allOut;

  function toggleVariant(id: string, inStock: boolean) {
    const key = id.toLowerCase();
    setOosIds((prev) => {
      const next = new Set(prev);
      if (inStock) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll() {
    if (allOut) {
      setOosIds(new Set());
    } else {
      setOosIds(normalizeSet(variants.map((v) => v.id)));
    }
  }

  function save() {
    if (saving) return;
    setError(null);
    const nextOosList = variants.filter((v) => oosIds.has(v.id.toLowerCase())).map((v) => v.id);
    const nextAvailability: AvailabilityChoice = allOut ? OUT_OF_STOCK : inStockChoice;
    startSave(async () => {
      const res = await setProductStockState({
        id: productId,
        availability: nextAvailability,
        outOfStockVariantIds: nextOosList,
      }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved(res.data);
      onClose();
    });
  }

  const statusLine =
    outCount === 0
      ? `All ${variants.length} colours in stock`
      : allOut
        ? `All ${variants.length} colours out of stock`
        : `${outCount} of ${variants.length} colours out of stock`;

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title="Colour stock"
      note={productName}
      size="md"
      busy={saving}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save stock'}
            </Button>
          </DialogActions>
        </div>
      }
    >
      <div className="flex items-center justify-between gap-3 rounded-card border border-line bg-tint/65 px-3.5 py-2.5">
        <p role="status" className="min-w-0 text-sm font-medium text-ink-2 tabular-nums">
          {statusLine}
        </p>
        <Button variant="outline" size="sm" onClick={toggleAll} disabled={saving} className="hit-44 shrink-0 whitespace-nowrap">
          {allOut ? 'Mark all in stock' : 'All colours out of stock'}
        </Button>
      </div>

      {restoringFromFullOos ? (
        <fieldset className="flex flex-col gap-2" disabled={saving}>
          <legend className="text-[13px] font-semibold text-ink-2">Availability status</legend>
          <div role="radiogroup" aria-label="Availability status" className="grid grid-cols-3 gap-1.5 rounded-field border border-line bg-tint/60 p-1">
            {IN_STOCK_CHOICES.map((choice) => {
              const selected = inStockChoice === choice;
              return (
                <button
                  key={choice}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setInStockChoice(choice)}
                  className={cn(
                    'press-sm min-h-11 rounded-[calc(var(--radius-field)-3px)] px-2 text-xs font-semibold transition-colors',
                    selected ? 'bg-primary text-on-primary shadow-sm' : 'text-ink-2 hover:bg-surface/80',
                  )}
                >
                  {choice}
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
        {variants.map((v) => {
          const isOut = oosIds.has(v.id.toLowerCase());
          return (
            <li
              key={v.id}
              className={cn('flex min-h-14 items-center gap-3 px-3.5 py-2.5 transition-colors', isOut && 'bg-tint/45')}
            >
              {v.thumbUrl ? (
                <span className="relative size-10 shrink-0 overflow-hidden rounded-field bg-tint ring-1 ring-ink/10">
                  <img
                    src={v.thumbUrl}
                    alt=""
                    loading="lazy"
                    className={cn('size-full object-cover object-[50%_82%]', isOut && 'opacity-75 saturate-[0.3]')}
                  />
                </span>
              ) : (
                <span
                  aria-hidden
                  className={cn('relative size-10 shrink-0 overflow-hidden rounded-full ring-1 ring-ink/20', isOut && 'opacity-55')}
                  style={{ background: v.color_hex ?? 'var(--tint)' }}
                >
                  {isOut ? (
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="h-[2px] w-12 -rotate-45 bg-ink shadow-[0_0_0_1px_var(--paper)]" />
                    </span>
                  ) : null}
                </span>
              )}

              <div className="min-w-0 flex-1">
                <p className={cn('truncate text-sm font-semibold', isOut ? 'text-ink-2 line-through decoration-muted/60' : 'text-ink')}>
                  {v.color_name}
                </p>
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted tabular-nums">
                  <span className="truncate">{v.variant_sku}</span>
                  <span aria-hidden>·</span>
                  <span className={cn('font-medium', isOut ? 'text-gold-ink' : 'text-muted')}>
                    {isOut ? OUT_OF_STOCK : 'In stock'}
                  </span>
                </p>
              </div>

              <Switch
                checked={!isOut}
                disabled={saving}
                aria-label={`${v.color_name} is in stock`}
                onCheckedChange={(inStock) => toggleVariant(v.id, inStock)}
                className="after:-inset-x-1.5 after:-inset-y-2.5"
              />
            </li>
          );
        })}
      </ul>
    </FloatingDialog>
  );
}
