'use client';

import { useState, useTransition } from 'react';
import { Loader2, Play } from 'lucide-react';
import { GstHealthCard } from '@/components/gst-health-card';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SESSION_BRAND_LABEL, SESSION_BRANDS, type SessionBrand } from '@/lib/customer-shared';
import type { GstProfile } from '@/lib/gst/types';
import { cn } from '@/lib/utils';
import { refreshCustomerGst, startCustomerSession } from '../actions';

/** Start a new visit for this customer: pick the brand (their last one is pre-selected), one tap. */
export function StartVisitButton({ customerId, defaultBrand }: { customerId: string; defaultBrand: string }) {
  const [brand, setBrand] = useState<SessionBrand>(SESSION_BRANDS.includes(defaultBrand as SessionBrand) ? (defaultBrand as SessionBrand) : 'BOTH');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-primary bg-surface p-4">
      <p className="font-semibold">Start a new visit</p>
      <div role="radiogroup" aria-label="Brand to show" className="grid grid-cols-3 gap-2">
        {SESSION_BRANDS.map((b) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={brand === b}
            onClick={() => setBrand(b)}
            className={cn('rounded-xl border px-2 py-2.5 text-sm font-semibold', brand === b ? 'border-primary bg-primary text-on-primary' : 'border-line-strong hover:border-primary')}
          >
            {SESSION_BRAND_LABEL[b]}
          </button>
        ))}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        size="lg"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await startCustomerSession(customerId, brand);
            if (res && !res.ok) setError(res.error);
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <Play />} Start new visit session
      </Button>
    </div>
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
            const res = await refreshCustomerGst(customerId);
            if (!res.ok) setError(res.error);
          })
        }
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}
