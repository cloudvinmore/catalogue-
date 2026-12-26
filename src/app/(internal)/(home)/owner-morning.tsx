import { ChevronRight } from 'lucide-react';
import { cookies } from 'next/headers';
import Link from '@/components/app-link';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { CARD_ALERT_SEEN } from '@/lib/card-alert-seen';
import type { Viewer } from '@/lib/catalogue';
import { istDay, istDayStart } from '@/lib/ist-date';
import { getPendingCounts } from '@/lib/pending';
import { getDailyPulse } from '@/lib/pulse';
import { getCardScanSummary } from '@/lib/staff-card-scans';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** A head count on the owner's own session: no row and no amount is read. */
async function quotationsToday(): Promise<number | null> {
  const { count, error } = await (await createClient())
    .from('orders_quotes')
    .select('id', { count: 'exact', head: true })
    .gte('quoted_at', istDayStart(istDay()));
  return error ? null : (count ?? 0);
}

/** Whether customers can be told where to pay. A read that fails says nothing rather than raising a false alarm. */
async function bankMissing(): Promise<boolean> {
  const { data, error } = await (await createClient()).from('app_settings').select('value').eq('key', 'company_bank_details').maybeSingle();
  if (error) return false;
  const bank = (data?.value ?? {}) as { account_number?: string; upi_id?: string };
  return !bank.account_number?.trim() && !bank.upi_id?.trim();
}

type Line = { key: string; label: string; text: string; href: string; tone?: 'quiet' | 'warn' };

/**
 * The owner's morning, a panel of its own on Home: what happened today, what waits for an answer, and only when there is one, what to
 * watch and what is still to set up. Owner only (the page checks the role); every read is a count on the owner's own session.
 */
export async function OwnerMorning({ viewer }: { viewer: Viewer }) {
  const [pulse, quotes, counts, scans, noBank, jar] = await Promise.all([
    getDailyPulse(viewer).catch(() => null),
    quotationsToday().catch(() => null),
    getPendingCounts(viewer.profile).catch(() => null),
    getCardScanSummary(),
    bankMissing().catch(() => false),
    cookies(),
  ]);
  const visits = pulse?.visitsToday.total ?? null;
  const waiting = counts?.decisions ?? 0;
  const kinds = counts
    ? [
        counts.dealerApprovals + counts.dealerStaff + counts.dealerSeats ? 'dealers' : '',
        counts.productApprovals + counts.productsNeedPricing + counts.myChangesRequested ? 'products' : '',
        counts.staffToVerify ? 'staff' : '',
        counts.complaints ? 'complaints' : '',
      ].filter(Boolean)
    : [];
  const seen = jar.get(CARD_ALERT_SEEN)?.value;
  const cancelled = scans?.revoked_7d && scans.latest_revoked_at && decodeURIComponent(seen ?? '') !== scans.latest_revoked_at ? scans : null;

  const lines: Line[] = [
    visits === null && quotes === null
      ? { key: 'today', label: 'Today', text: 'Unable to load today’s figures', href: '/admin/scoreboard', tone: 'quiet' }
      : !visits && !quotes
        ? { key: 'today', label: 'Today', text: 'No visits or quotations yet', href: '/admin/scoreboard', tone: 'quiet' }
        : {
            key: 'today',
            label: 'Today',
            text: [visits === null ? '' : many(visits, 'visit', 'visits'), quotes === null ? '' : many(quotes, 'quotation', 'quotations')].filter(Boolean).join(', '),
            href: '/admin/scoreboard',
          },
    waiting
      ? { key: 'waiting', label: 'Waiting', text: `${many(waiting, 'decision', 'decisions')}: ${kinds.join(', ')}`, href: '/pending' }
      : { key: 'waiting', label: 'Waiting', text: 'Nothing needs your decision', href: '/pending', tone: 'quiet' },
    ...(cancelled ? [{ key: 'watch', label: 'Watch', text: 'Cancelled ID card scanned', href: '/admin/employees?scans=cancelled', tone: 'warn' as const }] : []),
    ...(noBank ? [{ key: 'setup', label: 'Set up', text: 'Bank & UPI details missing', href: '/account#company', tone: 'warn' as const }] : []),
  ];

  return (
    <nav aria-label="This morning" className="grid overflow-hidden rounded-panel sm:grid-cols-2">
      {lines.map((l, i) => (
        <Link
          key={l.key}
          href={l.href}
          className={cn(
            'flex min-h-12 min-w-0 items-center gap-2.5 px-5 py-2.5 transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:min-h-14 sm:px-6 xl:px-7',
            i > 0 && 'border-t border-line',
            i === 1 && 'sm:border-t-0',
            i % 2 === 1 && 'sm:border-l',
            // An odd last line takes the whole row instead of leaving a hole beside it.
            i === lines.length - 1 && i % 2 === 0 && 'sm:col-span-2',
          )}
        >
          <span className="w-[52px] shrink-0 text-[13px] text-muted">{l.label}</span>
          <span className={cn('min-w-0 flex-1 text-[15px] leading-snug tabular-nums', l.tone === 'quiet' ? 'text-ink-2' : 'font-medium', l.tone === 'warn' ? 'text-gold-ink' : 'text-ink')}>
            {l.text}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
        </Link>
      ))}
    </nav>
  );
}

export function OwnerMorningSkeleton() {
  return (
    <LoadingRegion label="Loading this morning" className="grid gap-4 px-5 py-4 sm:grid-cols-2 sm:px-6 xl:px-7">
      <Skeleton className="h-5 w-52 rounded-tag" />
      <Skeleton className="h-5 w-60 rounded-tag" />
    </LoadingRegion>
  );
}
