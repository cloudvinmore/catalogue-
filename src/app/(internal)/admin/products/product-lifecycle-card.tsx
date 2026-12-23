'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import { deleteProduct, hideProduct, restoreProductToInStock } from './actions';
import { AVAILABILITY_EVENT } from './availability-card';
import { LifecycleDialog, type LifecycleKind } from './lifecycle-dialog';

/** Sent when the switch below has saved, so the open product form keeps the new state (and everything typed) through its own save. */
export const VISIBILITY_EVENT = 'indfurn:visibility';

/**
 * The one "Visible in catalogue" switch, and Delete, at the end of `/admin/products/[id]` (full managers only; the page mounts it for `manage_products`).
 * Hiding and deleting ask first, in a dialog that names the product.
 */
export function ProductLifecycleCard({
  productId,
  name,
  sku,
  hidden,
  backHref,
}: {
  productId: string;
  name: string;
  sku: string;
  hidden: boolean;
  backHref: string;
}) {
  const router = useRouter();
  const [ask, setAsk] = useState<LifecycleKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close() {
    if (pending) return;
    setAsk(null);
    setError(null);
  }

  function confirm() {
    if (!ask) return;
    setError(null);
    start(async () => {
      if (ask === 'hide') {
        const res = await runSafeAction(() => hideProduct({ id: productId }));
        if (!res.ok) return setError(res.error);
        setAsk(null);
        window.dispatchEvent(new CustomEvent(VISIBILITY_EVENT, { detail: false }));
        showFlash(`${name} hidden from every catalogue`);
        router.refresh();
      } else {
        const res = await runSafeAction(() => deleteProduct(productId));
        if (!res.ok) return setError(res.error);
        setAsk(null);
        refreshPendingCounts();
        showFlash(`${name} deleted`);
        router.push(backHref);
      }
    });
  }

  function retrieve() {
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => restoreProductToInStock({ id: productId }));
      if (!res.ok) return setError(res.error);
      window.dispatchEvent(new CustomEvent(VISIBILITY_EVENT, { detail: true }));
      window.dispatchEvent(new CustomEvent(AVAILABILITY_EVENT, { detail: res.data.availability }));
      showFlash(`${name} is back in the catalogue`);
      router.refresh();
    });
  }

  return (
    <section aria-label="Catalogue" className="divide-y divide-line rounded-panel border border-line bg-surface">
      <div className="flex items-center justify-between gap-4 p-4 md:px-6">
        <div className="min-w-0">
          <h2 id="visible-h" className="text-[15px] font-semibold">
            Visible in catalogue
          </h2>
          <p id="visible-note" className="mt-0.5 text-sm text-muted">
            {hidden ? 'Nobody sees it in the catalogue or search. All details are kept.' : 'Staff and dealers can see this product.'}
          </p>
        </div>
        <Switch checked={!hidden} disabled={pending} aria-labelledby="visible-h" aria-describedby="visible-note" onCheckedChange={(on) => (on ? retrieve() : setAsk('hide'))} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 md:px-6">
        <p className="text-sm text-muted">Deleting is permanent. Past quotations are kept.</p>
        <Button variant="ghost" className="-mx-3 text-danger" onClick={() => setAsk('delete')} disabled={pending}>
          <Trash2 aria-hidden /> Delete product
        </Button>
      </div>
      {error && !ask ? (
        <p role="alert" className="p-4 text-sm text-danger md:px-6">
          {error}
        </p>
      ) : null}

      <LifecycleDialog kind={ask} name={name} sku={sku} busy={pending} error={error} onConfirm={confirm} onClose={close} />
    </section>
  );
}
