import * as React from 'react';
import { cn } from '@/lib/utils';
import { BRAND_LABEL, type Brand } from '@/lib/types';

export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn('inline-flex items-center rounded-sm border border-line bg-paper px-1.5 py-0.5 text-xs font-medium text-ink', className)}
      {...props}
    />
  );
}

const brandClass: Record<Brand, string> = {
  WESTLA: 'bg-westla text-white border-westla',
  WONDERWOOD: 'bg-wonderwood text-white border-wonderwood',
  GENERAL: 'bg-general text-white border-general',
};

export function BrandBadge({ brand, subBrand, className }: { brand: Brand; subBrand?: string | null; className?: string }) {
  return (
    <Badge className={cn(brandClass[brand], className)}>
      {BRAND_LABEL[brand]}
      {subBrand ? <span className="ml-1 font-normal opacity-85">{subBrand}</span> : null}
    </Badge>
  );
}
