'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { isBrandThemedPath, parseBrandView, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { useBrandThemeOverride } from '@/components/brand-theme-sync';

/**
 * App shell wrapper that sets `data-brand-theme` (see globals.css) and keeps `<html data-brand-theme>`
 * synchronized across client navigations. Server-renders immediately from the URL or session cookie for
 * zero-flash initial paint, then follows `BrandThemeSync` overrides on catalogue and product pages.
 */
export function BrandThemeScope({ view, lockView = false, className, children }: { view: BrandView; /** No brand split: ignore ?brand=. */ lockView?: boolean; className?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const override = useBrandThemeOverride();
  const fromUrl = !lockView && pathname.startsWith('/catalogue') ? parseBrandView(params.get('brand')) : null;

  const themed = isBrandThemedPath(pathname); // catalogue and product screens only; Home and every operational page stay default
  const baseline = themed ? themeForView(fromUrl ?? view) : 'default';
  const effectiveTheme = themed ? (override ?? baseline) : 'default';

  useEffect(() => {
    document.documentElement.setAttribute('data-brand-theme', effectiveTheme);
  }, [effectiveTheme]);

  useEffect(
    () => () => {
      document.documentElement.removeAttribute('data-brand-theme');
    },
    [],
  );

  return (
    <div data-brand-theme={effectiveTheme} className={className}>
      {children}
    </div>
  );
}
