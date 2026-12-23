'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, MessageCircle } from 'lucide-react';
import Link from '@/components/app-link';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { QuotationPreview } from '@/components/orders/quotation-preview';
import { ActionMenu, type ActionMenuItem } from '@/components/ui/action-menu';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { patchOrder } from '@/lib/orders-client';
import { cn } from '@/lib/utils';
import { ShareButtons } from './[id]/share-buttons';

export type OrderCardActionsProps = {
  orderId: string;
  customerId: string;
  /** What can be done with it: a draft, an issued quotation, an earlier proforma invoice, or only opened. */
  kind: 'draft' | 'quotation' | 'pi' | 'other';
  docNumber: string | null;
  customer: string;
  contact: string;
  whatsapp: string;
  total: number;
  version: string;
  empty: boolean;
};

const side = 'relative z-10 px-3';

/**
 * The bar under a quotation card. Two quiet buttons on one line, the main one beside ⋯ on the next; one line from `sm`. Cancel
 * lives in ⋯ and asks first.
 */
export function OrderCardActions(p: OrderCardActionsProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<'preview' | 'create' | 'share' | 'cancel' | null>(null);
  const [busy, setBusy] = useState<'cancel' | 'revise' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const href = `/orders/${p.orderId}`;
  const title = p.docNumber ?? 'draft quotation';
  const forWhom = `for ${p.customer}`;

  async function run(op: 'cancel' | 'revise') {
    setBusy(op);
    setError(null);
    const r = await patchOrder(p.orderId, { op });
    setBusy(null);
    if (!r.ok) return op === 'cancel' ? setError(r.error) : showFlash(r.error);
    if (op === 'cancel') {
      setDialog(null);
      showFlash(p.kind === 'draft' ? 'Draft cancelled' : 'Quotation cancelled');
      return router.refresh();
    }
    showFlash(typeof r.data.message === 'string' ? r.data.message : 'Revision created as a new draft');
    router.push(`/orders/${r.data.id as string}`);
  }

  const cancel: ActionMenuItem = { key: 'cancel', label: p.kind === 'draft' ? 'Cancel draft' : 'Cancel quotation', tone: 'danger', onSelect: () => setDialog('cancel') };
  const items: ActionMenuItem[] =
    p.kind === 'draft' ? [{ key: 'customer', label: 'Open customer', href: `/customers/${p.customerId}` }, cancel] : [{ key: 'share', label: 'Download or share PDF', onSelect: () => setDialog('share') }, { key: 'customer', label: 'Open customer', href: `/customers/${p.customerId}` }, cancel];

  if (p.kind === 'other' || p.kind === 'pi') {
    return (
      <div className="grid gap-2 border-t border-line p-3 sm:flex sm:justify-end sm:px-4">
        {p.kind === 'pi' ? (
          <Button type="button" variant="outline" className={side} onClick={() => setDialog('share')} aria-label={`WhatsApp ${title} ${forWhom}`}>
            <MessageCircle aria-hidden /> WhatsApp
          </Button>
        ) : null}
        <Link href={href} aria-label={`View ${title} ${forWhom}`} className={cn(buttonVariants({ variant: 'outline' }), side)}>
          {p.kind === 'pi' ? 'View proforma invoice' : 'View document'}
        </Link>
        <Share {...p} open={dialog === 'share'} onClose={() => setDialog(null)} />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-2 border-t border-line p-3 sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:px-4">
      {p.kind === 'draft' ? (
        <>
          <Link href={href} aria-label={`Edit draft ${forWhom}`} className={cn(buttonVariants({ variant: 'outline' }), side)}>
            Edit draft
          </Link>
          <Button type="button" variant="outline" className={side} disabled={p.empty} onClick={() => setDialog('preview')} aria-haspopup="dialog" aria-label={`Preview draft ${forWhom}`}>
            Preview
          </Button>
        </>
      ) : (
        <>
          <Button type="button" variant="outline" className={side} onClick={() => setDialog('share')} aria-haspopup="dialog" aria-label={`WhatsApp ${title} ${forWhom}`}>
            <MessageCircle aria-hidden /> WhatsApp
          </Button>
          <Button type="button" variant="outline" className={side} disabled={busy !== null} onClick={() => void run('revise')} aria-label={`Revise ${title} ${forWhom}`}>
            {busy === 'revise' ? <Loader2 className="animate-spin" aria-hidden /> : null} Revise
          </Button>
        </>
      )}
      <div className="col-span-2 flex gap-2 sm:contents">
        {p.kind === 'draft' ? (
          <Button type="button" className={cn(side, 'min-w-0 flex-1')} disabled={p.empty} onClick={() => setDialog('create')} aria-haspopup="dialog" aria-label={`Create quotation ${forWhom}`}>
            Create quotation
          </Button>
        ) : (
          <Link href={href} aria-label={`View ${title} ${forWhom}`} className={cn(buttonVariants(), side, 'min-w-0 flex-1')}>
            View quotation
          </Link>
        )}
        <div className="relative z-10">
          <ActionMenu label={`More actions for ${title} ${forWhom}`} items={items} />
        </div>
      </div>

      {p.kind === 'draft' ? <QuotationPreview orderId={p.orderId} open={dialog === 'preview' || dialog === 'create'} title={dialog === 'create' ? 'Create quotation' : undefined} onClose={() => setDialog(null)} /> : <Share {...p} open={dialog === 'share'} onClose={() => setDialog(null)} />}
      <FloatingDialog
        open={dialog === 'cancel'}
        onClose={() => {
          setDialog(null);
          setError(null);
        }}
        title={p.kind === 'draft' ? 'Cancel this draft?' : `Cancel ${p.docNumber}?`}
        note={p.customer}
        size="sm"
        busy={busy === 'cancel'}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => setDialog(null)} disabled={busy !== null}>
              Keep
            </Button>
            <Button type="button" variant="destructive" onClick={() => void run('cancel')} disabled={busy !== null}>
              {busy === 'cancel' ? <Loader2 className="animate-spin" aria-hidden /> : null} {p.kind === 'draft' ? 'Cancel draft' : 'Cancel quotation'}
            </Button>
          </DialogActions>
        }
      >
        <p className="text-[15px] leading-relaxed text-ink">It moves to Cancelled documents and can no longer be changed.</p>
        {error ? (
          <Alert tone="error" className="mt-3">
            {error}
          </Alert>
        ) : null}
      </FloatingDialog>
    </div>
  );
}

/** Mounted only while open: the PDF is prepared then, not for every card in the list. */
function Share({ open, onClose, ...p }: OrderCardActionsProps & { open: boolean; onClose: () => void }) {
  if (!p.docNumber) return null;
  return (
    <FloatingDialog open={open} onClose={onClose} title={`Share ${p.docNumber}`} note={p.customer} size="sm" focusSelector={null}>
      <ShareButtons orderId={p.orderId} version={p.version} docNumber={p.docNumber} kind={p.kind === 'pi' ? 'PI' : 'QUOTATION'} customerName={p.contact} whatsapp={p.whatsapp} total={p.total} />
    </FloatingDialog>
  );
}
