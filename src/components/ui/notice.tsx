import * as React from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * "Done" confirmation that always names what happened AND offers the next step (a link or button in `actions`).
 * Announced politely (role="status"); stays until the screen changes, so nobody misses it on a busy showroom floor.
 */
export function SuccessNotice({ title, children, actions, className }: { title: React.ReactNode; children?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div role="status" className={cn('tick-in flex flex-col gap-3 rounded-card border border-ok/30 bg-ok/[0.08] p-4 text-ink sm:flex-row sm:items-center', className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <CheckCircle2 className="mt-0.5 size-[18px] shrink-0 text-ok" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ok">{title}</p>
          {children ? <div className="mt-0.5 text-[13px] text-ink-2">{children}</div> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2 sm:shrink-0">{actions}</div> : null}
    </div>
  );
}

/**
 * A failure that says what went wrong and how to recover: `onRetry` adds a "Retry" button (only for safe repeats: reads,
 * or a write the server de-duplicates), `actions` for anything else (fix a field, go back).
 */
export function ErrorNotice({
  title,
  children,
  onRetry,
  retryLabel = 'Retry',
  actions,
  className,
}: {
  title: React.ReactNode;
  children?: React.ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div role="alert" className={cn('flex flex-col gap-3 rounded-card border border-danger/25 bg-danger/[0.05] p-4 sm:flex-row sm:items-center', className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-[18px] shrink-0 text-danger" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-danger">{title}</p>
          {children ? <div className="mt-0.5 text-[13px] text-ink-2">{children}</div> : null}
        </div>
      </div>
      {onRetry || actions ? (
        <div className="flex flex-wrap gap-2 sm:shrink-0">
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="press inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:bg-tint"
            >
              <RotateCcw className="size-4" aria-hidden /> {retryLabel}
            </button>
          ) : null}
          {actions}
        </div>
      ) : null}
    </div>
  );
}
