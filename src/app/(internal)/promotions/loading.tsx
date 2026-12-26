import { LoadingRegion, Skeleton, SkeletonChips } from '@/components/ui/skeleton';

/** Promotions catalogue skeleton: title, search, category chips, 2 / 3 / 4-column product grid. */
export default function PromotionsLoading() {
  return (
    <LoadingRegion label="Loading promotions" className="flex flex-col gap-2.5 md:gap-3.5 lg:gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-44 rounded-panel" />
          <Skeleton className="h-4 w-52 rounded-tag" />
        </div>
        <Skeleton className="h-11 w-40 rounded-full" />
      </div>
      <Skeleton className="h-12 w-full rounded-full" />
      <SkeletonChips count={6} />
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 lg:gap-x-6 lg:gap-y-10 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className={i >= 6 ? 'hidden flex-col gap-3 sm:flex' : 'flex flex-col gap-3'}>
            <Skeleton className="aspect-square rounded-panel" />
            <Skeleton className="h-4 w-3/4 rounded-tag" />
            <Skeleton className="h-3 w-1/3 rounded-tag opacity-80" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
