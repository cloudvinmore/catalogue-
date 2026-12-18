'use client';

import { AnimatePresence, m } from 'motion/react';

/**
 * Swaps one icon for another in place (Copy -> Check, Bag -> Check): the old one shrinks and blurs out while the new one grows
 * in from 25% and comes into focus. Spring with no bounce, 300ms. `swapKey` names the state; the box keeps the icon's size so
 * the label beside it never moves. Under reduced motion it is a plain crossfade (MotionConfig).
 */
export function IconSwap({ swapKey, children, className = 'size-4', duration = 0.3 }: { swapKey: string; children: React.ReactNode; className?: string; duration?: number }) {
  return (
    <span className={`relative inline-grid shrink-0 place-items-center ${className}`} aria-hidden>
      <AnimatePresence initial={false} mode="popLayout">
        <m.span
          key={swapKey}
          initial={{ opacity: 0, scale: 0.25, filter: 'blur(4px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.25, filter: 'blur(4px)' }}
          transition={{ type: 'spring', duration, bounce: 0 }}
          className="col-start-1 row-start-1 inline-flex [&_svg]:size-full"
          style={{ width: '100%', height: '100%' }}
        >
          {children}
        </m.span>
      </AnimatePresence>
    </span>
  );
}
