'use client';

import { useId, useLayoutEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { EASE_ARCH } from '@/components/motion/presets';
import { cn } from '@/lib/utils';

/**
 * A card whose body folds away on phones. The header is one 44px+ button (title, optional tag, and summary lines that stand in
 * for the body while it is folded: open, they would say everything twice). Below 768px it starts closed, from 768px it starts open.
 *
 * Hydration: the server and the first client render both draw the card OPEN, so the two always match. Right after hydration
 * (a layout effect, before the first paint) a phone folds it with no animation; the body is a plain `hidden` block until then, so
 * nothing slides on load. Only taps animate (height + opacity, 220ms). The children are server-rendered and passed in.
 */
export function CollapsibleCard({
  title,
  tag,
  summary,
  defaultOpen,
  children,
  className,
}: {
  title: string;
  /** Small pill beside the title, e.g. "Internal only". */
  tag?: React.ReactNode;
  /** Short lines shown only while the card is folded. */
  summary?: React.ReactNode;
  /** Forces the starting state on every screen size. */
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen ?? true);
  const [settled, setSettled] = useState(false);
  const bodyId = useId();

  useLayoutEffect(() => {
    if (defaultOpen === undefined && !window.matchMedia('(min-width: 768px)').matches) setOpen(false);
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [defaultOpen]);

  return (
    <section aria-label={title} className={cn('rounded-card border border-line bg-surface shadow-contact', className)}>
      <h2 className="text-xl font-bold tracking-[-0.02em]">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className="press-sm flex min-h-11 w-full items-start gap-3 rounded-card p-4 text-left sm:p-5"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <span>{title}</span>
              {tag}
            </span>
            {summary && !open ? <span className="flex flex-col gap-0.5 font-sans text-sm leading-snug font-normal tracking-normal text-ink-2">{summary}</span> : null}
          </span>
          <ChevronDown className={cn('mt-1.5 size-5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
        </button>
      </h2>
      {settled ? (
        <AnimatePresence initial={false}>
          {open ? (
            <m.div
              key="body"
              id={bodyId}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1, transition: { duration: 0.22, ease: EASE_ARCH } }}
              exit={{ height: 0, opacity: 0, transition: { duration: 0.2, ease: EASE_ARCH } }}
              style={{ overflow: 'hidden' }}
            >
              <div className="flex flex-col gap-4 px-4 pb-4 sm:px-5 sm:pb-5">{children}</div>
            </m.div>
          ) : null}
        </AnimatePresence>
      ) : (
        <div id={bodyId} hidden={!open}>
          <div className="flex flex-col gap-4 px-4 pb-4 sm:px-5 sm:pb-5">{children}</div>
        </div>
      )}
    </section>
  );
}
