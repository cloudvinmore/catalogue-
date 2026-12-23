import { ChevronRight } from 'lucide-react';
import Link from '@/components/app-link';
import type { PendingCounts } from '@/lib/pending-shared';

const JOBS: { key: keyof PendingCounts; href: string; one: string; more: string; note: string }[] = [
  { key: 'productApprovals', href: '/pending?tab=approvals', one: 'Product to approve', more: 'Products to approve', note: 'New products and changes' },
  { key: 'myChangesRequested', href: '/pending?tab=mine', one: 'Sent back to you', more: 'Sent back to you', note: 'Read the note, then send it again' },
  { key: 'productsNeedMedia', href: '/pending?tab=photos', one: 'New product without a photo', more: 'New products without a photo', note: 'Hidden until a photo is added' },
  { key: 'dealerLogos', href: '/admin/staff-media?tab=logos', one: 'Dealer logo', more: 'Dealer logos', note: 'Shown on the dealer’s own app' },
  { key: 'staffNeedPhoto', href: '/admin/staff-media', one: 'Staff ID photo', more: 'Staff ID photos', note: 'For the printed ID card' },
  { key: 'productsNeedDetails', href: '/pending?tab=details', one: 'Product to complete', more: 'Products to complete', note: 'Photos, minimum order, packing' },
];

/** The media team's work, straight under the search on Home: one line per job that has something in it. */
export function MediaWork({ counts }: { counts: PendingCounts }) {
  const jobs = JOBS.filter((j) => counts[j.key] > 0);
  return (
    <section aria-labelledby="work-h" className="overflow-hidden rounded-panel border border-line bg-surface shadow-contact">
      <h2 id="work-h" className="px-5 pt-4 pb-2 text-lg leading-snug font-semibold text-ink sm:px-6">
        {jobs.length ? 'Your work' : 'You are up to date'}
      </h2>
      {jobs.length ? (
        <ul className="divide-y divide-line">
          {jobs.map((j) => (
            <li key={j.key}>
              <Link
                href={j.href}
                className="flex min-h-14 min-w-0 items-center gap-4 px-5 py-2 transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-6"
              >
                <span className="w-9 shrink-0 text-right text-xl leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums">{counts[j.key]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug font-medium text-ink">{counts[j.key] === 1 ? j.one : j.more}</span>
                  <span className="block text-[13px] leading-snug text-muted">{j.note}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-4 text-sm text-muted sm:px-6">Photos, details and new products you need to add will show here.</p>
      )}
    </section>
  );
}
