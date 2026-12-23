'use client';

import { useRef, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { Check, ShoppingBag } from 'lucide-react';
import { flyToCart } from '@/components/motion/fly-to-cart';
import { Button, buttonVariants } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/notice';
import { fetchJson } from '@/lib/net';
import { useBusyLabel } from '@/lib/use-slow-status';
import { cn } from '@/lib/utils';

/** The open quote of the customer in session, for this product. Ids only: no price ever travels with it. */
export type QuoteTarget = { productId: string; draftId: string | null; inDraft: string[] };

/**
 * Puts one of this colour on the draft. Quantity and discount are set on the draft's own line editor, so a colour already
 * there only links to it (adding again would overwrite the line).
 */
export function AddToQuote({ target, variantId }: { target: QuoteTarget; variantId: string }) {
  const router = useRouter();
  const ref = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ variantId: string; orderId: string } | null>(null);
  const label = useBusyLabel(busy, 'Adding to quotation…', 'Add to quotation');

  const orderId = added?.variantId === variantId ? added.orderId : target.inDraft.includes(variantId) ? target.draftId : null;

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetchJson('/api/orders/items', { // a write: never retried on its own
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: target.productId, variant_id: variantId, discount_type: null, discount_value: 0 }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; orderId?: string };
      if (!res.ok || !body.ok || !body.orderId) return setError(body.error ?? 'Unable to add this product. Please try again.');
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
      <Button ref={ref} type="button" size="lg" onClick={() => void add()} disabled={busy} className="min-w-0 max-md:flex-1 max-md:px-3">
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
