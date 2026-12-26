'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/app-link';
import { ImageOff, TriangleAlert } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { RelativeTime } from '@/components/relative-time';
import { BrandMark } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { formatINR, marginIsNegative } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import type { ApprovalRow } from '@/lib/product-approvals';
import { cn } from '@/lib/utils';
import { ActionBar } from '../admin/products/action-bar';
import { bulkApproveProducts, type BulkApproval } from '../admin/products/actions';

/** The most one approval run takes: the server refuses more, and a longer run is better done in two. */
const MAX_AT_ONCE = 100;

type Filter = 'all' | 'product' | 'update';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Submitted products and change requests, oldest first. Only whoever publishes products reaches this list. A row opens its own
 * review ("Review & approve", the only place a price can be corrected); ticked rows are approved together as they stand, after a
 * second tap that says how many go live.
 */
export function ApprovalQueue({ rows, urls }: { rows: ApprovalRow[]; urls: Record<string, string> }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string | null>(null);
  const allBox = useRef<HTMLInputElement>(null);

  const products = rows.filter((r) => r.kind === 'product').length;
  const updates = rows.length - products;
  const visible = useMemo(() => rows.filter((r) => filter === 'all' || r.kind === filter), [rows, filter]);
  const selectable = visible.slice(0, MAX_AT_ONCE);

  // Rows approved elsewhere (or just now) leave the list; a ticked one that left must not be sent again.
  const selected = useMemo(() => rows.filter((r) => picked.has(r.key)), [rows, picked]);
  const flagged = selected.filter((r) => marginIsNegative(r.dp, r.mrp, r.gst)).length;
  const allPicked = selectable.length > 0 && selectable.every((r) => picked.has(r.key));
  const somePicked = selectable.some((r) => picked.has(r.key));

  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = somePicked && !allPicked;
  }, [somePicked, allPicked]);

  function toggle(key: string) {
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(key)) next.delete(key);
      else if (next.size < MAX_AT_ONCE) next.add(key);
      return next;
    });
    setProblems((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
    setConfirming(false);
  }

  function toggleAll() {
    setPicked((p) => {
      const next = new Set(p);
      if (allPicked) selectable.forEach((r) => next.delete(r.key));
      else selectable.forEach((r) => next.add(r.key));
      return next;
    });
    setConfirming(false);
  }

  function clear() {
    setPicked(new Set());
    setConfirming(false);
  }

  function approve() {
    const batch = selected;
    if (!batch.length) return;
    setProblems({});
    setSummary(null);
    start(async () => {
      const res = await runSafeAction(() =>
        bulkApproveProducts(batch.map((r) => (r.kind === 'product' && r.seen ? { kind: 'product', id: r.key, seen: r.seen, sku: r.sku, name: r.name } : { kind: 'update', id: r.key, sku: r.sku, name: r.name }))),
      );
      setConfirming(false);
      if (!res.ok) return setSummary(res.error);
      const { approved, failed }: BulkApproval = res.data;
      setProblems(Object.fromEntries(failed.map((f) => [f.key, f.reason])));
      setPicked(new Set());
      setSummary(failed.length ? `Unable to approve ${plural(failed.length, 'item', 'items')}. The reason is shown on each.` : null);
      showFlash(`Approved ${approved} of ${batch.length} ${batch.length === 1 ? 'item' : 'items'}`);
      refreshPendingCounts();
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="hit-44 flex min-h-11 cursor-pointer items-center gap-3 pr-2 text-sm font-semibold">
          <span className="flex size-11 items-center justify-center">
            <input
              ref={allBox}
              type="checkbox"
              className="size-5 accent-[var(--primary)]"
              checked={allPicked}
              onChange={toggleAll}
              disabled={busy || !selectable.length}
            />
          </span>
          Select all ({selectable.length})
        </label>
        {products > 0 && updates > 0 ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {(
              [
                ['all', 'All', rows.length],
                ['product', 'New products', products],
                ['update', 'Change requests', updates],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={cn(
                  'press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold',
                  filter === id ? 'border-primary/45 bg-primary/[0.1] font-semibold text-ink' : 'border-line bg-surface text-ink hover:bg-tint',
                )}
              >
                {label} <span className="tabular-nums opacity-80">{n}</span>
              </button>
            ))}
          </div>
        ) : null}
        {visible.length > MAX_AT_ONCE ? <p className="text-xs text-muted">Select all takes the first {MAX_AT_ONCE}. Approve those, then the rest.</p> : null}
      </div>

      {summary ? <Alert tone={/^Unable to approve/.test(summary) ? 'error' : 'info'}>{summary}</Alert> : null}

      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
        {visible.map((r) => {
          const checked = picked.has(r.key);
          const negative = marginIsNegative(r.dp, r.mrp, r.gst);
          return (
            <li key={r.key} className={cn('flex flex-col gap-3 py-3 pr-4 pl-1 sm:flex-row sm:items-center sm:pr-5', checked && 'bg-primary/[0.04]')}>
              <div className="flex min-w-0 flex-1 items-start gap-1">
                <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center self-center">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--primary)]"
                    checked={checked}
                    onChange={() => toggle(r.key)}
                    disabled={busy}
                    aria-label={`Select ${r.name}, ${r.sku}`}
                  />
                </label>
                <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-paper">
                  {r.heroPath && urls[r.heroPath] ? (
                    <img src={urls[r.heroPath]} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <ImageOff className="size-5 text-muted" aria-label="No photo" />
                  )}
                </span>
                <div className="ml-2 min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{r.name}</p>
                  <p className="flex min-w-0 items-baseline gap-2 text-xs text-muted">
                    <BrandMark brand={r.brand} className="shrink-0" />
                    <span translate="no" className="min-w-0 truncate tabular-nums">{r.sku}</span>
                  </p>
                  <p className="text-xs text-muted">
                    {r.kind === 'update' ? 'Change request' : 'New product'}, {r.colours} {r.colours === 1 ? 'colour' : 'colours'}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] tabular-nums text-ink">
                    <span>MRP {formatINR(r.mrp)}</span>
                    <span>DP {formatINR(r.dp)}</span>
                    <span>GST {r.gst}%</span>
                  </p>
                  {negative ? (
                    <p className="mt-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full border border-danger/30 bg-danger/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-danger">
                        <TriangleAlert className="size-3" aria-hidden />
                        Check margin: DP + GST {'>'} MRP
                      </span>
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs break-words text-muted">
                    {r.submitter}, <RelativeTime iso={r.at} />
                  </p>
                  {problems[r.key] ? (
                    <p role="alert" className="mt-1.5 text-[13px] break-words text-danger">
                      Not approved: {problems[r.key]}
                    </p>
                  ) : null}
                </div>
              </div>
              <Link href={r.href} className={buttonVariants({ className: 'ml-3 sm:ml-0 sm:shrink-0' })}>
                Review &amp; approve
              </Link>
            </li>
          );
        })}
      </ul>

      {selected.length > 0 ? (
        <ActionBar
          status={
            confirming ? (
              <>
                <span className="block font-semibold">Approve and publish {plural(selected.length, 'item', 'items')} now?</span>
                {flagged > 0 ? (
                  <span className="mt-1 block text-danger">
                    {plural(flagged, 'selected item has', 'selected items have')} DP + GST above MRP. Review before approving.
                  </span>
                ) : null}
              </>
            ) : (
              <span className="font-semibold tabular-nums">{selected.length} selected</span>
            )
          }
        >
          {confirming ? (
            <>
              <Button onClick={approve} disabled={busy}>
                Approve {plural(selected.length, 'item', 'items')}
              </Button>
              <Button variant="ghost" className="mr-auto -ml-3" onClick={() => setConfirming(false)} disabled={busy}>
                Back
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => setConfirming(true)} disabled={busy}>
                Approve selected ({selected.length})
              </Button>
              <Button variant="ghost" className="mr-auto -ml-3" onClick={clear} disabled={busy}>
                Clear
              </Button>
            </>
          )}
        </ActionBar>
      ) : null}
    </div>
  );
}
