import * as React from 'react';
import { cn } from '@/lib/utils';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';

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

/** Brand tag: a small frosted pill with the brand's dot and its display name (VESLA, Wonderwud, General). Readable on any photo, quiet next to it. */
export function BrandBadge({ brand, subBrand, className }: { brand: Brand; subBrand?: string | null; className?: string }) {
  return (
    <span
      translate="no"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full bg-surface/90 px-2.5 py-1 text-[11px] leading-none font-semibold tracking-[0.02em] text-ink shadow-[0_0_0_1px_color-mix(in_srgb,var(--ink)_7%,transparent)] backdrop-blur-sm',
        className,
      )}
    >
      <span className={cn('size-1.5 rounded-full', brandDot[brand])} aria-hidden />
      {formatBrandLabel(brand)}
      {subBrand ? <span className="font-medium tracking-[0.08em] text-muted normal-case">{subBrand}</span> : null}
    </span>
  );
}
