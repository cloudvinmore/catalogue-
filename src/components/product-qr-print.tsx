'use client';

import { useState } from 'react';
import { Minus, Plus, Printer, QrCode } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/notice';
import { QUICK_LABEL_FORMATS, clampLabelCount, productLabelSticker, type ProductLabel } from '@/lib/qr/product-labels';
import { STICKER_LAYOUTS, buildStickerPdf, downloadBlob, type StickerLayout } from '@/lib/qr/stickers';
import { useBusyLabel } from '@/lib/use-slow-status';
import { cn } from '@/lib/utils';

/** One printable line: the price-free label plus how many the order asks for. Nothing else crosses into this component. */
export type QrPrintItem = { key: string; label: ProductLabel; orderQty?: number };

type CountMode = 'one' | 'qty';

/**
 * Optional "Print product QR" sheet. Builds the same `<QR base URL>/p/<SKU>` stickers as the QR studio (shared jsPDF engine,
 * generated in the browser: no network, no CDN), never touching the Proforma PDF. Labels carry brand, name, colour and SKU only.
 */
export function ProductQrPrint({
  items,
  trigger = 'Print product QR',
  compact = false,
  fileStem,
}: {
  items: QrPrintItem[];
  trigger?: string;
  /** A small text-sized trigger (compact rows) instead of an outline button. */
  compact?: boolean;
  fileStem: string;
}) {
  const [open, setOpen] = useState(false);
  const single = items.length === 1;
  const hasQty = items.some((i) => (i.orderQty ?? 1) > 1);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.map((i) => i.key)));
  const [mode, setMode] = useState<CountMode>('one');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [layout, setLayout] = useState<StickerLayout>(single ? 'T50x50' : 'A4_24');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = useBusyLabel(busy, 'Building QR sheet…', 'Download QR sheet');

  const countFor = (i: QrPrintItem) => counts[i.key] ?? (mode === 'qty' ? clampLabelCount(i.orderQty ?? 1) : 1);
  const setCount = (key: string, n: number) => setCounts((c) => ({ ...c, [key]: clampLabelCount(n) }));
  const chosen = items.filter((i) => picked.has(i.key));
  const total = chosen.reduce((s, i) => s + countFor(i), 0);
  const L = STICKER_LAYOUTS[layout];
  const pages = L.kind === 'sheet' ? Math.ceil(total / (L.cols * L.rows)) : total;

  function switchMode(next: CountMode) {
    setMode(next);
    setCounts({}); // the steppers follow the new default until someone changes one again
  }

  async function generate() {
    setError(null);
    if (!chosen.length) return setError('Select at least one item to print.');
    setBusy(true);
    try {
      const stickers = chosen.flatMap((i) => Array.from({ length: countFor(i) }, () => productLabelSticker(i.label)));
      const blob = await buildStickerPdf(stickers, layout);
      downloadBlob(blob, `indfurn-qr-${fileStem.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${layout.toLowerCase()}.pdf`);
      setOpen(false);
    } catch {
      setError('Unable to create the QR sheet on this device. Please try again, or use the QR studio on a computer.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="hit-44 press inline-flex items-center gap-1.5 rounded-full text-xs font-semibold text-primary underline-offset-4 hover:underline"
        >
          <QrCode className="size-3.5" aria-hidden /> {trigger}
        </button>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <QrCode aria-hidden /> {trigger}
        </Button>
      )}

      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title={single ? 'Print product QR' : 'Print product QR stickers'}
        note="Optional. Stickers open the product in the app and show no prices."
        size="md"
        busy={busy}
        focusSelector={null}
        footer={
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={() => void generate()} disabled={busy || !chosen.length}>
              <Printer aria-hidden /> {label}
            </Button>
            <p className="text-center text-xs text-muted tabular-nums">
              {total} {total === 1 ? 'label' : 'labels'} · {pages} {pages === 1 ? 'page' : 'pages'}. Print at 100% scale.
            </p>
          </div>
        }
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold text-ink">Label format</legend>
          <div className="grid grid-cols-3 gap-2">
            {QUICK_LABEL_FORMATS.map((f) => (
              <label
                key={f.value}
                className={cn(
                  'flex min-h-14 cursor-pointer flex-col items-center justify-center rounded-panel border px-2 py-1.5 text-center text-[13px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary',
                  layout === f.value ? 'border-primary bg-primary/[0.08] font-semibold text-ink' : 'border-line bg-surface text-ink-2 hover:bg-tint',
                )}
              >
                <input type="radio" name="qr-format" value={f.value} checked={layout === f.value} onChange={() => setLayout(f.value)} className="sr-only" />
                <span>{f.label}</span>
                <span className="text-[11px] font-normal text-muted">{f.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {!single && hasQty ? (
          <div role="radiogroup" aria-label="How many labels" className="grid grid-cols-2 gap-1 rounded-full border border-line bg-tint/50 p-1">
            {(
              [
                ['one', '1 per item'],
                ['qty', 'Match order qty'],
              ] as const
            ).map(([v, text]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={mode === v}
                onClick={() => switchMode(v)}
                className={cn('min-h-11 rounded-full px-3 text-[13px] font-semibold transition-colors', mode === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
              >
                {text}
              </button>
            ))}
          </div>
        ) : null}

        <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-panel border border-line">
          {items.map((i) => {
            const on = picked.has(i.key);
            const n = countFor(i);
            return (
              <li key={i.key} className={cn('flex items-center gap-3 px-3 py-2', !on && 'opacity-60')}>
                {single ? null : (
                  <input
                    type="checkbox"
                    checked={on}
                    aria-label={`Print ${i.label.name}`}
                    onChange={(e) =>
                      setPicked((p) => {
                        const next = new Set(p);
                        if (e.target.checked) next.add(i.key);
                        else next.delete(i.key);
                        return next;
                      })
                    }
                    className="size-5 shrink-0 accent-[var(--primary)]"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">{i.label.name}</p>
                  <p className="truncate text-xs text-muted tabular-nums">
                    {i.label.sku}
                    {i.label.color ? ` · ${i.label.color}` : ''}
                    {!single && i.orderQty ? ` · ordered ${i.orderQty}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center rounded-full border border-line" aria-label={`Labels for ${i.label.name}`} role="group">
                  <button type="button" aria-label="One fewer label" disabled={!on || n <= 1} onClick={() => setCount(i.key, n - 1)} className="flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-tint disabled:opacity-40">
                    <Minus className="size-4" aria-hidden />
                  </button>
                  <span className="w-7 text-center text-sm font-semibold tabular-nums" aria-live="polite">
                    {n}
                  </span>
                  <button type="button" aria-label="One more label" disabled={!on || n >= 100} onClick={() => setCount(i.key, n + 1)} className="flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-tint disabled:opacity-40">
                    <Plus className="size-4" aria-hidden />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        {error ? <ErrorNotice title="QR sheet not ready">{error}</ErrorNotice> : null}
      </FloatingDialog>
    </>
  );
}
