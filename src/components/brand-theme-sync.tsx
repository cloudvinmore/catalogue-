'use client';

import { useEffect, useState } from 'react';
import type { BrandTheme } from '@/lib/catalogue-shared';
import { applyBrandTheme } from '@/lib/theme-color';

type Listener = (theme: BrandTheme | null) => void;

let activeOverride: BrandTheme | null = null;
const listeners = new Set<Listener>();

function publishOverride(next: BrandTheme | null) {
  activeOverride = next;
  for (const fn of listeners) fn(next);
}

/** Subscribes a shell component (`BrandThemeScope`, `TopBarMark`) to the active route's brand override, if any. */
export function useBrandThemeOverride(): BrandTheme | null {
  const [override, setOverride] = useState<BrandTheme | null>(() => activeOverride);
  useEffect(() => {
    const handler: Listener = (next) => setOverride(next);
    listeners.add(handler);
    setOverride(activeOverride);
    return () => {
      listeners.delete(handler);
    };
  }, []);
  return override;
}

/**
 * Synchronizes `data-brand-theme` onto `<html>` (`document.documentElement`) for full-viewport theming
 * across `<body>`, Top Bar, Sidebar, and Bottom Nav. When `override` is set (on `/catalogue`, `/products/[id]`,
 * `/p/[sku]`), it temporarily supersedes the layout baseline and restores it cleanly on unmount.
 */
export function BrandThemeSync({ theme, override = false }: { theme: BrandTheme; override?: boolean }) {
  useEffect(() => {
    if (override) publishOverride(theme);
    applyBrandTheme(theme); // sets data-brand-theme and the phone's theme-color together
  }, [theme, override]);

  useEffect(() => {
    if (!override) return;
    return () => publishOverride(null);
  }, [override]);

  return null;
}
