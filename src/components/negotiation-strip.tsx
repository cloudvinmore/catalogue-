'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Minus, Plus, ShoppingBag, UserPlus } from 'lucide-react';
import type { DetailVariant } from '@/lib/catalogue-shared';
import { discountError, formatRupees, lineFigures, type DiscountType } from '@/lib/money';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type NegotiationData =
  | { state: 'needs_customer' }
  | { state: 'dealer_hidden'; customerName: string }
  | {
      state: 'ready';
      tier: 'DP' | 'MRP';
      customerName: string;
      productId: string;
      draftId: string | null;
      itemCount: number;
      /** Lines already in the open draft for this product, by colour (quantity and discount only, never a price). */
      lines: Record<string, { qty: number; discountType: DiscountType | null; discountValue: number }>;
    };

/**
 * Sales/owner only. Quantity, a manual per-unit discount (% or flat rupees) and "Add to draft".
 * The preview uses the same paise maths as the server; the server recomputes every figure and never accepts a price from here.
 */
export function NegotiationStrip({ data, variant, gstRate }: { data: NegotiationData; variant: DetailVariant | undefined; gstRate: number }) {
  if (data.state === 'needs_customer') {
    return (
      <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5" aria-label="Add to draft">
        <div className="flex items-start gap-3">
          <ShoppingBag className="mt-0.5 size-5 shrink-0 text-primary" strokeWidth={1.6} aria-hidden />
          <p className="font-semibold">Start a customer visit to quote this</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/customers/new" className={buttonVariants({ variant: 'default' })}>
            <UserPlus /> New customer visit
          </Link>
          <Link href="/customers" className={buttonVariants({ variant: 'outline' })}>
            Returning customer
          </Link>
        </div>
      </section>
    );
  }
  if (data.state === 'dealer_hidden') {
    return (
      <p className="rounded-2xl border border-line bg-surface p-5 text-sm leading-relaxed text-muted">
        Dealer prices are hidden while you present to {data.customerName}. Switch the top bar to <span className="font-semibold text-ink">B2B</span> to add this to their draft.
      </p>
    );
  }
  if (!variant?.price) return null;
  const base = data.tier === 'DP' ? variant.price.dp : variant.price.mrp;
  if (base == null) return null;
  return <Ready key={variant.id} data={data} variant={variant} base={base} gstRate={gstRate} />;
}

function Ready({ data, variant, base, gstRate }: { data: Extract<NegotiationData, { state: 'ready' }>; variant: DetailVariant; base: number; gstRate: number }) {
  const router = useRouter();
  const existing = data.lines[variant.id];
  const [qty, setQty] = useState(existing?.qty ?? 1);
  const [type, setType] = useState<DiscountType>(existing?.discountType ?? 'PERCENT');
  const [value, setValue] = useState(existing && existing.discountValue > 0 ? String(existing.discountValue) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ orderId: string; updated: boolean } | null>(null);

  useEffect(() => setDone(null), [qty, type, value]);

  const discount = value === '' ? 0 : Number(value);
  const problem = Number.isFinite(discount) ? discountError(base, type, discount) : 'Enter a number.';
  const fig = lineFigures({ base, qty, discountType: type, discountValue: Number.isFinite(discount) ? discount : 0, gstRate });

  async function add() {
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/orders/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: data.productId, variant_id: variant.id, qty, discount_type: discount > 0 ? type : null, discount_value: discount }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; orderId?: string; updated?: boolean };
      if (!res.ok || !body.ok) return setError(body.error ?? 'Could not add that. Try again.');
      setDone({ orderId: body.orderId!, updated: Boolean(body.updated) });
      router.refresh();
    } catch {
      setError('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const draftHref = done ? `/orders/${done.orderId}` : data.draftId ? `/orders/${data.draftId}` : null;

  return (
    <section className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5" aria-label="Add to draft">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-muted">
          Quote for <span className="font-semibold text-ink">{data.customerName}</span>
        </p>
        {draftHref ? (
          <Link href={draftHref} className="shrink-0 text-[13px] font-semibold text-primary underline-offset-4 hover:underline">
            Draft{data.itemCount ? `, ${data.itemCount} ${data.itemCount === 1 ? 'item' : 'items'}` : ''}
          </Link>
        ) : null}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
        <div>
          <p id="qty-label" className="mb-2 text-[13px] font-semibold text-ink-2">
            Quantity
          </p>
          <div role="group" aria-labelledby="qty-label" className="inline-flex items-center rounded-full border border-line-strong focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
            <button type="button" aria-label="One fewer" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))} className="flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35">
              <Minus className="size-4" />
            </button>
            <input
              aria-label="Quantity"
              name="qty"
              autoComplete="off"
              spellCheck={false}
              inputMode="numeric"
              value={qty}
              onChange={(e) => {
                const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
                setQty(Number.isFinite(n) && n > 0 ? Math.min(9999, n) : 1);
              }}
              className="w-14 bg-transparent text-center text-base font-semibold tabular-nums"
            />
            <button type="button" aria-label="One more" onClick={() => setQty((q) => Math.min(9999, q + 1))} className="flex size-11 items-center justify-center rounded-full hover:bg-ink/5">
              <Plus className="size-4" />
            </button>
          </div>
        </div>

        <div>
          <p id="disc-label" className="mb-2 text-[13px] font-semibold text-ink-2">
            Discount per unit
          </p>
          <div className="flex items-center gap-2">
            <div role="group" aria-labelledby="disc-label" className="inline-flex shrink-0 rounded-full border border-line-strong p-0.5">
              {(['PERCENT', 'FIXED'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={type === t}
                  aria-label={t === 'PERCENT' ? 'Percentage' : 'Flat rupees'}
                  onClick={() => setType(t)}
                  className={cn('h-10 w-11 rounded-full text-sm font-semibold transition-colors', type === t ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink')}
                >
                  {t === 'PERCENT' ? '%' : '₹'}
                </button>
              ))}
            </div>
            <input
              aria-label={type === 'PERCENT' ? 'Discount percent' : 'Discount in rupees'}
              aria-invalid={Boolean(problem)}
              name="discount"
              autoComplete="off"
              spellCheck={false}
              inputMode="decimal"
              placeholder="0"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))}
              className={cn('h-11 w-0 min-w-0 flex-1 rounded-full border bg-surface px-4 text-base tabular-nums focus-visible:border-primary', problem ? 'border-danger' : 'border-line-strong')}
            />
          </div>
          {problem ? <p className="mt-1.5 text-sm text-danger">{problem}</p> : null}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 rounded-xl bg-tint/60 p-4 text-sm" aria-live="polite">
        <div>
          <dt className="micro text-muted">Net unit price</dt>
          <dd className="mt-1 text-lg font-semibold tracking-[-0.01em] tabular-nums">{formatRupees(fig.netUnit)}</dd>
          {fig.discountPerUnit > 0 ? <dd className="text-xs text-muted tabular-nums">{formatRupees(fig.discountPerUnit)} off each</dd> : null}
        </div>
        <div>
          <dt className="micro text-muted">Line total</dt>
          <dd className="mt-1 text-lg font-semibold tracking-[-0.01em] tabular-nums">{formatRupees(fig.lineTotal)}</dd>
          <dd className="text-xs text-muted">GST extra</dd>
        </div>
      </dl>

      {/*
        The quote bar. Phones and tablets: it floats above the tab bar so Add to draft stays one thumb away while the salesperson scrolls
        the photos and specs (ProductPage leaves room for it). Desktop: an ordinary row at the end of the strip.
      */}
      <div className="fixed inset-x-3 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 rounded-[22px] border border-line/80 bg-surface/92 p-2 pl-4 shadow-float backdrop-blur-xl sm:mx-auto sm:max-w-md lg:static lg:mx-0 lg:max-w-none lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
        <p className="min-w-0 flex-1 leading-tight lg:hidden">
          <span className="micro block text-[10px] text-muted">Line total</span>
          <span className="block truncate text-[17px] font-semibold tracking-[-0.01em] tabular-nums">{formatRupees(fig.lineTotal)}</span>
        </p>
        <Button onClick={add} disabled={busy || Boolean(problem)} size="lg" className="shrink-0 lg:w-auto">
          {busy ? <Loader2 className="animate-spin" /> : done ? <Check /> : <ShoppingBag />}
          {existing || done?.updated ? 'Update draft' : 'Add to draft'}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        {done ? (
          <p className="text-sm" role="status">
            {done.updated ? 'Draft updated.' : 'Added to the draft.'}{' '}
            <Link href={`/orders/${done.orderId}`} className="font-semibold underline underline-offset-4">
              Open draft
            </Link>
          </p>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
