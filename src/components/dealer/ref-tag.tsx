import { cn } from '@/lib/utils';

/**
 * A dealer's catalogue reference for one product (`lib/dealer/trace-code.ts`), as a small glass tag inside a photo frame, so a
 * photo of the screen carries it, on the page and full screen (both stages are light). It never
 * takes a touch, so a swipe or a tap goes to the photo under it.
 */
export function RefTag({ code, className }: { code: string; className?: string }) {
  return (
    <span
      translate="no"
      data-ref-tag
      className={cn(
        'glass pointer-events-none rounded-tag px-2 py-1 text-[11px] leading-none font-medium tracking-[0.04em] whitespace-nowrap text-ink-2 tabular-nums shadow-sheen',
        className,
      )}
    >
      Ref · {code}
    </span>
  );
}
