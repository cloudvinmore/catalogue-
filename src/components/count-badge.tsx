import { cn } from '@/lib/utils';

/** The waiting-count pill (dock, top bar, Home, Pending tabs): the same terracotta on every palette. Nothing at zero. */
export function CountBadge({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cn('inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-danger px-1 text-[11px] leading-none font-bold text-white tabular-nums', n > 99 && 'px-1.5 text-[10px]', className)}>
      {n > 99 ? '99+' : n}
    </span>
  );
}
