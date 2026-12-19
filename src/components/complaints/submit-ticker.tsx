'use client';

import { AnimatePresence, m } from 'motion/react';
import { Check } from 'lucide-react';
import { EASE_ARCH } from '@/components/motion/presets';

/**
 * The real steps of a submit, one at a time: a slim progress bar and one line that rolls up when the step changes.
 * Every label is set by the code just before the await it names (no timers, no invented steps). `steps` is the list in
 * order, `index` the one under way (a label may carry a live count, e.g. "Uploading evidence (2/3)…", and the line rolls
 * again as it changes); `done` shows "Sent" with a check. Reduced motion keeps only the fade (MotionConfig).
 */
export function SubmitTicker({ steps, index, done = false, className }: { steps: string[]; index: number; done?: boolean; className?: string }) {
  const last = Math.max(1, steps.length);
  const fill = done ? 1 : Math.min(1, (index + 1) / last);
  const label = done ? 'Sent' : (steps[Math.min(index, steps.length - 1)] ?? '');
  return (
    <div role="status" aria-live="polite" className={className}>
      <div className="h-1 overflow-hidden rounded-full bg-tint">
        <m.div className="h-full origin-left rounded-full bg-primary" initial={false} animate={{ scaleX: fill }} transition={{ duration: 0.32, ease: EASE_ARCH }} />
      </div>
      <div className="relative mt-1.5 h-5 overflow-hidden text-sm font-medium text-ink-2">
        <AnimatePresence mode="wait" initial={false}>
          <m.span
            key={label}
            className="flex items-center gap-1.5"
            initial={{ y: '100%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '-100%', opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE_ARCH }}
          >
            {done ? <Check className="size-4 text-primary" strokeWidth={2.5} aria-hidden /> : null}
            <span className="truncate">{label}</span>
          </m.span>
        </AnimatePresence>
      </div>
    </div>
  );
}

export type Ticker = { steps: string[]; index: number; done?: boolean };
