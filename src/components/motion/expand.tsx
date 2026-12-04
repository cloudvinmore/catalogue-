'use client';

import { AnimatePresence, m } from 'motion/react';
import { EASE_ARCH, SETTLE } from './presets';

/**
 * Opens and closes a section in place (manager cards, staff rows): height + opacity, no bounce, softer on the way out.
 * Nothing animates on first render, and MotionConfig reducedMotion="user" turns it into an instant swap.
 */
export function Expand({ open, children, className }: { open: boolean; children: React.ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <m.div
          key="expand"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1, transition: SETTLE }}
          exit={{ height: 0, opacity: 0, transition: { duration: 0.2, ease: EASE_ARCH } }}
          style={{ overflow: 'hidden' }}
          className={className}
        >
          {children}
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}
