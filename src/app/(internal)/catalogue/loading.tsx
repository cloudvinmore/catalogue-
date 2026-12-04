import { LoadingRegion, Skeleton, SkeletonChips } from '@/components/ui/skeleton';

/** Catalogue: title, brand switcher, category chips, 2 / 3 / 4-column 4:5 product cards. */
export default function CatalogueLoading() {
  return (
    <LoadingRegion label="Loading products" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Skeleton className="h-10 w-48 rounded-xl" />
        <Skeleton className="h-11 w-64 max-w-full rounded-full" />
      </div>
      <SkeletonChips count={7} />
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-6 sm:gap-y-10 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className={i >= 6 ? 'hidden flex-col gap-3 sm:flex' : 'flex flex-col gap-3'}>
            <Skeleton className="aspect-[4/5] rounded-[22px]" />
            <Skeleton className="h-4 w-3/4 rounded" />
            <Skeleton className="h-3 w-1/3 rounded opacity-80" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
