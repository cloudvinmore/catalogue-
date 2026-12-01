'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { parseBrandView, themeForView, type BrandView } from '@/lib/catalogue-shared';

/** Screens that wear the brand palette. Everything else (orders, customers, admin, team, claims, account) stays on the neutral default. */
const THEMED = /^\/($|catalogue(\/|$)|products\/|p\/)/;

/**
 * App shell wrapper that sets `data-brand-theme` (see globals.css). The theme follows the brand pool being presented:
 *   1. `?brand=` on /catalogue (what the screen is actually showing),
 *   2. otherwise the last pool seen: the server's value (customer visit or remembered choice, from the cookie), kept
 *      across client navigations because the layout itself does not re-render between pages.
 * Rendered on the server too, so the first paint already has the right palette.
 */
export function BrandThemeScope({ view, className, children }: { view: BrandView; className?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const fromUrl = pathname.startsWith('/catalogue') ? parseBrandView(params.get('brand')) : null;

  // Last pool seen on this device. A new value from the server (visit started, brand switched) replaces it.
  const [serverView, setServerView] = useState(view);
  const [remembered, setRemembered] = useState(view);
  if (serverView !== view) {
    setServerView(view);
    setRemembered(view);
  }
  useEffect(() => {
    if (fromUrl) setRemembered(fromUrl);
  }, [fromUrl]);

  const theme = THEMED.test(pathname) ? themeForView(fromUrl ?? remembered) : 'default';

  // Mirror onto <html> so the page behind the shell (overscroll, safe areas) wears the same palette. Set on every change but only
  // removed when the shell unmounts: removing it between changes would drop <html> to the default palette and fade from there.
  useEffect(() => {
    document.documentElement.dataset.brandTheme = theme;
  }, [theme]);
  useEffect(
    () => () => {
      delete document.documentElement.dataset.brandTheme;
    },
    [],
  );

  return (
    <div data-brand-theme={theme} className={className}>
      {children}
    </div>
  );
}
