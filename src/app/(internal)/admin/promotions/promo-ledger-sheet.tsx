'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { Loader2, RefreshCw } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { runSafeAction } from '@/lib/net-action';
import { PROMO_REASON_LABEL, type PromoLedgerEntry } from '@/lib/promo-shared';
import { cn } from '@/lib/utils';
import { loadPromoActivityAction } from './actions';

const STAMP = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

/**
 * Reverse-chronological stock movement ledger sheet for `/admin/promotions`.
 * Shows who reserved/released/adjusted which model & colour, delta, balance after, timestamp,
 * and a clickable quotation link when tied to an order.
 */
export function PromoLedgerSheet({
  open,
  onClose,
  productFilter,
  canOpenOrders,
}: {
  open: boolean;
  onClose: () => void;
  /** Optional single-product scope when opened from a model's `⋯` menu. */
  productFilter?: { id: string; name: string } | null;
  canOpenOrders: boolean;
}) {
  const [entries, setEntries] = useState<PromoLedgerEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await runSafeAction(() => loadPromoActivityAction(productFilter?.id));
    setLoading(false);
    if (!res.ok) setError(res.error);
    else setEntries(res.data);
  }, [productFilter?.id]);

  useEffect(() => {
    if (!open) return;
    setEntries(null);
    void load();
  }, [open, load]);

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={productFilter ? `Activity · ${productFilter.name}` : 'Stock activity'}
      note="Recent reservations, releases, sheet imports and manual stock updates."
      size="lg"
      mobileFullScreen
      focusSelector={null}
      footer={
        <DialogActions>
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} aria-hidden />
            Refresh
          </Button>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      }
    >
      {loading && !entries ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading activity…
        </div>
      ) : error ? (
        <p role="alert" className="rounded-card border border-danger/30 bg-danger/[0.05] p-4 text-sm text-danger">
          {error}
        </p>
      ) : !entries || entries.length === 0 ? (
        <p className="rounded-card border border-line bg-tint/40 p-8 text-center text-sm text-muted">
          No stock movements recorded yet.
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {entries.map((entry) => {
            const positive = entry.delta > 0;
            const deltaStr = positive ? `+${entry.delta}` : `${entry.delta}`;
            const reason = PROMO_REASON_LABEL[entry.reason] ?? entry.reason;
            return (
              <li key={entry.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-snug font-semibold text-ink">
                    {entry.product_name}
                    {entry.color_name ? <span className="font-normal text-ink-2"> · {entry.color_name}</span> : null}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                    {entry.actor_name ? <span>{entry.actor_name}</span> : null}
                    {entry.actor_name ? <span aria-hidden>·</span> : null}
                    <span>{reason}</span>
                    {entry.order_id && canOpenOrders ? (
                      <>
                        <span aria-hidden>·</span>
                        <Link
                          href={`/orders/${entry.order_id}`}
                          onClick={onClose}
                          className="font-semibold text-primary underline underline-offset-4"
                        >
                          {entry.order_number || 'View draft'}
                        </Link>
                      </>
                    ) : entry.order_number ? (
                      <>
                        <span aria-hidden>·</span>
                        <span className="tabular-nums">{entry.order_number}</span>
                      </>
                    ) : null}
                  </p>
                  {entry.note ? <p className="mt-1 text-xs text-ink-2">{entry.note}</p> : null}
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className={cn('text-sm font-bold', positive ? 'text-ok' : 'text-accent-strong')}>{deltaStr}</p>
                  <p className={cn('text-xs font-medium', entry.balance_after === 0 ? 'text-danger' : 'text-ink-2')}>
                    {entry.balance_after === 0 ? 'Sold out' : `${entry.balance_after} left`}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted">{STAMP.format(new Date(entry.created_at))}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </FloatingDialog>
  );
}
