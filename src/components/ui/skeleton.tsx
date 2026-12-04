import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * A grey block standing in for content that is on its way. Shapes match the real layout so nothing jumps when it lands.
 * The pulse stops under prefers-reduced-motion (globals.css). Purely visual: the loading region carries the label.
 */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn('animate-pulse rounded-field bg-tint', className)} {...props} />;
}

/** The labelled wrapper for a loading screen or region (screen readers hear one "Loading …", not a pile of blocks). */
export function LoadingRegion({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Compact result rows (thumbnail + two lines) for drawers and search lists, in place of a spinner. */
export function SkeletonRows({ count = 3, thumb = true, label = 'Loading results', className }: { count?: number; thumb?: boolean; label?: string; className?: string }) {
  return (
    <LoadingRegion label={label} className={cn('divide-y divide-line', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          {thumb ? <Skeleton className="size-11 shrink-0 rounded-panel" /> : null}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 rounded-tag" style={{ width: `${68 - i * 9}%` }} />
            <Skeleton className="h-3 w-1/3 rounded-tag opacity-80" />
          </div>
        </div>
      ))}
    </LoadingRegion>
  );
}

/** A page header: title + one line. */
export function SkeletonHeader({ wide = false }: { wide?: boolean }) {
  return (
    <div className="flex flex-col gap-2.5">
      <Skeleton className={cn('h-9 rounded-panel', wide ? 'w-64' : 'w-44')} />
      <Skeleton className="h-4 w-72 max-w-full rounded-tag" />
    </div>
  );
}

/** The single list panel used by orders, customers and claims. */
export function SkeletonListPanel({ rows = 6, thumb = false }: { rows?: number; thumb?: boolean }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          {thumb ? <Skeleton className="size-12 shrink-0 rounded-card" /> : <Skeleton className="size-10 shrink-0 rounded-full" />}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 rounded-tag" style={{ width: `${62 - (i % 3) * 12}%` }} />
            <Skeleton className="h-3 w-2/5 rounded-tag opacity-80" />
          </div>
          <Skeleton className="hidden h-6 w-20 shrink-0 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/** A row of pill chips (filters, categories). */
export function SkeletonChips({ count = 5 }: { count?: number }) {
  return (
    <div className="flex gap-2 overflow-hidden">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-10 shrink-0 rounded-full" style={{ width: `${72 + ((i * 23) % 48)}px` }} />
      ))}
    </div>
  );
}
