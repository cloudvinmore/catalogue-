'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Play } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { GstHealthCard } from '@/components/gst-health-card';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { runSafeAction } from '@/lib/net-action';
import { SESSION_BRAND_LABEL, SESSION_BRANDS, type SessionBrand } from '@/lib/customer-shared';
import type { GstProfile } from '@/lib/gst/types';
import { cn } from '@/lib/utils';
import { refreshCustomerGst, startCustomerSession } from '../actions';

/**
 * Start a new visit from the page header: a small dialog picks the catalogue for it (their last one is pre-selected). It stays
 * locked until the session is closed.
 */
export function StartVisitButton({
  customerId,
  defaultBrand,
  next,
  attendingName,
  className,
}: {
  customerId: string;
  defaultBrand: string;
  next?: string;
  /** Someone else this person is attending: starting here switches the session. */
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
      if (res.ok) router.push(res.data.redirect);
      else setError(res.error);
    });

  return (
    <>
      <Button aria-haspopup="dialog" className={className} onClick={() => setOpen(true)}>
        <Play aria-hidden /> Start session
      </Button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Start a new visit"
        note="Choose the catalogue to show."
        size="sm"
        busy={pending}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={begin}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />} Start session
            </Button>
          </DialogActions>
        }
      >
        <div className="flex flex-col gap-3">
          {attendingName ? (
            <p role="status" className="rounded-card border border-accent/35 bg-accent/[0.08] px-3 py-2.5 text-sm text-ink">
              You are attending <span className="font-semibold">{attendingName}</span>. Starting here switches your session.
            </p>
          ) : null}
          <div role="radiogroup" aria-label="Catalogue to show" className="grid grid-cols-2 gap-2">
            {SESSION_BRANDS.map((b) => (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={brand === b}
                onClick={() => setBrand(b)}
                className={cn(
                  'press-sm min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors',
                  brand === b ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
                )}
              >
                {SESSION_BRAND_LABEL[b]}
              </button>
            ))}
          </div>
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
