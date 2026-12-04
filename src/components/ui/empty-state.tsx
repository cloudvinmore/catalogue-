import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * One empty or zero-results panel: a quiet icon, a headline that says WHY it is empty, one helper line, then the actions.
 * Callers gate every action link with `canOpen(profile, href)` (server) or the rights they were given (client): an empty
 * state must never offer a button the person cannot use.
 */
export function EmptyState({
  icon,
  title,
  children,
  actions,
  className,
  compact = false,
  as: Tag = 'div',
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  /** One helper line (or a short list of suggestions). */
  children?: React.ReactNode;
  /** Buttons / links, primary first. */
  actions?: React.ReactNode;
  className?: string;
  /** Smaller type and padding, for drawers and inline result lists. */
  compact?: boolean;
  as?: 'div' | 'section' | 'li';
}) {
  return (
    <Tag
      className={cn(
        'flex flex-col items-center text-center',
        compact ? 'gap-2 px-4 py-6' : 'gap-3 rounded-[22px] border border-dashed border-line-strong bg-surface/60 px-6 py-12 sm:py-14',
        className,
      )}
    >
      {icon ? (
        <span aria-hidden className={cn('flex items-center justify-center rounded-full bg-tint text-muted [&_svg]:stroke-[1.6]', compact ? 'size-10 [&_svg]:size-[18px]' : 'size-12 [&_svg]:size-5')}>
          {icon}
        </span>
      ) : null}
      <p className={cn('max-w-md font-display font-semibold tracking-[-0.02em] text-balance text-ink', compact ? 'text-[15px]' : 'text-xl')}>{title}</p>
      {children ? <div className={cn('max-w-md text-pretty text-muted', compact ? 'text-[13px]' : 'text-sm')}>{children}</div> : null}
      {actions ? <div className={cn('flex flex-wrap items-center justify-center gap-2', compact ? 'mt-1' : 'mt-2')}>{actions}</div> : null}
    </Tag>
  );
}
