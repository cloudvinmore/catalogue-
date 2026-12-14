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
  const label = useBusyLabel(busy, 'Adding to quote…', 'Add to quote');

  const orderId = added?.variantId === variantId ? added.orderId : target.inDraft.includes(variantId) ? target.draftId : null;

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetchJson('/api/orders/items', { // a write: never retried on its own
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: target.productId, variant_id: variantId, qty: 1, discount_type: null, discount_value: 0 }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; orderId?: string };
      if (!res.ok || !body.ok || !body.orderId) return setError(body.error ?? 'The server did not add the item. Nothing changed in the draft. Try again.');
      flyToCart(ref.current);
      setAdded({ variantId, orderId: body.orderId });
      router.refresh();
    } catch {
      setError('The connection dropped before the draft was saved. Reconnect, then try again: the draft keeps one line per colour, so nothing is added twice.');
    } finally {
      setBusy(false);
    }
  }

  if (orderId) {
    return (
      <Link href={`/orders/${orderId}`} className={buttonVariants({ variant: 'outline', size: 'lg' })}>
        <Check aria-hidden /> In quote · view draft
      </Link>
    );
  }
  return (
    <>
      <Button ref={ref} type="button" variant="outline" size="lg" onClick={() => void add()} disabled={busy}>
        <ShoppingBag aria-hidden /> {label}
      </Button>
      {error ? (
        <div className="basis-full">
          <ErrorNotice title="Not added to the draft" onRetry={() => void add()} retryLabel="Try again">
            {error}
          </ErrorNotice>
        </div>
      ) : null}
    </>
  );
}
