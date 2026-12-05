import Link from 'next/link';
import { ArrowRight, Boxes, IdCard, ImageIcon, Inbox } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { buttonVariants } from '@/components/ui/button';
import { pendingSummary, type PendingCounts } from '@/lib/pending-shared';
import { cn } from '@/lib/utils';

/** Below the hero whenever something is waiting for this person: the exact numbers and one tap to the queue. */
export function PendingBanner({ counts }: { counts: PendingCounts }) {
  if (!counts.total) return null;
  return (
    <section aria-labelledby="pending-h" className="flex flex-col gap-3 rounded-card border border-gold/40 bg-gold-soft/50 p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Inbox className="mt-0.5 size-[18px] shrink-0 text-gold-ink" aria-hidden />
        <div className="min-w-0">
          <h2 id="pending-h" className="flex items-center gap-2 text-base font-semibold text-ink">
            Pending Verification
            <CountBadge n={counts.total} className="h-7 min-w-7 px-2 text-[15px]" />
          </h2>
          <p className="mt-0.5 text-[13px] text-pretty text-ink-2">{pendingSummary(counts).join(' · ')}</p>
        </div>
      </div>
      <Link href="/pending" className={cn(buttonVariants(), 'sm:shrink-0')}>
        Open Pending <ArrowRight aria-hidden />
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
