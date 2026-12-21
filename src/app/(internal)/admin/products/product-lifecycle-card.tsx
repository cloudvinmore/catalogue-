'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { EyeOff, RotateCcw, Trash2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { runSafeAction } from '@/lib/net-action';
import { deleteProduct, hideProduct, restoreProductToInStock } from './actions';
import { LifecycleDialog, type LifecycleKind } from './lifecycle-dialog';

/**
 * Hide / Retrieve / Delete on `/admin/products/[id]` (full managers only; the page mounts it for `manage_products`).
 * Always behind a confirmation that names the product and SKU.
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
      showFlash(`${name} is back in the catalogue (${res.data.availability})`);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="min-w-0">
          <h2 className="font-semibold">{hidden ? 'Hidden product' : 'Hide or delete'}</h2>
          <p className="mt-1 text-sm text-pretty text-muted">
            {hidden
              ? 'Not in any catalogue, search, lookbook or the kiosk. Everything is kept. Retrieve it to put it back in stock and on sale.'
              : 'Hide a product that will not be back for a while: it leaves every catalogue but keeps its photos, colours and prices. Delete removes it for good.'}
          </p>
        </div>

        {error && !ask ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {hidden ? (
            <Button onClick={retrieve} disabled={pending}>
              <RotateCcw aria-hidden /> {pending ? 'Bringing back…' : 'Retrieve to In stock'}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => setAsk('hide')} disabled={pending}>
              <EyeOff aria-hidden /> Hide product
            </Button>
          )}
          <Button variant="ghost" className="text-danger" onClick={() => setAsk('delete')} disabled={pending}>
            <Trash2 aria-hidden /> Delete product
          </Button>
        </div>
      </CardContent>

      <LifecycleDialog kind={ask} name={name} sku={sku} busy={pending} error={error} onConfirm={confirm} onClose={close} />
    </Card>
  );
}
