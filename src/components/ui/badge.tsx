import * as React from 'react';
import { cn } from '@/lib/utils';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

/** Quiet status pill: the theme's tint, a hairline and the theme's text colour. */
export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-ink', className)}
      {...props}
    />
  );
}

export const brandDot: Record<Brand, string> = {
  WESTLA: 'bg-brand-vesla',
  WONDERWOOD: 'bg-brand-wonderwud',
  GENERAL: 'bg-brand-general',
};

/** Per-brand tint: the fixed brand token mixed into the surface (fill), into the hairline, and into ink (label, 4.5:1 or better). */
const BRAND_TINT: Record<Brand, string> = {
  WESTLA:
    'border-[color-mix(in_srgb,var(--brand-vesla)_32%,transparent)] bg-[color-mix(in_srgb,var(--brand-vesla)_12%,var(--surface)_88%)] text-[color-mix(in_srgb,var(--brand-vesla)_72%,var(--ink))]',
  WONDERWOOD:
    'border-[color-mix(in_srgb,var(--brand-wonderwud)_32%,transparent)] bg-[color-mix(in_srgb,var(--brand-wonderwud)_12%,var(--surface)_88%)] text-[color-mix(in_srgb,var(--brand-wonderwud)_72%,var(--ink))]',
  GENERAL:
    'border-[color-mix(in_srgb,var(--brand-general)_32%,transparent)] bg-[color-mix(in_srgb,var(--brand-general)_12%,var(--surface)_88%)] text-[color-mix(in_srgb,var(--brand-general)_72%,var(--ink))]',
};

/**
 * Brand mark over a catalogue tile photo (2026-12-21): the official wordmark drawn directly on the photo in deep `--ink`
 * (most photos are pale), with NO fill, border, blur or dot, only a soft light halo (`.brand-mark-ink`, globals.css). On a whole-product out-of-stock tile (dark blur veil) pass `onScrim`: `--on-scrim` with the dark shadow.
 * General has no artwork: text in its own display face (`face-general`), same rule. Shading (2026-12-21): four-layer halo on the glyphs
 * plus a seamless radial feather behind the corner (`.brand-mark-feather`, globals.css), so it holds over white, grey, wood, colourful and
 * dark photos alike. Place it `absolute top-3 left-3 z-20`. Other surfaces keep `BrandBadge`.
 */
export function BrandMark({ brand, className, onScrim = false }: { brand: Brand; className?: string; onScrim?: boolean }) {
  return (
    <span
      translate="no"
      className={cn('brand-mark-feather pointer-events-none inline-flex items-center', onScrim ? 'brand-mark-feather-scrim text-on-scrim' : 'text-ink', className)}
    >
      {hasWordmark(brand) ? (
        <BrandWordmark brand={brand} height={brand === 'WESTLA' ? '12px' : '14px'} className={onScrim ? 'brand-mark-photo' : 'brand-mark-ink'} />
      ) : (
        // General has no artwork: its own display face (Bodoni Moda, `face-general`), same halo and feather as the wordmarks.
        <span className={cn(onScrim ? 'brand-mark-photo-text' : 'brand-mark-ink-text', 'face-general text-[15px] leading-none font-bold tracking-[0.03em]')}>{formatBrandLabel(brand)}</span>
      )}
    </span>
  );
}

/**
 * Brand tag: a compact, dot-free pill in the brand's own muted tint (VESLA terracotta, Wonderwud forest, General stone) with a
 * hairline and a light blur so it reads over white, mid-tone and dark photos. The label is the official wordmark (which takes the
 * text colour) or the display name.
 */
export function BrandBadge({ brand, subBrand, className }: { brand: Brand; subBrand?: string | null; className?: string }) {
  return (
    <span
      translate="no"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] leading-none font-semibold tracking-[0.02em] whitespace-nowrap backdrop-blur-sm',
        BRAND_TINT[brand],
        className,
      )}
    >
      {hasWordmark(brand) ? <BrandWordmark brand={brand} height={brand === 'WESTLA' ? '10px' : '12px'} /> : formatBrandLabel(brand)}
      {subBrand ? <span className="font-medium tracking-[0.08em] text-muted normal-case">{subBrand}</span> : null}
    </span>
  );
}
