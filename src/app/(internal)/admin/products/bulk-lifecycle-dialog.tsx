'use client';

import { EyeOff, RotateCcw, Trash2 } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import type { LifecycleKind } from './lifecycle-dialog';

export type BulkKind = LifecycleKind | 'restore';

export type BulkItem = { id: string; name: string; sku: string };

/** The confirmation in progress, then, only when something failed, its result. */
export type BulkRun = {
  open: boolean;
  kind: BulkKind;
  items: BulkItem[];
  busy: boolean;
  error: string | null;
  result: { succeeded: number; failed: (BulkItem & { reason: string })[] } | null;
};

/** Names listed before the rest are counted. */
const SHOWN = 8;

export const productCount = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

const COPY = {
  hide: { verb: 'Hide', doing: 'Hiding…', done: 'hidden', icon: EyeOff, text: 'They will be removed from all catalogues. Their details are kept and they can be restored at any time.' },
  restore: { verb: 'Restore', doing: 'Restoring…', done: 'restored', icon: RotateCcw, text: 'They will return to the catalogues, marked in stock.' },
  delete: { verb: 'Delete', doing: 'Deleting…', done: 'deleted', icon: Trash2, text: 'This permanently removes these products, their colours and photos. Past quotations and complaints are unaffected.' },
} as const;

export function BulkLifecycleDialog({ run, onConfirm, onClose }: { run: BulkRun; onConfirm: () => void; onClose: () => void }) {
  const { kind, items, busy, error, result } = run;
  const copy = COPY[kind];
  const Icon = copy.icon;
  const list: (BulkItem & { reason?: string })[] = result ? result.failed : items;
  const rest = list.length - SHOWN;

  return (
    <FloatingDialog
      open={run.open}
      onClose={onClose}
      title={result ? `${result.succeeded} of ${productCount(items.length)} ${copy.done}` : `${copy.verb} ${productCount(items.length)}?`}
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <div className="flex flex-col gap-2">
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions>
            {result ? (
              <Button onClick={onClose}>Close</Button>
            ) : (
              <>
                <Button variant="ghost" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button variant={kind === 'delete' ? 'destructive' : 'default'} onClick={onConfirm} disabled={busy}>
                  <Icon aria-hidden />
                  {busy ? copy.doing : kind === 'delete' ? 'Delete permanently' : `${copy.verb} ${productCount(items.length)}`}
                </Button>
              </>
            )}
          </DialogActions>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-ink-2">
        {result ? (
          <p role="alert" className="text-pretty">
            {result.failed.length === 1 ? 'This one was not changed.' : `These ${result.failed.length} were not changed.`} You can try again from the list.
          </p>
        ) : null}
        <ul className="divide-y divide-line rounded-field border border-line bg-tint/60 px-3">
          {list.slice(0, SHOWN).map((item) => (
            <li key={item.id} className="py-1.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-semibold text-ink">{item.name}</span>
                <span className="shrink-0 font-mono text-xs text-muted" translate="no">
                  {item.sku}
                </span>
              </span>
              {item.reason ? <span className="block text-xs break-words text-danger">{item.reason}</span> : null}
            </li>
          ))}
          {rest > 0 ? <li className="py-1.5 text-muted tabular-nums">and {rest} more</li> : null}
        </ul>
        {result ? null : <p className="text-pretty">{copy.text}</p>}
      </div>
    </FloatingDialog>
  );
}
