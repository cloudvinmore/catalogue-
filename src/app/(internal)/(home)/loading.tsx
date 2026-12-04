import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Home: greeting, hero panel, quick actions, featured products. Scoped to Home only by the (home) route group. */
export default function HomeLoading() {
  return (
    <LoadingRegion label="Loading home" className="flex flex-col gap-6 pb-24 lg:gap-7 lg:pb-10">
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-4 w-36 rounded-tag" />
        <Skeleton className="h-9 w-56 rounded-panel" />
      </div>
      <Skeleton className="h-14 w-full rounded-card" />
      <Skeleton className="aspect-[4/3] w-full rounded-gallery sm:aspect-[16/7]" />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-11 rounded-full" style={{ width: `${118 + ((i * 29) % 40)}px` }} />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={i === 3 ? 'hidden flex-col gap-3 xl:flex' : i === 2 ? 'hidden flex-col gap-3 sm:flex' : 'flex flex-col gap-3'}>
            <Skeleton className="aspect-square rounded-panel" />
            <Skeleton className="h-4 w-3/4 rounded-tag" />
            <Skeleton className="h-3 w-1/3 rounded-tag opacity-80" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
