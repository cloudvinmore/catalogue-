import Link from 'next/link';
import { ArrowRight, Boxes, IdCard, ImageIcon, Inbox } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { buttonVariants } from '@/components/ui/button';
import { pendingSummary, type PendingCounts } from '@/lib/pending-shared';
import { cn } from '@/lib/utils';

/** Below the hero whenever something is waiting for this person: an unmistakable Request Pending alert + one tap to the queue. */
export function PendingBanner({ counts, pingsHref }: { counts: PendingCounts; pingsHref: string }) {
  if (!counts.total) return null;
  // Only stock pings (Warehouse has no Pending page): the alert goes straight to them.
  const onlyPings = counts.total === counts.stockPings;
  return (
    <section
      aria-labelledby="pending-h"
      className="flex flex-col gap-3 rounded-card border border-primary/35 bg-gold-soft/70 p-4 shadow-contact sm:flex-row sm:items-center sm:gap-4"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Inbox className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="micro text-primary">{onlyPings ? 'Stock Pings' : 'Request Pending'}</p>
          <h2 id="pending-h" className="mt-0.5 flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
            <span>{onlyPings ? 'Waiting on Warehouse' : 'Pending Verification'}</span>
            <CountBadge n={counts.total} className="h-7 min-w-7 px-2 text-[15px]" />
          </h2>
          <p className="mt-0.5 text-[13px] text-pretty text-ink-2">{pendingSummary(counts).join(' · ')}</p>
        </div>
      </div>
      <Link href={onlyPings ? pingsHref : counts.discountApprovals ? '/pending?tab=discounts' : '/pending'} className={cn(buttonVariants(), 'sm:shrink-0')}>
        {onlyPings ? 'Reply' : counts.discountApprovals ? 'Review now' : 'Review & Upload'} <ArrowRight aria-hidden />
      </Link>
    </section>
  );
}

/** Graphics & Digital Marketing: their four jobs, two by two on a phone. */
export function GraphicsCards({ waiting }: { waiting: number }) {
  const jobs = [
    { href: '/pending', label: 'Pending Queue', note: waiting ? `${waiting} waiting` : 'Nothing waiting', icon: Inbox },
    { href: '/admin/products', label: 'Product Photos & Details', note: 'Photos, details, new drafts', icon: Boxes },
    { href: '/admin/products/banners', label: 'Hero Banners', note: 'Photos and videos on Home', icon: ImageIcon },
    { href: '/admin/staff-media', label: 'Staff Photos & IDs', note: 'Portraits, cards, new staff', icon: IdCard },
  ];
  return (
    <nav aria-label="Graphics jobs" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
      {jobs.map(({ href, label, note, icon: Icon }, i) => (
        <Link
          key={href}
          href={href}
          className={cn(
            'press flex min-h-28 min-w-0 flex-col justify-between gap-3 rounded-card border p-3.5 transition-colors',
            i === 0 ? 'border-primary bg-primary text-on-primary hover:bg-primary-hover' : 'border-line bg-surface text-ink hover:bg-tint',
          )}
        >
          <span className="flex items-start justify-between gap-2">
            <Icon className="size-5 shrink-0" strokeWidth={1.7} aria-hidden />
            {href === '/pending' ? <CountBadge n={waiting} className="h-6 min-w-6 text-[13px]" /> : null}
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] leading-snug font-semibold text-balance">{label}</span>
            <span className={cn('mt-0.5 block text-xs', i === 0 ? 'text-on-primary/80' : 'text-muted')}>{note}</span>
          </span>
        </Link>
      ))}
    </nav>
  );
}

/** Accounts and the owner: offline advances waiting for verification, with one tap to the list. Renders nothing when none wait. */
export function PaymentsToVerifyBanner({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <section aria-labelledby="pay-verify-h" className="flex flex-col gap-3 rounded-card border border-primary/35 bg-gold-soft/70 p-4 shadow-contact sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <p className="micro text-primary">Accounts</p>
        <h2 id="pay-verify-h" className="mt-0.5 flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
          <span>
            {count} {count === 1 ? 'payment' : 'payments'} waiting for Accounts verification
          </span>
          <CountBadge n={count} className="h-7 min-w-7 px-2 text-[15px]" />
        </h2>
        <p className="mt-0.5 text-[13px] text-pretty text-ink-2">Verify an advance and its PI goes to the warehouse at once.</p>
      </div>
      <Link href="/orders?group=verify" className={cn(buttonVariants(), 'sm:shrink-0')}>
        Verify Payments <ArrowRight aria-hidden />
      </Link>
    </section>
  );
}
