import type { Transition } from 'motion/react';

/** The architectural curve from DESIGN.md (`--ease-arch` in globals.css). */
export const EASE_ARCH = [0.22, 1, 0.36, 1] as const;

/** Gliding active indicators (brand switcher, chips, price view, nav): settles without overshoot. */
export const GLIDE: Transition = { type: 'spring', bounce: 0, duration: 0.35 };

/** Drawers, slide-down search and sheets. */
export const SETTLE: Transition = { duration: 0.28, ease: EASE_ARCH };
