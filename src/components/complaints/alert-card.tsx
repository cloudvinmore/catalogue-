import Link from '@/components/app-link';
import { ArrowRight, Phone } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import type { QueueRow } from '@/lib/complaints/queue';
import { complaintAgo, telHref } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What Home has to say: inspected complaints wait for an approver; new ones for the salesperson (or anyone, if unassigned). */
export function complaintAlert(rows: QueueRow[] | null, approver: boolean) {
  const all = rows ?? [];
  const approvals = approver ? all.filter((r) => r.status === 'INSPECTED') : [];
  const attention = all.filter((r) => (r.status === 'REGISTERED' || r.status === 'AWAITING_INSPECTION') && (r.mine || (approver && r.unassigned)));
  return approvals.length || attention.length ? { approvals, attention } : null;
}

/** The large card at the top of Home: the count, up to three complaints with Call and Open, and the way to all of them. */
export function ComplaintAlertCard({ alert, className }: { alert: NonNullable<ReturnType<typeof complaintAlert>>; className?: string }) {
  const { approvals, attention } = alert;
  const attentionText = `${count(attention.length, 'dealer complaint needs', 'dealer complaints need')} your attention`;
  const headline = approvals.length ? `${count(approvals.length, 'inspected complaint', 'inspected complaints')} waiting for approval` : attentionText;
  const items = [...approvals, ...attention].slice(0, 3);
  return (
    <section aria-labelledby="cmp-alert-h" className={cn('reveal flex flex-col gap-3 rounded-panel border-2 border-primary bg-surface p-4 shadow-lift sm:p-5', className)}>
      <div>
        <h2 id="cmp-alert-h" className="font-display text-[28px] leading-[1.08] font-semibold tracking-[-0.01em] text-balance lining-nums md:text-[36px]">
          {headline}
        </h2>
        {approvals.length && attention.length ? <p className="mt-1 text-sm text-ink-2">Also, {attentionText.toLowerCase()}.</p> : null}
      </div>
      <ul className="grid gap-2.5 lg:grid-cols-3">
        {items.map((r) => {
          const decide = r.status === 'INSPECTED';
          return (
            <li key={r.id} className="flex min-w-0 flex-col gap-3 rounded-field bg-tint p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold">{r.firm}</p>
                <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-ink-2 tabular-nums">
                  <span translate="no">{r.token_no}</span>
                  <span>{complaintAgo(r.created_at)}</span>
                </p>
                <p className="mt-1 truncate text-sm">{r.item ?? 'General complaint'}</p>
              </div>
              <div className="flex gap-2">
                {r.contact_mobile ? (
                  <a href={telHref(r.contact_mobile)} aria-label={`Call ${r.contact_name ?? r.firm}`} className={cn(buttonVariants({ variant: 'outline' }), 'min-w-0 flex-1 gap-1.5 px-2 text-[13px]')}>
                    <Phone aria-hidden /> Call dealer
                  </a>
                ) : null}
                <Link href={`/complaints/${r.id}`} aria-label={`${decide ? 'Open and decide' : 'Open and inspect'} ${r.token_no}`} className={cn(buttonVariants(), 'min-w-0 flex-1 gap-1.5 px-2 text-[13px]')}>
                  {decide ? 'Open & decide' : 'Open & inspect'} <ArrowRight aria-hidden />
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
      <Link href="/complaints" className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-primary underline-offset-4 hover:underline">
        Open all complaints <ArrowRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}
