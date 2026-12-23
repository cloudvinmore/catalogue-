import { ScrollRail } from '@/components/ui/scroll-rail';
import { Skeleton } from '@/components/ui/skeleton';

const ROW = '-mx-4 flex gap-4 overflow-x-auto px-4 pt-2 pb-3 md:-mx-8 md:px-8 lg:-mx-2 lg:px-2';
const ITEM = 'flex w-[62%] max-w-64 shrink-0 snap-start sm:w-[38%] lg:w-[22.5%]';
const HEADING = 'font-display text-2xl leading-[1.1] text-balance text-ink';

/** The swipe strip at the foot of a product page, shared by the staff and dealer screens. The cards are the caller's own. */
export function SimilarStrip({ items }: { items: { id: string; card: React.ReactNode }[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="similar-h" className="flex min-w-0 flex-col gap-3">
      <h2 id="similar-h" className={HEADING}>
        Similar products
      </h2>
      {/* It scrolls inside itself; the vertical padding leaves room for a card's hover lift. */}
      <ScrollRail className={`${ROW} snap-x snap-mandatory scroll-px-4 md:scroll-px-8 lg:scroll-px-2`}>
        {items.map((item, i) => (
          <li key={item.id} className={`stagger-in ${ITEM}`} style={{ '--i': i } as React.CSSProperties}>
            {item.card}
          </li>
        ))}
      </ScrollRail>
    </section>
  );
}

export function SimilarSkeleton() {
  return (
    <div aria-hidden className="flex min-w-0 flex-col gap-3">
      <Skeleton className="h-8 w-48" />
      <div className={`${ROW} overflow-hidden`}>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={`${ITEM} flex-col gap-3`}>
            <Skeleton className="aspect-square w-full rounded-panel" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}
