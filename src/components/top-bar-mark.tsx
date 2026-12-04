'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { isBrandThemedPath, parseBrandView } from '@/lib/catalogue-shared';
import { useBrandThemeOverride } from '@/components/brand-theme-sync';


/**
 * Geometric brand mark for the top bar: displays wide-tracked `VESLA` with a Terracotta dot
 * and `VIVIDLY MODERN` micro-caption when active, `Wonderwud` with its Forest dot when active,
 * and `indfurn.` elsewhere.
 */
export function TopBarMark({ view }: { view: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const override = useBrandThemeOverride();
  const fromUrl = pathname.startsWith('/catalogue') ? parseBrandView(params.get('brand')) : null;

  const themed = isBrandThemedPath(pathname);
  const effectiveTheme = !themed
    ? 'default'
    : override ?? ((fromUrl ?? view) === 'WESTLA' ? 'vesla' : (fromUrl ?? view) === 'WONDERWOOD' ? 'wonderwud' : 'default');

  if (effectiveTheme === 'vesla') {
    return (
      <Link href="/catalogue?brand=WESTLA" translate="no" className="inline-flex h-11 items-center gap-2.5 text-ink" aria-label="VESLA collection">
        <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />
        <span className="font-display text-base font-semibold tracking-[0.22em] uppercase sm:text-[17px]">VESLA</span>
        <span className="hidden border-l border-line pl-2.5 text-[10px] font-semibold tracking-[0.18em] text-muted uppercase sm:inline">
          Vividly Modern
        </span>
      </Link>
    );
  }
  if (effectiveTheme === 'wonderwud') {
    return (
      <Link href="/catalogue?brand=WONDERWOOD" translate="no" className="inline-flex h-11 items-center gap-2.5 text-ink" aria-label="Wonderwud collection">
        <span className="size-2 shrink-0 rounded-full bg-gold" aria-hidden />
        <span className="font-display text-xl font-bold tracking-[-0.03em]">Wonderwud</span>
        <span className="hidden border-l border-line pl-2.5 text-[10px] font-semibold tracking-[0.18em] text-gold-ink uppercase sm:inline">
          Natural character
        </span>
      </Link>
    );
  }
  return (
    <Link href="/" translate="no" className="inline-flex h-11 items-center font-display text-xl font-bold tracking-[-0.04em] lowercase text-ink lg:invisible" aria-label="INDFURN home">
      indfurn.
    </Link>
  );
}
