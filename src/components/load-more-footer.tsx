'use client';

import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Under a catalogue grid: how far the list has got, and "Show more products" while there is more. `[overflow-anchor:none]`:
 * the browser must not pin this block while cards are added above it, or the page would be pushed down with it.
 */
export function LoadMoreFooter({ shown, total, hasMore, pending, error, onMore }: { shown: number; total: number; hasMore: boolean; pending: boolean; error: string | null; onMore: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 [overflow-anchor:none]">
      <p className="text-xs text-muted tabular-nums" aria-live="polite">
        Showing {shown} of {total} products
      </p>
      {hasMore ? (
        <Button variant="outline" onClick={onMore} disabled={pending} aria-busy={pending}>
          {pending ? (
            <>
              <Loader2 className="animate-spin" aria-hidden /> Loading more…
            </>
          ) : (
            'Show more products'
          )}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="text-center text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
