import * as React from 'react';
import { cn } from '@/lib/utils';
import { BRAND_LABEL, type Brand } from '@/lib/types';

export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn('inline-flex items-center rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs font-medium text-ink', className)}
      {...props}
    />
  );
}

export const brandDot: Record<Brand, string> = {
  WESTLA: 'bg-westla',
  WONDERWOOD: 'bg-wonderwood',
  GENERAL: 'bg-general',
};

/** Small white pill with a brand-coloured dot: readable on any photo, quiet next to it. */
export function BrandBadge({ brand, subBrand, className }: { brand: Brand; subBrand?: string | null; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-xs font-semibold text-ink shadow-[0_0_0_1px_rgb(0_0_0/0.06)]', className)}>
      <span className={cn('size-2 rounded-full', brandDot[brand])} aria-hidden />
      {BRAND_LABEL[brand]}
      {subBrand ? <span className="font-normal text-muted">{subBrand}</span> : null}
    </span>
  );
}
