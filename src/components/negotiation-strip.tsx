'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, Minus, Plus, ShoppingBag, UserPlus } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { SETTLE } from '@/components/motion/presets';
import { IconSwap } from '@/components/motion/icon-swap';
import { settle } from '@/components/motion/settle';
import { flyToCart } from '@/components/motion/fly-to-cart';
import type { DetailVariant } from '@/lib/catalogue-shared';
import { approverFor, formatPct } from '@/lib/discounts-shared';
import { discountError, effectiveDiscountPct, formatRupees, lineFigures, type DiscountType } from '@/lib/money';
import { Button, buttonVariants } from '@/components/ui/button';
import { fetchJson } from '@/lib/net';
import { ErrorNotice, SuccessNotice } from '@/components/ui/notice';
import { useBusyLabel } from '@/lib/use-slow-status';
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
      /** This person's discount limit in percent; null = no limit (the owner). */
      limit: { cap: number; managerMaxPct: number; role: string } | null;
    };

/**
 * Sales/owner only. Quantity, a manual per-unit discount (% or flat rupees) and "Add to draft".
 * The preview uses the same paise maths as the server; the server recomputes every figure and never accepts a price from here.
 */
/** The add button's spring pop on a successful save (Web Animations, `scale` only; reduced motion skips it). */
function pop(el: HTMLElement | null) {
  if (!el || typeof el.animate !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.animate([{ scale: '1' }, { scale: '1.045', offset: 0.35 }, { scale: '0.985', offset: 0.7 }, { scale: '1' }], { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}

export function NegotiationStrip({ data, variant, gstRate }: { data: NegotiationData; variant: DetailVariant | undefined; gstRate: number }) {
  if (data.state === 'no_visit_rights') {
    return <p className="rounded-card bg-tint p-4 text-sm leading-relaxed text-ink-2">Ask a sales colleague to start a visit to quote this.</p>;
  }
  if (data.state === 'needs_customer') {
    const next = encodeURIComponent(data.returnTo);
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-tint p-4 sm:px-5" aria-label="Add to draft">
        <div className="flex items-center gap-2.5">
          <ShoppingBag className="size-4 shrink-0 text-primary" strokeWidth={1.7} aria-hidden />
          <p className="text-sm font-medium text-ink">Start a customer visit to quote this</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/customers/new?next=${next}`} className={buttonVariants({ variant: 'default' })}>
            <UserPlus /> New customer visit
          </Link>
          <Link href={`/customers?find=1&next=${next}`} className={buttonVariants({ variant: 'outline' })}>
            Returning customer
          </Link>
        </div>
      </section>
    );
  }
  if (data.state === 'dealer_hidden') {
    return (
      <p className="rounded-card bg-tint p-4 text-sm leading-relaxed text-muted">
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
  const addRef = useRef<HTMLButtonElement>(null);
  const [justAdded, setJustAdded] = useState(false); // the button reads "Added" with a check for 1.6s after a save
  const qtyRef = useRef<HTMLInputElement>(null);

  useEffect(() => setDone(null), [qty, type, value]);
  useEffect(() => {
    if (!justAdded) return;
    const t = setTimeout(() => setJustAdded(false), 1600);
    return () => clearTimeout(t);
  }, [justAdded]);

  const discount = value === '' ? 0 : Number(value);
  const problem = Number.isFinite(discount) ? discountError(base, type, discount) : 'Enter the discount as a number, like 5 or 250.';
  const addLabel = useBusyLabel(busy, existing || done?.updated ? 'Updating draft…' : 'Adding to draft…', existing || done?.updated ? 'Update draft' : 'Add to draft');
  const fig = lineFigures({ base, qty, discountType: type, discountValue: Number.isFinite(discount) ? discount : 0, gstRate });

  async function add() {
    if (problem) {
      setShowDiscount(true);
      return setError(problem);
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetchJson('/api/orders/items', { // a write: never retried on its own
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: data.productId, variant_id: variant.id, qty, discount_type: discount > 0 ? type : null, discount_value: discount }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; orderId?: string; updated?: boolean };
      if (!res.ok || !body.ok) return setError(body.error ?? 'The server did not add the item. Nothing changed in the draft. Try again.');
      setDone({ orderId: body.orderId!, updated: Boolean(body.updated) });
      setJustAdded(true);
      flyToCart(addRef.current);
      pop(addRef.current);
      setShowDiscount(false);
      router.refresh();
    } catch {
      setError('The connection dropped before the draft was saved. Reconnect, then try again: the draft keeps one line per colour, so nothing is added twice.');
    } finally {
      setBusy(false);
    }
  }

  const draftHref = done ? `/orders/${done.orderId}` : data.draftId ? `/orders/${data.draftId}` : null;
  const discountActive = discount > 0 && !problem;
  const discountLabel = discountActive ? (type === 'PERCENT' ? `${discount}% off` : `${formatRupees(discount)} off`) : 'None';
  // A bigger discount can still be added to the draft: only locking the PI waits for approval.
  const pct = discountActive ? effectiveDiscountPct(base, type, discount) : 0;
  const limit = data.limit;
  const overLimit =
    limit && pct > limit.cap
      ? `Above your ${formatPct(limit.cap)} limit. Adding it does not send a request: open the draft and tap Request Discount Approval (${approverFor(pct, limit, { salesMaxPct: limit.cap, managerMaxPct: limit.managerMaxPct })} decides).`
      : null;

  // In the normal flow (never fixed or sticky): opening the discount pushes the button down instead of covering anything,
  // and the page's own bottom padding keeps it clear of the bottom bar.
  return (
    <section aria-label="Add to draft" className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-3 text-xs text-muted">
        <p className="min-w-0 truncate">
          Quote for <span className="font-semibold text-ink">{data.customerName}</span>
          <span className="ml-1.5 rounded-full bg-tint px-2 py-0.5 text-[11px] font-semibold text-ink-2">{data.tier === 'DP' ? 'Dealer price' : 'MRP'}</span>
        </p>
        {draftHref ? (
          <Link href={draftHref} className="hit-44 shrink-0 font-semibold text-ink underline underline-offset-4">
            Draft{data.itemCount ? ` · ${data.itemCount} ${data.itemCount === 1 ? 'item' : 'items'}` : ''}
          </Link>
        ) : null}
      </div>

      {/* 1. Unit price, quantity, line total */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <div className="min-w-0">
          <p className="text-[11px] text-muted">Unit</p>
          <p className="truncate text-sm font-semibold text-ink tabular-nums">{formatRupees(base)}</p>
        </div>
        <div role="group" aria-label="Quantity" className="inline-flex h-11 items-center rounded-full border border-field bg-paper text-ink">
          <button
            type="button"
            aria-label="One fewer"
            disabled={qty <= 1}
            onClick={() => {
              setQty((q) => Math.max(1, q - 1));
              settle(qtyRef.current, 'down');
            }}
            className="press-sm flex size-11 items-center justify-center rounded-full transition-colors hover:bg-tint disabled:opacity-35"
          >
            <Minus className="size-3.5" />
          </button>
          <input
            ref={qtyRef}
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
            onClick={() => {
              setQty((q) => Math.min(9999, q + 1));
              settle(qtyRef.current, 'up');
            }}
            className="press-sm flex size-11 items-center justify-center rounded-full transition-colors hover:bg-tint"
          >
            <Plus className="size-3.5" />
          </button>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-[11px] text-muted">Line total</p>
          <p key={fig.lineTotal} className="tick-in truncate text-base font-bold text-ink tabular-nums" aria-live="polite">
            {formatRupees(fig.lineTotal)}
          </p>
        </div>
      </div>

      {/* 2. Discount, expandable, in flow */}
      <div className="border-t border-line pt-1">
        <button
          type="button"
          aria-expanded={showDiscount}
          aria-controls="negotiation-discount"
          onClick={() => setShowDiscount((v) => !v)}
          className="press flex min-h-11 w-full items-center justify-between gap-3 text-sm"
        >
          <span className="font-medium text-ink-2">Discount</span>
          <span className="flex items-center gap-1.5">
            <span className={cn('tabular-nums', discountActive ? 'font-semibold text-gold-ink' : 'text-muted')}>{discountLabel}</span>
            <ChevronDown className={cn('size-4 text-muted transition-transform duration-200', showDiscount && 'rotate-180')} aria-hidden />
          </span>
        </button>
        <AnimatePresence initial={false}>
          {showDiscount ? (
            <m.div
              key="discount"
              id="negotiation-discount"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0, transition: { duration: 0.2 } }}
              transition={SETTLE}
              className="overflow-hidden"
            >
              <div className="flex flex-col gap-2.5 pt-2 pb-1">
                <div className="flex items-center gap-2">
                  <div role="group" aria-label="Discount type" className="inline-flex shrink-0 rounded-full border border-field bg-paper p-0.5">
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
                    aria-describedby={problem ? 'negotiation-discount-error' : undefined}
                    name="discount"
                    autoComplete="off"
                    spellCheck={false}
                    inputMode="decimal"
                    placeholder="0"
                    value={value}
                    onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, '').slice(0, 10))}
                    className={cn(
                      'h-11 min-w-0 flex-1 rounded-full border bg-paper px-4 text-base tabular-nums focus-visible:border-primary focus-visible:outline-none',
                      problem ? 'border-danger' : 'border-field',
                    )}
                  />
                </div>
                <p className="text-xs text-muted tabular-nums" aria-live="polite">
                  Net <span className="font-semibold text-ink">{formatRupees(fig.netUnit)}</span> each
                  {fig.discountPerUnit > 0 ? ` · ${formatRupees(fig.discountPerUnit)} off per unit` : ''}
                </p>
                {problem ? (
                  <p id="negotiation-discount-error" className="text-xs font-medium text-danger">
                    {problem}
                  </p>
                ) : null}
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>
        <p className={cn('text-xs font-medium text-accent-strong tabular-nums', overLimit && 'pt-1.5')} role="status" aria-live="polite">
          {overLimit}
        </p>
      </div>

      {/* 3. The one action, full width, below everything it depends on */}
      <Button
        ref={addRef}
        onClick={add}
        disabled={busy || Boolean(problem)}
        size="lg"
        className={cn('w-full transition-[background-color,color,scale]', justAdded && 'bg-ok text-on-primary hover:bg-ok')}
      >
        <IconSwap swapKey={done && !busy ? 'check' : 'bag'}>{done && !busy ? <Check /> : <ShoppingBag />}</IconSwap>
        <span key={justAdded ? 'added' : addLabel} className="fade-in">
          {justAdded ? (done?.updated ? 'Quote updated' : 'Added to quote') : addLabel}
        </span>
      </Button>

      {done ? (
        <SuccessNotice
          title={done.updated ? 'Draft updated' : 'Added to draft'}
          actions={
            <Link href={`/orders/${done.orderId}`} className={buttonVariants({ size: 'sm' })}>
              View draft{data.itemCount ? ` (${data.itemCount} ${data.itemCount === 1 ? 'item' : 'items'})` : ''}
            </Link>
          }
        >
          Pick another colour or product to keep quoting {data.customerName}.
        </SuccessNotice>
      ) : null}
      {error ? (
        <ErrorNotice title="Not added to the draft" onRetry={problem ? undefined : () => void add()} retryLabel="Try again">
          {error}
        </ErrorNotice>
      ) : null}
    </section>
  );
}
