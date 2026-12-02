'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Minus, Plus, ShoppingBag, UserPlus } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { SETTLE } from '@/components/motion/presets';
import type { DetailVariant } from '@/lib/catalogue-shared';
import { discountError, formatRupees, lineFigures, type DiscountType } from '@/lib/money';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type NegotiationData =
  | { state: 'needs_customer'; /** The product page to come back to after the visit starts. */ returnTo: string }
  | { state: 'no_visit_rights' }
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
  if (data.state === 'no_visit_rights') {
    return <p className="rounded-2xl bg-tint p-4 text-sm leading-relaxed text-ink-2">Ask a sales colleague to start a visit to quote this.</p>;
  }
  if (data.state === 'needs_customer') {
    const next = encodeURIComponent(data.returnTo);
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-tint p-4 sm:px-5" aria-label="Add to draft">
        <div className="flex items-center gap-2.5">
          <ShoppingBag className="size-4 shrink-0 text-primary" strokeWidth={1.7} aria-hidden />
          <p className="text-sm font-medium text-ink">Start a customer visit to quote this</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/customers/new?next=${next}`} className={buttonVariants({ variant: 'default', size: 'sm' })}>
            <UserPlus /> New customer visit
          </Link>
          <Link href={`/customers?find=1&next=${next}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            Returning customer
          </Link>
        </div>
      </section>
    );
  }
  if (data.state === 'dealer_hidden') {
    return (
      <p className="rounded-2xl bg-tint p-4 text-sm leading-relaxed text-muted">
        Dealer prices are hidden while you present to {data.customerName}. Switch to <span className="font-semibold text-ink">B2B</span> at the top of this page to add this to their draft.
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
  const [showDiscount, setShowDiscount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ orderId: string; updated: boolean } | null>(null);

  useEffect(() => setDone(null), [qty, type, value]);

  const discount = value === '' ? 0 : Number(value);
  const problem = Number.isFinite(discount) ? discountError(base, type, discount) : 'Enter a number.';
  const fig = lineFigures({ base, qty, discountType: type, discountValue: Number.isFinite(discount) ? discount : 0, gstRate });

  async function add() {
    if (problem) {
      setShowDiscount(true);
      return setError(problem);
    }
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
      setShowDiscount(false);
      router.refresh();
    } catch {
      setError('No connection. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const draftHref = done ? `/orders/${done.orderId}` : data.draftId ? `/orders/${data.draftId}` : null;
  const discountActive = discount > 0 && !problem;

  return (
    <section
      aria-label="Add to draft"
      className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 backdrop-blur-md lg:sticky lg:bottom-4 lg:z-20 lg:rounded-2xl lg:border lg:shadow-float"
    >
      <AnimatePresence initial={false}>
      {showDiscount ? (
        <m.div
          key="discount"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0, transition: { duration: 0.2 } }}
          transition={SETTLE}
          className="overflow-hidden"
        >
        <div className="mx-auto flex max-w-5xl flex-col gap-3 border-b border-line px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>
              Quote for <span className="font-semibold text-ink">{data.customerName}</span>
            </span>
            {draftHref ? (
              <Link href={draftHref} className="font-semibold text-ink underline underline-offset-4">
                Draft{data.itemCount ? `, ${data.itemCount} ${data.itemCount === 1 ? 'item' : 'items'}` : ''}
              </Link>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div role="group" aria-label="Discount type" className="inline-flex shrink-0 rounded-full border border-line-strong bg-paper p-0.5">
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
                className={cn('h-11 w-24 rounded-full border bg-paper px-3.5 text-base tabular-nums focus-visible:border-primary focus-visible:outline-none', problem ? 'border-danger' : 'border-field')}
              />
            </div>

            <p className="text-xs text-muted tabular-nums" aria-live="polite">
              Net <span className="font-semibold text-ink">{formatRupees(fig.netUnit)}</span> each
              {fig.discountPerUnit > 0 ? ` (${formatRupees(fig.discountPerUnit)} off)` : ''}
            </p>
          </div>

          {problem ? <p className="text-xs text-danger">{problem}</p> : null}
        </div>
        </m.div>
      ) : null}
      </AnimatePresence>

      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
        <div role="group" aria-label="Quantity" className="inline-flex h-11 shrink-0 items-center rounded-full border border-line bg-surface text-ink">
          <button
            type="button"
            aria-label="One fewer"
            disabled={qty <= 1}
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            className="press flex size-11 items-center justify-center rounded-full transition-colors hover:bg-tint disabled:opacity-35"
          >
            <Minus className="size-3.5" />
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
            className="w-10 bg-transparent text-center text-base font-semibold tabular-nums focus:outline-none"
          />
          <button
            type="button"
            aria-label="One more"
            onClick={() => setQty((q) => Math.min(9999, q + 1))}
            className="press flex size-11 items-center justify-center rounded-full transition-colors hover:bg-tint"
          >
            <Plus className="size-3.5" />
          </button>
        </div>

        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <p key={fig.lineTotal} className="tick-in hidden text-sm font-bold text-ink tabular-nums min-[380px]:block sm:text-base" aria-live="polite">
            {formatRupees(fig.lineTotal)}
          </p>
          <button
            type="button"
            aria-expanded={showDiscount}
            onClick={() => setShowDiscount((v) => !v)}
            className={cn(
              'press h-11 shrink-0 rounded-full border px-3.5 text-xs font-medium tabular-nums',
              showDiscount || discountActive
                ? 'border-gold/40 bg-gold-soft/50 text-gold-ink'
                : 'border-line bg-surface text-ink-2 hover:border-gold/40 hover:bg-tint hover:text-ink',
            )}
          >
            {discountActive ? (type === 'PERCENT' ? `${discount}% off` : `₹${discount} off`) : 'Discount'}
          </button>
        </div>

        <Button onClick={add} disabled={busy || Boolean(problem)} size="default" className="shrink-0 px-4 sm:px-5">
          {busy ? <Loader2 className="animate-spin" /> : done ? <Check /> : <ShoppingBag />}
          <span>{existing || done?.updated ? 'Update draft' : 'Add to draft'}</span>
        </Button>
      </div>

      {done || error ? (
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 border-t border-line px-4 py-2 text-xs sm:px-6">
          {done ? (
            <p className="text-ink" role="status">
              {done.updated ? 'Draft updated.' : 'Added to the draft.'}{' '}
              <Link href={`/orders/${done.orderId}`} className="font-semibold text-primary underline underline-offset-4">
                Open draft
              </Link>
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
