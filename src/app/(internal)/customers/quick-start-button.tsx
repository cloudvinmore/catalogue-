'use client';

import { OFFLINE_ERROR } from '@/lib/net-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { clearShortlist } from '@/lib/shortlist-storage';
import type { SessionBrand } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { startCustomerSession } from './actions';

/**
 * One tap from the customer list to a visit, in the customer's last catalogue. While another customer is in session it asks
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
  variant?: 'default' | 'outline';
  className?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const label = quote ? 'New quotation' : 'Start visit';

  function begin() {
    start(async () => {
      const res = await startCustomerSession(customerId, brand, { next: quote ? '/catalogue' : next }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      setConfirming(false);
      if (!res.ok) return showFlash(res.error);
      if (attendingName) clearShortlist();
      if (quote) showFlash(`Visit started. Add products for ${name}.`);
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
        aria-label={quote ? `New quotation for ${name}` : `Start visit with ${name}`}
        onClick={() => (attendingName ? setConfirming(true) : begin())}
      >
        {pending && !confirming ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {label}
      </Button>
      {attendingName ? (
        <FloatingDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          title="Start a new visit?"
          size="sm"
          busy={pending}
          focusSelector={null}
          footer={
            <DialogActions>
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
                Continue current visit
              </Button>
              <Button onClick={begin} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Start new visit
              </Button>
            </DialogActions>
          }
        >
          <p className="text-[15px] leading-relaxed text-ink">
            Starting a visit with {name} closes your visit with {attendingName}. Their shortlist and any follow-up will not be saved.
          </p>
        </FloatingDialog>
      ) : null}
    </>
  );
}
