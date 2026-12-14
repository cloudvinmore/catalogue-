'use client';

import { Check } from 'lucide-react';
import { CopyButton } from '@/components/copy-button';
import { cn } from '@/lib/utils';

/** The Partner ID as a membership card: the door's double hairline, in brass. */
export function PartnerIdCard({ code }: { code: string }) {
  return (
    <div className="rounded-panel border border-gold/45 p-1.5">
      <div className="flex flex-col items-center gap-2.5 rounded-[calc(var(--radius-panel)-6px)] border border-gold/25 bg-gold-soft/35 px-3 py-4">
        <p className="micro text-gold-ink">Partner ID</p>
        <p className="text-[34px] leading-none font-semibold tracking-[0.06em] text-ink tabular-nums select-all" translate="no">
          {code}
        </p>
        <CopyButton text={code} label="Copy Partner ID" />
      </div>
    </div>
  );
}

const STEPS = [
  { waiting: 'Registration & verification completed', done: 'Registration & verification completed' },
  { waiting: 'Waiting for INDFURN office approval', done: 'Approved by the INDFURN office' },
  { waiting: 'Accept partner agreement & set password', done: 'Accept partner agreement & set password' },
];

/** Where a new partner stands: registered, approved, activated. `current` is the step still open. */
export function Journey({ current }: { current: 2 | 3 }) {
  return (
    <ol aria-label="Your progress" className="flex flex-col text-left">
      {STEPS.map((step, i) => {
        const n = i + 1;
        const state = n < current ? 'done' : n === current ? 'active' : 'next';
        return (
          <li key={step.waiting} aria-current={state === 'active' ? 'step' : undefined} className="relative flex gap-3 pb-4 last:pb-0">
            {n < STEPS.length ? <span aria-hidden className={cn('absolute top-7 bottom-1 left-3 w-px', state === 'done' ? 'bg-ok/40' : 'bg-line')} /> : null}
            <span
              aria-hidden
              className={cn(
                'mt-px grid size-6 shrink-0 place-items-center rounded-full border',
                state === 'done' ? 'border-ok bg-ok text-on-primary' : state === 'active' ? 'border-gold' : 'border-line-strong',
              )}
            >
              {state === 'done' ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
              {state === 'active' ? (
                <span className="relative size-2 rounded-full bg-gold">
                  <span className="pulse-ring absolute inset-0 rounded-full bg-gold" />
                </span>
              ) : null}
            </span>
            <p className={cn('min-w-0 text-sm text-pretty', state === 'active' ? 'font-semibold text-ink' : state === 'done' ? 'text-ink-2' : 'text-muted')}>
              <span className="mr-2 text-xs font-semibold text-muted tabular-nums">0{n}</span>
              {step[state === 'done' ? 'done' : 'waiting']}
              {state === 'done' ? <span className="sr-only"> (done)</span> : null}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Where a registration stands, in one column: the headline, the Partner ID card and the three steps. Shown right after
 * registering (with the seal), on a reload of the invite link, and at the sign-in door while approval is pending.
 */
export function OnboardingStatus({
  code,
  step,
  title,
  note,
  seal,
  headingRef,
  children,
}: {
  code: string;
  step: 2 | 3;
  title: string;
  note: string;
  seal?: React.ReactNode;
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** The next action. */
  children?: React.ReactNode;
}) {
  const later = (ms: number) => ({ '--d': `${ms}ms` }) as React.CSSProperties;
  return (
    <div className="flex flex-col gap-5 text-center">
      {seal}
      <div className="door-in flex flex-col gap-2" style={later(seal ? 320 : 0)}>
        <h1 ref={headingRef} tabIndex={-1} className="font-display text-[32px] leading-tight font-medium text-balance focus:outline-none">
          {title}
        </h1>
        <p className="text-sm text-pretty text-ink-2">{note}</p>
      </div>
      <div className="door-in flex flex-col gap-2.5" style={later(seal ? 440 : 80)}>
        <PartnerIdCard code={code} />
        {step === 2 ? <p className="text-[13px] text-pretty text-muted">Save your Partner ID — you will use it to sign in once approved.</p> : null}
      </div>
      <div className="door-in border-t border-line pt-5" style={later(seal ? 560 : 160)}>
        <Journey current={step} />
      </div>
      {children}
    </div>
  );
}
