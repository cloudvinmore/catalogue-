import * as React from 'react';
import { cn } from '@/lib/utils';

/** Resting surface: white, 1px hairline, 16px radius, no shadow (shadows are for things that float). */
export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-card border border-line bg-surface', className)} {...props} />;
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1 border-b border-line px-5 py-4', className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn('text-[15px] font-semibold tracking-[-0.01em]', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...props} />;
}

export function Alert({ tone = 'info', className, ...props }: React.HTMLAttributes<HTMLDivElement> & { tone?: 'info' | 'error' | 'ok' }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-panel border px-4 py-3 text-sm leading-relaxed',
        tone === 'error' && 'border-danger/25 bg-danger/[0.04] text-danger',
        tone === 'ok' && 'border-ok/25 bg-ok/[0.05] text-ok',
        tone === 'info' && 'border-line bg-tint/60 text-ink',
        className,
      )}
      {...props}
    />
  );
}
