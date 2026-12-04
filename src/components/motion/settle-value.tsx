'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * A figure that settles (`tick-in`: 2px up, fading in from 35%) when it CHANGES, never on first paint. Keyed by the value, so a
 * server refresh that brings a new total replays the settle on that one figure only. Takes the already formatted string, so it
 * never sees a raw price (the caller decides what it may show). Reduced motion: a plain fade (globals.css).
 */
export function SettleValue({ value, className }: { value: string; className?: string }) {
  const [initial] = useState(value);
  return (
    <span key={value} className={cn('inline-block', value !== initial && 'tick-in', className)}>
      {value}
    </span>
  );
}
