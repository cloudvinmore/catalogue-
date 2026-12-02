'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { parseBrandView, themeForView, type BrandView } from '@/lib/catalogue-shared';
import { useBrandThemeOverride } from '@/components/brand-theme-sync';

/** Screens that wear the brand palette. Everything else (orders, customers, admin, team, claims, account) stays on the neutral default. */
const THEMED = /^\/($|catalogue(\/|$)|products\/|p\/)/;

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

  const themed = THEMED.test(pathname);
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
