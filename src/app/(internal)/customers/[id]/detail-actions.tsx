'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { CatalogueChoice } from '@/components/catalogue-choice';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { GstHealthCard } from '@/components/gst-health-card';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { runSafeAction } from '@/lib/net-action';
import { SESSION_BRANDS, type SessionBrand } from '@/lib/customer-shared';
import type { GstProfile } from '@/lib/gst/types';
import { refreshCustomerGst, startCustomerSession } from '../actions';

/**
 * Attend this customer from the page header: a small dialog picks the catalogue they will see (their last one is pre-selected),
 * locked until finished. Attending someone else already, it asks first.
 */
export function StartVisitButton({
  customerId,
  name,
  defaultBrand,
  next,
  attendingName,
  className,
}: {
  customerId: string;
  name: string;
  defaultBrand: string;
  next?: string;
  /** Someone else this person is attending: attending here switches to this customer. */
  attendingName?: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [brand, setBrand] = useState<SessionBrand>(SESSION_BRANDS.includes(defaultBrand as SessionBrand) ? (defaultBrand as SessionBrand) : 'BOTH');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const begin = () =>
    start(async () => {
      setError(null);
      const res = await runSafeAction(() => startCustomerSession(customerId, brand, { next }));
      if (!res.ok) return setError(res.error);
      showFlash(`Now attending ${name}`);
      router.push(res.data.redirect);
    });

  return (
    <>
      <Button aria-haspopup="dialog" className={className} onClick={() => setOpen(true)}>
        Attend
      </Button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title={attendingName ? 'Switch customer?' : 'Attend customer'}
        note={name}
        size="sm"
        busy={pending}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={begin}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {attendingName ? 'Switch' : 'Attend'}
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-3">
          {attendingName ? (
            <p className="text-[15px] leading-relaxed text-ink">This ends your current work with {attendingName}. Their shortlist and any follow-up will not be saved.</p>
          ) : null}
          <p className="text-sm font-semibold text-ink">Catalogue to present</p>
          <CatalogueChoice value={brand} onChange={setBrand} disabled={pending} />
          {error ? <Alert tone="error">{error}</Alert> : null}
        </div>
      </FloatingDialog>
    </>
  );
}

/** GST card with a "Refresh GST" action (re-fetches from the provider and updates the customer's rating). */
export function CustomerGst({ customerId, profile, fetchedAt, expired }: { customerId: string; profile: GstProfile; fetchedAt: string; expired: boolean }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <GstHealthCard
        profile={profile}
        cached
        fetchedAt={fetchedAt}
        expired={expired}
        refreshing={pending}
        onRefresh={() =>
          start(async () => {
            setError(null);
            const res = await runSafeAction(() => refreshCustomerGst(customerId));
            if (!res.ok) setError(res.error);
          })
        }
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}
