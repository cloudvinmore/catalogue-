'use client';

import Link from 'next/link';
import { Loader2, Repeat2 } from 'lucide-react';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { Button } from '@/components/ui/button';
import type { CustomerMatch } from '@/lib/customer-shared';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** "Returning visitor": shown the moment a GSTIN or mobile matches. The one-tap button opens a new visit, no new profile. */
export function ReturningVisitorCard({ match, onStart, starting, error }: { match: CustomerMatch; onStart: () => void; starting: boolean; error?: string | null }) {
  const regular = match.visit_count >= 3;
  return (
    <section aria-label="Returning visitor" className="rounded-2xl border border-primary bg-surface p-4 shadow-[0_0_0_3px_color-mix(in_oklab,var(--primary)_8%,transparent)]">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
          <Repeat2 className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">Returning visitor, matched by {match.matchedBy === 'gstin' ? 'GSTIN' : 'mobile number'}</p>
          <h2 className="text-lg leading-tight font-semibold">{match.business_name || match.full_name}</h2>
          {match.business_name ? <p className="text-sm text-muted">{match.full_name}, {match.mobile_number}</p> : <p className="text-sm text-muted">{match.mobile_number}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <SegmentBadge segment={match.segment} />
            {match.segment === 'B2B_REGISTERED' || match.gstin ? <HealthBadge status={match.gst_health_status} /> : null}
          </div>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-paper px-2 py-2.5">
          <dt className="text-xs text-muted">Visits</dt>
          <dd className="text-xl font-semibold tabular-nums">{match.visit_count}</dd>
          {regular ? <p className="text-[11px] font-medium text-accent-strong">Regular</p> : null}
        </div>
        <div className="rounded-xl bg-paper px-2 py-2.5">
          <dt className="text-xs text-muted">Last visit</dt>
          <dd className="text-sm font-semibold">{fmtDate(match.last_visited_at)}</dd>
        </div>
        <div className="rounded-xl bg-paper px-2 py-2.5">
          <dt className="text-xs text-muted">Drafts / PIs</dt>
          <dd className="text-xl font-semibold tabular-nums">{match.draft_count}</dd>
        </div>
      </dl>

      {match.interested_categories.length || match.interested_products.length ? (
        <div className="mt-4 text-sm">
          <p className="mb-1.5 text-muted">Looked at before</p>
          <div className="flex flex-wrap gap-1.5">
            {match.interested_categories.map((c) => (
              <span key={c} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium">{c}</span>
            ))}
            {match.interested_products.map((p) => (
              <span key={p.id} className="rounded-full bg-paper px-2.5 py-0.5 text-xs">{p.name}</span>
            ))}
          </div>
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-3 text-sm text-danger">{error}</p> : null}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button size="lg" className="flex-1" onClick={onStart} disabled={starting}>
          {starting ? <Loader2 className="animate-spin" /> : null} Start new visit session
        </Button>
        <Link
          href={`/customers/${match.id}`}
          className="inline-flex h-12 items-center justify-center rounded-full border border-line-strong px-4 text-sm font-semibold hover:border-primary"
        >
          View history
        </Link>
      </div>
    </section>
  );
}
