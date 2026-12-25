'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { Check, Minus, Plus, ShoppingBag } from 'lucide-react';
import { flyToCart } from '@/components/motion/fly-to-cart';
import { Button, buttonVariants } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/notice';
import { fetchJson } from '@/lib/net';
import { useBusyLabel } from '@/lib/use-slow-status';
import { cn } from '@/lib/utils';

/** The open quote of the customer in session, for this product. Ids only: no price ever travels with it. */
export type QuoteTarget = { productId: string; draftId: string | null; inDraft: string[] };

/**
 * Puts this colour on the draft. Regular items default to 1/MOQ/carton on the server and edit qty on the draft;
 * Promotions items show a compact live-stock-clamped quantity stepper right beside Add to quotation.
 */
export function AddToQuote({ target, variantId, maxPromoQty }: { target: QuoteTarget; variantId: string; maxPromoQty?: number }) {
  const router = useRouter();
  const ref = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ variantId: string; orderId: string } | null>(null);
  const [qty, setQty] = useState(1);
  const label = useBusyLabel(busy, 'Adding to quotation…', 'Add to quotation');

  const promoCap = typeof maxPromoQty === 'number' ? Math.max(0, Math.floor(maxPromoQty)) : null;
  useEffect(() => {
    if (promoCap !== null && promoCap > 0 && qty > promoCap) setQty(promoCap);
  }, [promoCap, qty]);

  const orderId = added?.variantId === variantId ? added.orderId : target.inDraft.includes(variantId) ? target.draftId : null;

  async function add() {
    if (promoCap === 0) return;
    setBusy(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        product_id: target.productId,
        variant_id: variantId,
        discount_type: null,
        discount_value: 0,
      };
      if (promoCap !== null) payload.qty = Math.max(1, Math.min(promoCap, qty));
      const res = await fetchJson('/api/orders/items', { // a write: never retried on its own
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; orderId?: string };
      if (!res.ok || !body.ok || !body.orderId) {
        setError(body.error ?? 'Unable to add this product. Please try again.');
        if (promoCap !== null) router.refresh();
        return;
      }
      flyToCart(ref.current);
      setAdded({ variantId, orderId: body.orderId });
      router.refresh();
    } catch {
      // The draft keeps one line per colour, so trying again never adds it twice.
      setError('No internet connection. Reconnect and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (orderId) {
    return (
      <Link href={`/orders/${orderId}`} className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'min-w-0 max-md:flex-1 max-md:px-3')}>
        <Check aria-hidden /> Added · View draft
      </Link>
    );
  }
  return (
    <>
      {promoCap !== null && promoCap > 0 ? (
        <div
          role="group"
          aria-label="Quantity"
          className="inline-flex h-12 shrink-0 items-center rounded-full border border-field bg-surface"
        >
          <button
            type="button"
            aria-label="One fewer"
            disabled={busy || qty <= 1}
            onClick={() => setQty((n) => Math.max(1, n - 1))}
            className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
          >
            <Minus className="size-4" aria-hidden />
          </button>
          <input
            aria-label="Quantity"
            inputMode="numeric"
            autoComplete="off"
            value={qty}
            onChange={(e) => {
              const n = Math.floor(Number(e.target.value.replace(/\D/g, '')));
              setQty(Number.isFinite(n) && n > 0 ? Math.min(promoCap, n) : 1);
            }}
            className="h-11 w-10 bg-transparent text-center text-sm font-semibold tabular-nums"
          />
          <button
            type="button"
            aria-label="One more"
            disabled={busy || qty >= promoCap}
            onClick={() => setQty((n) => Math.min(promoCap, n + 1))}
            className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      <Button ref={ref} type="button" size="lg" onClick={() => void add()} disabled={busy || promoCap === 0} className="min-w-0 max-md:flex-1 max-md:px-3">
        <ShoppingBag aria-hidden /> {label}
      </Button>
      {error ? (
        <div className="basis-full">
          <ErrorNotice title="Product not added" onRetry={() => void add()} retryLabel="Try again">
            {error}
          </ErrorNotice>
        </div>
      ) : null}
    </>
  );
}
