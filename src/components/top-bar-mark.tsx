'use client';

import Link from 'next/link';
import type { BrandTheme } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';
import { BrandWordmark } from '@/components/brand-wordmark';


/**
 * The mark itself (the staff top bar always reads INDFURN; a presented screen shows its brand): the official VESLA wordmark with its caption, the Wonderwud wordmark with its caption, no dot
 * (`BrandWordmark`, ink on the light top bar; the link's aria-label names it), and the `INDFURN` wordmark (`font-wordmark`) for everything else. `locked` (a presented screen) sends every mark to the
 * plain catalogue, which is the only place a locked screen can go.
 */
export function BrandMark({ theme, locked = false }: { theme: BrandTheme; locked?: boolean }) {
  if (theme === 'vesla') {
    return (
      <Link href={locked ? '/catalogue' : '/catalogue?brand=WESTLA'} translate="no" className="inline-flex h-11 items-center gap-2.5 text-ink" aria-label="VESLA collection">
        <BrandWordmark brand="WESTLA" className="[--wm-h:14px] min-[440px]:[--wm-h:16px]" decorative />
        <span className={cn('hidden border-l border-line pl-2.5 text-[10px] font-semibold tracking-[0.18em] whitespace-nowrap text-ink-2 uppercase', 'sm:inline')}>
          Vividly Modern
        </span>
      </Link>
    );
  }
  if (theme === 'wonderwud') {
    return (
      <Link href={locked ? '/catalogue' : '/catalogue?brand=WONDERWOOD'} translate="no" className="inline-flex h-11 items-center gap-2.5 text-ink" aria-label="Wonderwud collection">
        <BrandWordmark brand="WONDERWOOD" className="max-w-full [--wm-h:14px] min-[400px]:[--wm-h:16px] min-[440px]:[--wm-h:19px]" decorative />
        <span className={cn('hidden border-l border-line pl-2.5 text-[10px] font-semibold tracking-[0.18em] whitespace-nowrap text-ink-2 uppercase', 'sm:inline')}>
          Natural character
        </span>
      </Link>
    );
  }
  return (
    <Link href={locked ? '/catalogue' : '/'} translate="no" className="font-wordmark inline-flex h-11 items-center pl-[0.2em] text-[16px] text-ink min-[375px]:text-[18px]" aria-label={locked ? 'INDFURN catalogue' : 'INDFURN home'}>
      INDFURN
    </Link>
  );
}
