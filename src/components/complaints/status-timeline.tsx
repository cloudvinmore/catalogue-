import { Check } from 'lucide-react';
import { COMPLAINT_STATUSES, timelineSteps, type ComplaintDecision, type ComplaintStatus } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

/** The steps a complaint passes through, the current one marked. Shown to the dealer: wording is the dealer's. */
export function StatusTimeline({ status, decision }: { status: ComplaintStatus; decision: ComplaintDecision | null }) {
  const steps = timelineSteps(status, decision);
  const now = COMPLAINT_STATUSES.indexOf(status);
  return (
    <ol aria-label="Progress" className="flex flex-col">
      {steps.map((s, i) => {
        const at = COMPLAINT_STATUSES.indexOf(s.key);
        const done = at < now || (s.key === status && status === 'CLOSED');
        const current = s.key === status && !done;
        return (
          <li key={s.key} aria-current={current ? 'step' : undefined} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span className={cn('grid size-6 shrink-0 place-items-center rounded-full border text-[11px]', done ? 'border-primary bg-primary text-on-primary' : current ? 'border-primary bg-surface text-primary' : 'border-line bg-surface text-muted')}>
                {done ? <Check className="size-3.5" aria-hidden /> : <span aria-hidden className={cn('size-2 rounded-full', current ? 'bg-primary' : 'bg-line-strong')} />}
              </span>
              {i < steps.length - 1 ? <span aria-hidden className={cn('w-px flex-1', done ? 'bg-primary' : 'bg-line')} /> : null}
            </div>
            <p className={cn('pb-4 text-sm', current ? 'font-semibold text-ink' : done ? 'text-ink-2' : 'text-muted')}>{s.label}</p>
          </li>
        );
      })}
    </ol>
  );
}
