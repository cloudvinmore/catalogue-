'use client';

import { useState } from 'react';
import Link from '@/components/app-link';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { QuickAttendDialog } from '@/components/quick-attend';
import { buttonVariants } from '@/components/ui/button';

export type AttendingNow = { name: string; draft: { id: string; itemCount: number } | null };

/**
 * "New quotation", wherever it is offered. Nobody attended: choose the customer here. Attending someone: the catalogue, or a
 * choice when they already have an open draft (a customer has one draft at a time, so anything added goes into it).
 */
export function NewQuotationButton({ attending, className, children }: { attending: AttendingNow | null; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  if (attending && !attending.draft)
    return (
      <Link href="/catalogue" className={className}>
        {children}
      </Link>
    );

  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>
      {attending?.draft ? (
        <FloatingDialog
          open={open}
          onClose={() => setOpen(false)}
          title="Continue the open draft?"
          size="sm"
          focusSelector={null}
          footer={
            <DialogActions>
              <Link href="/catalogue" onClick={() => setOpen(false)} className={buttonVariants({ variant: 'outline' })}>
                Browse catalogue
              </Link>
              <Link href={`/orders/${attending.draft.id}`} onClick={() => setOpen(false)} className={buttonVariants()}>
                Continue draft
              </Link>
            </DialogActions>
          }
        >
          <p className="text-[15px] leading-relaxed text-ink">
            {attending.name} has a draft with {attending.draft.itemCount} {attending.draft.itemCount === 1 ? 'item' : 'items'}. Products you add from the catalogue go into it.
          </p>
        </FloatingDialog>
      ) : (
        <QuickAttendDialog open={open} onClose={() => setOpen(false)} purpose="quote" canQuote />
      )}
    </>
  );
}
