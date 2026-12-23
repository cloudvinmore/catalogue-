'use client';

import { OFFLINE_ERROR } from '@/lib/net-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Plus } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { clearShortlist } from '@/lib/shortlist-storage';
import type { SessionBrand } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { startCustomerSession } from './actions';

/**
 * One tap from the customer list to attending them, in the customer's last catalogue. While another customer is attended it asks
 * first (a list is easy to mis-tap), and the other customer's shortlist never carries over to the new one. `quote` is the same
 * visit opened for a new quotation: products are added from the catalogue, so it says so there.
 */
export function QuickStartButton({
  customerId,
  name,
  attendingName,
  next,
  brand,
  quote = false,
  quoteLabel,
  variant = 'default',
  className,
}: {
  customerId: string;
  name: string;
  /** The customer this device is with now, if any. */
  attendingName?: string;
  next?: string;
  /** Their usual catalogue, when the server cannot read it until the visit exists. */
  brand?: SessionBrand;
  quote?: boolean;
  /** "Add product" on a draft they already have. */
  quoteLabel?: string;
  variant?: 'default' | 'outline';
  className?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const label = quote ? (quoteLabel ?? 'New quotation') : 'Attend';

  function begin() {
    start(async () => {
      const res = await startCustomerSession(customerId, brand, { next: quote ? '/catalogue' : next }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      setConfirming(false);
      if (!res.ok) return showFlash(res.error);
      if (attendingName) clearShortlist();
      showFlash(quote ? `Now attending ${name}. Add products to the quotation.` : `Now attending ${name}`);
      router.push(res.data.redirect);
    });
  }

  return (
    <>
      <Button
        type="button"
        variant={variant}
        className={cn('relative z-10 px-4', className)}
        disabled={pending}
        aria-label={`${label} ${quote ? 'for ' : ''}${name}`}
        onClick={() => (attendingName ? setConfirming(true) : begin())}
      >
        {pending && !confirming ? <Loader2 className="animate-spin" aria-hidden /> : quoteLabel ? <Plus aria-hidden /> : null}
        {label}
      </Button>
      {attendingName ? (
        <FloatingDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          title="Switch customer?"
          size="sm"
          busy={pending}
          focusSelector={null}
          footer={
            <DialogActions>
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
                Stay
              </Button>
              <Button onClick={begin} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Switch
              </Button>
            </DialogActions>
          }
        >
          <p className="text-[15px] leading-relaxed text-ink">
            This ends your current work with {attendingName} and begins with {name}. Their shortlist and any follow-up will not be saved.
          </p>
        </FloatingDialog>
      ) : null}
    </>
  );
}
