'use client';

import { EyeOff, Trash2 } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';

export type LifecycleKind = 'hide' | 'delete';

/**
 * The one confirmation for Hide and Delete (list rows and the edit page). Always names the product and SKU, and says plainly
 * whether it can be undone. Hide keeps everything; Delete removes the product, its colours and photos for good.
 */
export function LifecycleDialog({
  kind,
  open,
  name,
  sku,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  kind: LifecycleKind | null;
  /** Pass false to close while keeping the wording and name on screen for the exit. */
  open?: boolean;
  name: string;
  sku: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const deleting = kind === 'delete';
  return (
    <FloatingDialog
      open={open ?? kind !== null}
      onClose={onClose}
      title={deleting ? 'Delete this product?' : 'Hide this product?'}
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
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant={deleting ? 'destructive' : 'default'} onClick={onConfirm} disabled={busy}>
              {deleting ? <Trash2 aria-hidden /> : <EyeOff aria-hidden />}
              {busy ? (deleting ? 'Deleting…' : 'Hiding…') : deleting ? 'Delete permanently' : 'Hide product'}
            </Button>
          </DialogActions>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-ink-2">
        <p className="rounded-field border border-line bg-tint/60 px-3 py-2">
          <span className="block font-semibold text-ink">{name}</span>
          <span className="font-mono text-xs text-muted">{sku}</span>
        </p>
        {deleting ? (
          <p className="text-pretty">
            This permanently removes the product, its colours and photos. Past quotations and complaints are unaffected.
          </p>
        ) : (
          <p className="text-pretty">
            The product will be removed from all catalogues. Its details are kept and it can be restored at any time.
          </p>
        )}
      </div>
    </FloatingDialog>
  );
}
