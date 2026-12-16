import { cn } from '@/lib/utils';

/**
 * A dealer's catalogue reference for one product (`lib/dealer/trace-code.ts`), as a small glass tag inside a photo frame, so a
 * photo of the screen carries it. `photo` sits on the product page's gallery, `scrim` on the dark full-screen photos. It never
 * takes a touch, so a swipe or a tap goes to the photo under it.
 */
export function RefTag({ code, tone = 'photo', className }: { code: string; tone?: 'photo' | 'scrim'; className?: string }) {
  return (
    <span
      translate="no"
      data-ref-tag
      className={cn(
        'pointer-events-none rounded-tag px-2 py-1 text-[11px] leading-none font-medium tracking-[0.04em] whitespace-nowrap tabular-nums',
        tone === 'photo' ? 'glass text-ink-2 shadow-sheen' : 'glass-scrim text-on-scrim',
        className,
      )}
    >
      Ref · {code}
    </span>
  );
}
