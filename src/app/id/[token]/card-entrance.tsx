'use client';

import { useReducedMotion } from 'motion/react';
import * as m from 'motion/react-m';
import { EASE_ARCH, SETTLE } from '@/components/motion/presets';

/**
 * Entrance wrapper for the public pass:
 *   - `mode="pendulum"` (default for hanging lanyard badge): damped pendulum sway pivoting from `top center` over ~1.1s.
 *   - `mode="settle"`: subtle vertical settle for notices/bars.
 * Reduced motion drops rotation & translation and keeps a soft opacity fade.
 */
export function CardEntrance({ children, mode = 'settle' }: { children: React.ReactNode; mode?: 'pendulum' | 'settle' }) {
  const prefersReduced = useReducedMotion() === true;

  if (prefersReduced) {
    return (
      <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.22, ease: EASE_ARCH }}>
        {children}
      </m.div>
    );
  }

  if (mode === 'pendulum') {
    return (
      <m.div
        initial={{ opacity: 0, y: 8, rotateZ: -3.2 }}
        animate={{ opacity: 1, y: 0, rotateZ: [-3.2, 1.8, -0.8, 0] }}
        transition={{
          opacity: { duration: 0.3, ease: EASE_ARCH },
          y: { duration: 0.48, ease: EASE_ARCH },
          rotateZ: {
            duration: 1.1,
            times: [0, 0.38, 0.72, 1],
            ease: [[0.45, 0, 0.55, 1], [0.45, 0, 0.55, 1], EASE_ARCH],
          },
        }}
        style={{ transformOrigin: 'top center' }}
      >
        {children}
      </m.div>
    );
  }

  return (
    <m.div initial={{ y: 14 }} animate={{ y: 0 }} transition={SETTLE}>
      {children}
    </m.div>
  );
}
