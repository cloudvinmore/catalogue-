import type { BrandTheme } from '@/lib/catalogue-shared';

/**
 * The phone's status bar and system navigation bar follow `<meta name="theme-color">`. These are each palette's `--paper`
 * (globals.css), so the browser chrome blends into the page. Keep them in step with the tokens there. Every manifest uses
 * the default canvas, the colour a phone shows before any page has loaded.
 */
export const DEFAULT_THEME_COLOR = '#F4F1EB';

export const THEME_COLOR: Record<BrandTheme, string> = {
  default: DEFAULT_THEME_COLOR,
  vesla: '#F6EFEA',
  wonderwud: '#F0F2EC',
};

/** Sets every `theme-color` meta (the layout renders one), creating it if the page has none. Browser only. */
export function setThemeColorMeta(hex: string): void {
  if (typeof document === 'undefined') return;
  const metas = document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = hex;
    document.head.appendChild(meta);
    return;
  }
  metas.forEach((meta) => {
    if (meta.content !== hex) meta.content = hex;
  });
}

/** Puts a palette on `<html>` and moves the phone's browser chrome to its paper colour. */
export function applyBrandTheme(theme: BrandTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-brand-theme', theme);
  setThemeColorMeta(THEME_COLOR[theme]);
}

/** Back to the default palette's chrome, for when a themed shell unmounts. */
export function resetBrandTheme(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.removeAttribute('data-brand-theme');
  setThemeColorMeta(DEFAULT_THEME_COLOR);
}
