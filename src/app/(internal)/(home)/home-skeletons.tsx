import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Stand-ins for Home's streamed cards, sized like what lands so the page does not jump. */
export function RecentSkeleton() {
  return (
    <LoadingRegion label="Loading new stock" className="flex flex-col gap-3">
      <Skeleton className="h-8 w-60 rounded-tag" />
      <div className="grid grid-cols-2 gap-4 pt-2 pb-3 lg:grid-cols-4 lg:gap-x-6">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={i >= 2 ? 'hidden flex-col gap-3 lg:flex' : 'flex flex-col gap-3'}>
            <Skeleton className="aspect-square rounded-panel" />
            <Skeleton className="h-4 w-3/4 rounded-tag" />
            <Skeleton className="h-3 w-1/3 rounded-tag opacity-80" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

export function PulseSkeleton() {
  return (
    <LoadingRegion label="Loading today's activity">
      <Skeleton className="h-40 w-full rounded-card" />
    </LoadingRegion>
  );
}

export function CustomerBarSkeleton() {
  return (
    <LoadingRegion label="Loading customer">
      <Skeleton className="h-28 w-full rounded-card" />
    </LoadingRegion>
  );
}
