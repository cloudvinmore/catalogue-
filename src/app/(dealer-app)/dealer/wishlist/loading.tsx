import { DEALER_GRID } from '@/components/dealer/dealer-card';
import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <div className="flex flex-col gap-5">
      <p className="sr-only" role="status">
        Loading your wishlist
      </p>
      <Skeleton className="h-11 w-24 rounded-full" />
      <Skeleton className="h-10 w-48" />
      <div aria-hidden className={DEALER_GRID}>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex flex-col gap-3">
            <Skeleton className="aspect-square w-full rounded-panel" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ))}
      </div>
    </div>
  );
}
