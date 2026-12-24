'use client';

// The stock sheet of /admin/products: a multi-colour product's row switch opens it (full managers only). Chosen over the inline
// accordion on 2026-12-21; the A/B switcher is gone.

import { swatchBackground } from '@/lib/color-presets';
import { ImageOff } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { AVAILABILITY_OPTIONS, OUT_OF_STOCK, type StockSummary } from '@/lib/specs';
import { cn } from '@/lib/utils';
import type { ProductListRow } from './product-list-rows';

type InStockOption = Exclude<(typeof AVAILABILITY_OPTIONS)[number], typeof OUT_OF_STOCK>;

/**
 * Product stock sheet for a multi-colour product. Every number is read from the live `row` (the list's optimistic copy), so a
 * switch here updates the list behind it and the other way round. Full managers only: the caller never mounts it otherwise.
 */
export function StockOverlay({
  open,
  row,
  summary,
  inStockOptions,
  currentInStock,
  saving,
  error,
  onClose,
  onWhole,
  onVariant,
  onStatus,
}: {
  open: boolean;
  /** Kept after closing so the card leaves whole during its exit animation. */
  row: ProductListRow | null;
  summary: StockSummary;
  inStockOptions: readonly InStockOption[];
  currentInStock: InStockOption;
  saving: boolean;
  error: string | undefined;
  onClose: () => void;
  onWhole: (inStock: boolean) => void;
  onVariant: (variantId: string, inStock: boolean) => void;
  onStatus: (next: InStockOption) => void;
}) {
  const variants = row?.variants ?? [];
  const fullOut = summary === 'out_of_stock';
  const oos = new Set((row?.outOfStockVariantIds ?? []).map((id) => id.toLowerCase()));
  const outCount = fullOut ? variants.length : variants.filter((v) => oos.has(v.id.toLowerCase())).length;
  const total = variants.length;
  const summaryText = fullOut ? 'All out of stock' : outCount === 0 ? `All ${total} colours in stock` : `${total - outCount} of ${total} colours in stock`;

  return (
    <FloatingDialog
      open={open && row !== null}
      onClose={onClose}
      title={row?.name ?? 'Stock'}
      size="md"
      mobileFullScreen
      busy={saving}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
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
                className={cn('mt-0.5 text-sm font-semibold tabular-nums', fullOut ? 'text-danger' : outCount ? 'text-gold-ink' : 'text-ok')}
              >
                {summaryText}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => onWhole(fullOut || outCount > 0)}
              className="min-h-11"
            >
              {fullOut || outCount > 0 ? 'Mark all in stock' : 'Mark all out of stock'}
            </Button>
            {!fullOut ? (
              <Select
                aria-label={`Availability status for ${row.name}`}
                value={currentInStock}
                disabled={saving}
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

          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line">
            {variants.map((v) => {
              const vOut = fullOut || oos.has(v.id.toLowerCase());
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
                  <div className="flex shrink-0 flex-col items-center gap-0.5">
                    <Switch
                      checked={!vOut}
                      disabled={saving}
                      aria-label={`${row.name}, ${v.color_name} is in stock`}
                      onCheckedChange={(inStock) => onVariant(v.id, inStock)}
                    />
                    <span className={cn('text-xs leading-tight font-semibold', vOut ? 'text-danger' : 'text-muted')}>
                      {vOut ? 'Out of stock' : 'In stock'}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>

          {error ? (
            <p role="alert" className="text-xs text-danger">
              Not changed. {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </FloatingDialog>
  );
}
