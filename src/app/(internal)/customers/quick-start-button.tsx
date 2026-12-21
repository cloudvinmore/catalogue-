'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { clearShortlist } from '@/lib/shortlist-storage';
import type { SessionBrand } from '@/lib/customer-shared';
import { startCustomerSession } from './actions';

/**
 * One tap from a list row to a showroom visit, in the customer's last catalogue. While another customer is in session it asks
 * first (a list is easy to mis-tap), and the other customer's shortlist never carries over to the new one.
 */
export function QuickStartButton({ customerId, name, attendingName, next, brand }: { customerId: string; name: string; /** The customer this device is with now, if any. */ attendingName?: string; next?: string; /** Their usual catalogue, when the server cannot read it until the visit exists. */ brand?: SessionBrand }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  function begin() {
    start(async () => {
      const res = await startCustomerSession(customerId, brand, { next }).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
      setConfirming(false);
      if (!res.ok) return showFlash(res.error);
      if (attendingName) clearShortlist();
      router.push(res.data.redirect);
    });
  }

  return (
    <>
      <Button type="button" size="sm" className="relative z-10 h-11 min-w-[4.5rem] px-4" disabled={pending} aria-label={`Start session with ${name}`} onClick={() => (attendingName ? setConfirming(true) : begin())}>
        {pending && !confirming ? <Loader2 className="animate-spin" aria-hidden /> : 'Start'}
      </Button>
      {attendingName ? (
        <FloatingDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          title="Start a new session?"
          size="sm"
          busy={pending}
          focusSelector={null}
          footer={
            <DialogActions>
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={pending}>
                Stay with {attendingName}
              </Button>
              <Button onClick={begin} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Start with {name}
              </Button>
            </DialogActions>
          }
        >
          <p className="text-sm text-ink">
            This closes your session with {attendingName} without saving a follow-up or their shortlist. To keep those, close that session first.
          </p>
        </FloatingDialog>
      ) : null}
    </>
  );
}
