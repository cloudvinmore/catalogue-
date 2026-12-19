'use client';

import { m } from 'motion/react';
import { Check, X } from 'lucide-react';
import { EASE_ARCH } from '@/components/motion/presets';
import { progressSteps, type ComplaintDecision, type ComplaintStatus } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';

const WORD = { done: 'done', current: 'in progress', upcoming: 'not started', rejected: 'not approved' };

/**
 * Where a complaint stands, in the same five stages for staff and dealers. One track runs behind the dots: a rail and a fill
 * that grows to the last reached stage (`initial={false}`: a page opened later shows it full, a live refresh animates it).
 * The current dot breathes. Below 420px only the current stage is named, under the track, with "Step 3 of 5"; from 420px
 * every label shows. All labels stay in the DOM for screen readers.
 */
export function ProgressStepper({ status, decision }: { status: ComplaintStatus; decision: ComplaintDecision | null }) {
  const steps = progressSteps(status, decision);
  const n = steps.length;
  let reached = 0;
  steps.forEach((s, i) => {
    if (s.state !== 'upcoming') reached = i;
  });
  const here = Math.max(0, steps.findIndex((s) => s.state === 'current' || s.state === 'rejected'));
  const focus = steps.some((s) => s.state === 'current' || s.state === 'rejected') ? here : n - 1;
  // Dots sit at the middle of n equal columns, so the track runs from the first dot to the last.
  const inset = `calc(100% / ${2 * n})`;
  return (
    <section aria-label="Progress" className="rounded-card border border-line bg-surface px-3 py-4 shadow-contact sm:px-4">
      <div className="relative">
        <span aria-hidden className="absolute top-3.5 h-px -translate-y-1/2 bg-line-strong" style={{ left: inset, right: inset }}>
          <m.span className="block size-full origin-left bg-primary" initial={false} animate={{ scaleX: n > 1 ? reached / (n - 1) : 1 }} transition={{ duration: 0.42, ease: EASE_ARCH }} />
        </span>
        <ol className="relative grid auto-cols-fr grid-flow-col">
          {steps.map((s, i) => (
            <li key={s.key} aria-current={s.state === 'current' ? 'step' : undefined} className="flex min-w-0 flex-col items-center gap-2 text-center">
              <span
                aria-hidden
                className={cn(
                  'relative grid size-7 place-items-center rounded-full border text-[11px] font-bold tabular-nums transition-colors duration-300',
                  s.state === 'done' && 'border-primary bg-primary text-on-primary',
                  s.state === 'current' && 'animate-[breathe_2.4s_ease-in-out_infinite] border-primary bg-surface text-primary motion-reduce:animate-none',
                  s.state === 'upcoming' && 'border-line-strong bg-surface text-muted',
                  s.state === 'rejected' && 'border-danger bg-danger text-on-primary',
                )}
              >
                {s.state === 'done' ? <Check className="size-3.5" /> : s.state === 'rejected' ? <X className="size-3.5" /> : i + 1}
              </span>
              <span className={cn('sr-only max-w-full text-xs leading-tight whitespace-nowrap min-[420px]:not-sr-only', s.state === 'current' ? 'font-bold text-ink' : s.state === 'rejected' ? 'font-bold text-danger' : s.state === 'upcoming' ? 'font-medium text-muted' : 'font-medium text-ink-2')}>
                {s.label}
                <span className="sr-only">, {WORD[s.state]}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
      <p aria-hidden className="mt-3 text-center text-sm min-[420px]:hidden">
        <span className={cn('font-bold', steps[focus].state === 'rejected' ? 'text-danger' : 'text-ink')}>{steps[focus].label}</span>
        <span className="text-muted"> · Step {focus + 1} of {n}</span>
      </p>
    </section>
  );
}
