'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandWordmark } from '@/components/brand-wordmark';
import { HomeHero } from '@/components/home-hero';
import type { HeroSlide } from '@/lib/catalogue';
import type { BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

type Portal = 'BOTH' | 'WESTLA' | 'WONDERWOOD';
const PORTALS: Portal[] = ['BOTH', 'WESTLA', 'WONDERWOOD'];

/**
 * The three brand doors and the banner as one object: the door matching the slide on screen carries the rule. With a customer
 * in session there are no doors, only the catalogue the visit is locked to.
 */
export function BrandPanel({ view, slides, delayMs, lockedTo }: { view: BrandView; slides: HeroSlide[]; delayMs: number; lockedTo: string | null }) {
  const [onScreen, setOnScreen] = useState<BrandView | undefined>(slides[0]?.brand);
  const active: Portal = onScreen === 'WESTLA' || onScreen === 'WONDERWOOD' ? onScreen : 'BOTH';

  const header = lockedTo ? (
    <div className="flex min-h-14 items-center border-b border-line px-4 py-2">
      <BrandLockBadge brand={view} customerName={lockedTo} />
    </div>
  ) : (
    <nav aria-label="Catalogues" className="grid grid-cols-3 border-b border-line">
      {PORTALS.map((p) => (
        <Link
          key={p}
          href={`/catalogue?brand=${p}`}
          className={cn(
            'relative flex min-h-14 min-w-0 items-center justify-center px-2 text-ink transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary',
            'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary after:transition-opacity after:duration-300',
            active === p ? 'after:opacity-100' : 'after:opacity-0',
          )}
        >
          {p === 'BOTH' ? (
            <span className="text-center text-[13px] font-semibold md:text-[15px]">All brands</span>
          ) : (
            <BrandWordmark brand={p} className={p === 'WESTLA' ? '[--wm-h:12px] md:[--wm-h:17px]' : '[--wm-h:15px] md:[--wm-h:21px]'} />
          )}
        </Link>
      ))}
    </nav>
  );

  return <HomeHero view={view} slides={slides} delayMs={delayMs} headingAs="h2" header={header} onSlideBrand={setOnScreen} />;
}
