'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Play } from 'lucide-react';
import { GstHealthCard } from '@/components/gst-health-card';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { isMrpOnlySegment, SESSION_BRAND_LABEL, SESSION_BRANDS, type Segment, type SessionBrand } from '@/lib/customer-shared';
import type { GstProfile } from '@/lib/gst/types';
import { cn } from '@/lib/utils';
import { refreshCustomerGst, startCustomerSession } from '../actions';

/** Start a new visit: dealers pick the brand (their last one is pre-selected); retail and architects always see everything. */
export function StartVisitButton({ customerId, defaultBrand, segment, next }: { customerId: string; defaultBrand: string; segment: Segment; next?: string }) {
  const router = useRouter();
  const split = !isMrpOnlySegment(segment);
  const [brand, setBrand] = useState<SessionBrand>(split && SESSION_BRANDS.includes(defaultBrand as SessionBrand) ? (defaultBrand as SessionBrand) : 'BOTH');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6">
      <h2 className="font-display text-xl leading-tight font-bold tracking-[-0.02em]">Start a new visit</h2>
      {split ? (
      <div role="radiogroup" aria-label="Brand to show" className="grid grid-cols-3 gap-2">
        {SESSION_BRANDS.map((b) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={brand === b}
            onClick={() => setBrand(b)}
            className={cn(
              'min-h-10 rounded-full border px-3 py-2 text-xs font-semibold transition-colors sm:text-sm',
              brand === b ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink hover:border-primary/50 hover:bg-tint/40',
            )}
          >
            {SESSION_BRAND_LABEL[b]}
          </button>
        ))}
      </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        disabled={pending}
        className="self-start"
        onClick={() =>
          start(async () => {
            const res = await startCustomerSession(customerId, brand, { next });
            if (res.ok) router.push(res.data.redirect);
            else setError(res.error);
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
