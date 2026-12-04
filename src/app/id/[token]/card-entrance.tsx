'use client';

import * as m from 'motion/react-m';
import { SETTLE } from '@/components/motion/presets';

/** One settle as the card arrives; MotionConfig drops the movement for reduced motion. */
export function CardEntrance({ children }: { children: React.ReactNode }) {
  return (
    <m.div initial={{ y: 14 }} animate={{ y: 0 }} transition={SETTLE}>
      {children}
    </m.div>
  );
}
