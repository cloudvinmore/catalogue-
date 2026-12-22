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
  name,
  sku,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  kind: LifecycleKind | null;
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
      open={kind !== null}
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
            This is permanent. The product, its colours and its photos are removed from every catalogue and list and cannot be
            brought back. Past quotations and complaints keep their own copy of the name and code. To keep it for later, hide it
            instead.
          </p>
        ) : (
          <p className="text-pretty">
            It disappears from the staff and dealer catalogues, search, lookbooks and the kiosk, and cannot be quoted or enquired.
            Photos, colours, specs and prices are kept, so you can retrieve it to In stock whenever it is back.
          </p>
        )}
      </div>
    </FloatingDialog>
  );
}
