'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { isBrandThemedPath, parseBrandView, type BrandTheme } from '@/lib/catalogue-shared';
import { useBrandThemeOverride } from '@/components/brand-theme-sync';
import { cn } from '@/lib/utils';
import { BrandWordmark } from '@/components/brand-wordmark';


/**
 * The mark itself: the official VESLA wordmark with its caption, the Wonderwud wordmark with its caption, no dot
 * (`BrandWordmark`, ink on the light top bar; the link's aria-label names it), and the `INDFURN` wordmark (`font-wordmark`) for everything else. `locked` (a presented screen) sends every mark to the
 * plain catalogue, which is the only place a locked screen can go.
 */
export function BrandMark({ theme, locked = false }: { theme: BrandTheme; locked?: boolean }) {
  // The staff top bar is full on a tablet, so its tagline waits for 1024px; the presented bar has room from 640px.
  const taglineFrom = locked ? 'sm:inline' : 'lg:inline';
  if (theme === 'vesla') {
    return (
      <Link href={locked ? '/catalogue' : '/catalogue?brand=WESTLA'} translate="no" className="inline-flex h-11 items-center gap-2.5 text-ink" aria-label="VESLA collection">
        <BrandWordmark brand="WESTLA" className="[--wm-h:14px] min-[440px]:[--wm-h:16px]" decorative />
        <span className={cn('hidden border-l border-line pl-2.5 text-[10px] font-semibold tracking-[0.18em] whitespace-nowrap text-ink-2 uppercase', taglineFrom)}>
          Vividly Modern
        </span>
      </Link>
    );
  }
  if (theme === 'wonderwud') {
    return (
      <Link href={locked ? '/catalogue' : '/catalogue?brand=WONDERWOOD'} translate="no" className="inline-flex h-11 items-center gap-2.5 text-ink" aria-label="Wonderwud collection">
        <BrandWordmark brand="WONDERWOOD" className="[--wm-h:16px] min-[440px]:[--wm-h:19px]" decorative />
        <span className={cn('hidden border-l border-line pl-2.5 text-[10px] font-semibold tracking-[0.18em] whitespace-nowrap text-ink-2 uppercase', taglineFrom)}>
          Natural character
        </span>
      </Link>
    );
  }
  return (
    <Link href={locked ? '/catalogue' : '/'} translate="no" className="font-wordmark inline-flex h-11 items-center pl-[0.2em] text-[18px] text-ink" aria-label={locked ? 'INDFURN catalogue' : 'INDFURN home'}>
      INDFURN
    </Link>
  );
}

/**
 * Brand mark for the top bar: follows the screen's own brand theme (every screen size: there is no sidebar logo).
 * The staff top bar only; a presented screen draws `BrandMark` straight from its locked pool.
 */
export function TopBarMark({ view, locked = false }: { view: string; /** A visit holds one catalogue: the address has no say. */ locked?: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const override = useBrandThemeOverride();
  // `/catalogue` itself lists All brands when its address names none (and nothing is locked).
  const fromUrl = !locked && pathname.startsWith('/catalogue') ? (parseBrandView(params.get('brand')) ?? (pathname === '/catalogue' ? 'BOTH' : null)) : null;

  const themed = isBrandThemedPath(pathname);
  const effectiveTheme = !themed
    ? 'default'
    : override ?? ((fromUrl ?? view) === 'WESTLA' ? 'vesla' : (fromUrl ?? view) === 'WONDERWOOD' ? 'wonderwud' : 'default');

  return <BrandMark theme={effectiveTheme} />;
}
