'use client';

import { LazyMotion, MotionConfig } from 'motion/react';

const loadFeatures = () => import('./features').then((mod) => mod.default);

/**
 * Wraps the whole app once (root layout). `reducedMotion="user"` turns transform animations off for people who ask their OS for
 * less motion; LazyMotion keeps components on the light `m.*` API and fetches the engine after hydration (`strict` refuses `motion.*`).
 */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadFeatures} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
