import { Check, X } from 'lucide-react';
import { progressSteps, type ComplaintDecision, type ComplaintStatus } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

const WORD = { done: 'done', current: 'in progress', upcoming: 'not started', rejected: 'not approved' };

/** Where a complaint stands, left to right, in the same five stages for staff and dealers. The full status wording is in the page header's pill. */
export function ProgressStepper({ status, decision }: { status: ComplaintStatus; decision: ComplaintDecision | null }) {
  const steps = progressSteps(status, decision);
  return (
    <section aria-label="Progress" className="rounded-card border border-line bg-surface px-0.5 py-4 shadow-contact sm:px-4">
      <ol className="grid auto-cols-fr grid-flow-col">
        {steps.map((s, i) => {
          const reached = s.state !== 'upcoming';
          return (
            <li key={s.key} aria-current={s.state === 'current' ? 'step' : undefined} className="relative flex min-w-0 flex-col items-center gap-2 text-center">
              {/* The line from the previous dot to this one. */}
              {i > 0 ? <span aria-hidden className={cn('absolute top-3.5 right-[calc(50%+18px)] left-[calc(-50%+18px)] h-px', reached ? 'bg-primary' : 'bg-line-strong')} /> : null}
              <span
                aria-hidden
                className={cn(
                  'grid size-7 place-items-center rounded-full border text-[11px] font-bold tabular-nums',
                  s.state === 'done' && 'border-primary bg-primary text-on-primary',
                  s.state === 'current' && 'border-primary bg-surface text-primary ring-4 ring-primary/10',
                  s.state === 'upcoming' && 'border-line-strong bg-surface text-muted',
                  s.state === 'rejected' && 'border-danger bg-danger text-on-primary',
                )}
              >
                {s.state === 'done' ? <Check className="size-3.5" /> : s.state === 'rejected' ? <X className="size-3.5" /> : i + 1}
              </span>
              <span className={cn('max-w-full text-[9.5px] leading-tight tracking-[-0.02em] break-words min-[375px]:text-[10px] min-[420px]:text-[11px] min-[420px]:tracking-normal sm:px-0.5 sm:text-xs', s.state === 'current' ? 'font-bold text-ink' : s.state === 'rejected' ? 'font-bold text-danger' : s.state === 'upcoming' ? 'font-medium text-muted' : 'font-medium text-ink-2')}>
                {s.label}
                <span className="sr-only">, {WORD[s.state]}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
