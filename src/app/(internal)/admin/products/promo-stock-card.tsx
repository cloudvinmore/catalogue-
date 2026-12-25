'use client';

import { useState } from 'react';
import { Loader2, Minus, Plus } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { Input } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import { setProductPromoState } from './actions';

export type PromoVariantRow = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  promo_stock: number | null;
};

/**
 * Promotions & live stock card for `/admin/products/[id]` (Owner & manage_products managers only).
 * Lets managers move any product into/out of Promotions and edit per-colour live stock counts directly.
 */
export function PromoStockCard({
  productId,
  productName,
  initialIsPromo,
  initialDisplayFloor,
  variants,
}: {
  productId: string;
  productName: string;
  initialIsPromo: boolean;
  initialDisplayFloor: boolean;
  variants: PromoVariantRow[];
}) {
  const [isPromo, setIsPromo] = useState(initialIsPromo);
  const [displayFloor, setDisplayFloor] = useState(initialDisplayFloor);
  const [stocks, setStocks] = useState<Record<string, number>>(() =>
    Object.fromEntries(variants.map((v) => [v.id, Math.max(0, v.promo_stock ?? 0)])),
  );
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = variants.reduce((sum, v) => sum + (stocks[v.id] ?? 0), 0);

  async function save(nextIsPromo = isPromo, nextDisplayFloor = displayFloor, nextStocks = stocks) {
    setSaving(true);
    setError(null);
    const res = await runSafeAction(() =>
      setProductPromoState({
        productId,
        isPromo: nextIsPromo,
        displayFloor: nextDisplayFloor,
        ...(nextIsPromo ? { variantStocks: nextStocks } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    );
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setIsPromo(res.data.isPromo);
    setDisplayFloor(res.data.displayFloor);
    setStocks((prev) => ({ ...prev, ...res.data.variantStocks }));
    setNote('');
    showFlash(
      res.data.isPromo
        ? `${productName} in Promotions (${res.data.totalStock} pcs)`
        : `${productName} returned to regular catalogue`,
    );
  }

  return (
    <div className="flex flex-col gap-3.5 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-ink">Promotions catalogue</p>
          <p className="mt-0.5 text-sm text-pretty text-muted">
            {isPromo
              ? `Live stock tracked here (${total === 0 ? 'Sold out' : `${total} pcs remaining`}). Hidden from regular brand tabs.`
              : 'Move this model into Promotions to track live clearance piece counts.'}
          </p>
        </div>
        <Switch
          checked={isPromo}
          disabled={saving}
          aria-label={`Include ${productName} in Promotions catalogue`}
          onCheckedChange={(on) => {
            setIsPromo(on);
            if (!on) void save(false, displayFloor, stocks);
          }}
        />
      </div>

      {isPromo ? (
        <div className="flex flex-col gap-3 rounded-card border border-line bg-paper/60 p-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">Physical display floor piece</p>
              <p className="text-xs text-muted">Optional flag for G3 display models vs. app-only clearance stock.</p>
            </div>
            <Switch
              checked={displayFloor}
              disabled={saving}
              aria-label="Physical display floor piece"
              onCheckedChange={setDisplayFloor}
            />
          </div>

          <ul className="divide-y divide-line overflow-hidden rounded-field border border-line bg-surface">
            {variants.map((v) => {
              const qty = stocks[v.id] ?? 0;
              return (
                <li key={v.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ColourSwatch hex={v.color_hex} name={v.color_name} size="chip" unavailable={qty <= 0} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{v.color_name}</p>
                      <p className="truncate font-mono text-xs text-muted tabular-nums">{v.variant_sku}</p>
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label={`${v.color_name} promotional stock`}
                    className="inline-flex shrink-0 items-center rounded-full border border-field bg-surface"
                  >
                    <button
                      type="button"
                      aria-label={`Decrease ${v.color_name} stock`}
                      disabled={saving || qty <= 0}
                      onClick={() => setStocks((prev) => ({ ...prev, [v.id]: Math.max(0, (prev[v.id] ?? 0) - 1) }))}
                      className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                    >
                      <Minus className="size-4" aria-hidden />
                    </button>
                    <input
                      aria-label={`${v.color_name} stock count`}
                      inputMode="numeric"
                      autoComplete="off"
                      value={qty}
                      disabled={saving}
                      onChange={(e) => {
                        const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
                        setStocks((prev) => ({ ...prev, [v.id]: Number.isFinite(n) ? Math.min(99999, Math.max(0, n)) : 0 }));
                      }}
                      className={cn(
                        'h-11 w-14 bg-transparent text-center text-sm font-semibold tabular-nums',
                        qty <= 0 && 'text-danger',
                      )}
                    />
                    <button
                      type="button"
                      aria-label={`Increase ${v.color_name} stock`}
                      disabled={saving || qty >= 99999}
                      onClick={() => setStocks((prev) => ({ ...prev, [v.id]: Math.min(99999, (prev[v.id] ?? 0) + 1) }))}
                      className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                    >
                      <Plus className="size-4" aria-hidden />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              disabled={saving}
              placeholder="Adjustment note (optional)"
              aria-label="Stock adjustment note"
              className="flex-1"
            />
            <Button type="button" onClick={() => void save()} disabled={saving} className="shrink-0">
              {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Save promo stock
            </Button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
