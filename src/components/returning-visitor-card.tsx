'use client';

import Link from '@/components/app-link';
import { Loader2, Repeat2 } from 'lucide-react';
import { HealthBadge, SegmentBadge } from '@/components/customer-badges';
import { Button, buttonVariants } from '@/components/ui/button';
import { VisitLockNotice } from '@/components/visit-lock';
import { cn } from '@/lib/utils';
import { SESSION_BRAND_LABEL, type CustomerMatch, type SessionBrand } from '@/lib/customer-shared';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** "Returning visitor": shown the moment a GSTIN or mobile matches. The one-tap button opens a new visit, no new profile. */
export function ReturningVisitorCard({ match, onStart, starting, error, next }: { match: CustomerMatch; onStart: () => void; starting: boolean; error?: string | null; next?: string }) {
  const regular = match.visit_count >= 3;
  return (
    <section aria-label="Returning visitor" className="rounded-card border border-line-strong bg-surface p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-tint text-primary">
          <Repeat2 className="size-4" strokeWidth={1.7} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="micro text-muted">Returning visitor, matched by {match.matchedBy === 'gstin' ? 'GSTIN' : 'mobile number'}</p>
          <h2 className="mt-1 font-display text-[26px] leading-tight font-medium tracking-[-0.01em] text-ink break-words">{match.business_name || match.full_name}</h2>
          {match.business_name ? (
            <p className="mt-0.5 text-sm text-muted tabular-nums">
              {match.full_name}, {match.mobile_number}
            </p>
          ) : (
            <p className="mt-0.5 text-sm text-muted tabular-nums">{match.mobile_number}</p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <SegmentBadge segment={match.segment} />
            {match.segment === 'B2B_REGISTERED' || match.gstin ? <HealthBadge status={match.gst_health_status} /> : null}
            <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-ink-2">Shows {SESSION_BRAND_LABEL[match.default_brand_view as SessionBrand] ?? 'All brands'}</span>
          </div>
        </div>
      </div>

      {match.own ? (
      <dl className="mt-5 grid grid-cols-3 gap-2.5 text-center">
        <div className="min-w-0 rounded-panel border border-line bg-tint/45 px-2.5 py-3">
          <dt className="micro text-muted">Visits</dt>
          <dd className="mt-1 text-xl font-semibold text-ink tabular-nums">{match.visit_count}</dd>
          {regular ? <p className="mt-0.5 text-[11px] font-medium text-accent-strong">Regular</p> : null}
        </div>
        <div className="min-w-0 rounded-panel border border-line bg-tint/45 px-2.5 py-3">
          <dt className="micro text-muted">Last visit</dt>
          <dd className="mt-1.5 text-sm font-semibold text-ink tabular-nums">{fmtDate(match.last_visited_at)}</dd>
        </div>
        <div className="min-w-0 rounded-panel border border-line bg-tint/45 px-2.5 py-3">
          <dt className="micro text-muted">Drafts / PIs</dt>
          <dd className="mt-1 text-xl font-semibold text-ink tabular-nums">{match.draft_count}</dd>
        </div>
      </dl>
      ) : (
        <p className="mt-4 text-sm text-muted">Already a customer of INDFURN. Start a session to attend them.</p>
      )}

      {match.interested_categories.length || match.interested_products.length ? (
        <div className="mt-5 border-t border-line pt-4 text-sm">
          <p className="micro mb-2 text-muted">Looked at before</p>
          <div className="flex flex-wrap gap-1.5">
            {match.interested_categories.map((c) => (
              <span key={c} className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink-2">
                {c}
              </span>
            ))}
            {match.interested_products.map((p) => (
              <span key={p.id} className="rounded-full bg-tint px-3 py-1 text-xs font-medium text-ink">
                {p.name}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {match.lock ? <VisitLockNotice lock={match.lock} className="mt-5" /> : null}
      <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
        <Button size="lg" className="flex-1" onClick={onStart} disabled={starting || Boolean(match.lock)}>
          {starting ? <Loader2 className="animate-spin" /> : null} Start session
        </Button>
        {match.own ? (
          <Link href={next ? `/customers/${match.id}?next=${encodeURIComponent(next)}` : `/customers/${match.id}`} className={cn(buttonVariants({ variant: 'outline', size: 'lg' }), 'shrink-0')}>
            View history
          </Link>
        ) : null}
      </div>
    </section>
  );
}
