import { LoadingRegion, Skeleton, SkeletonChips } from '@/components/ui/skeleton';

/** Catalogue: title, brand pictures, one row of filter and categories, square product cards. Heights match the page, so nothing jumps. */
export default function CatalogueLoading() {
  return (
    <LoadingRegion label="Loading products" className="flex flex-col gap-2.5 md:gap-3.5 lg:gap-5">
      <div className="-mt-2 flex items-center justify-between gap-3 md:mt-0">
        <Skeleton className="h-[52px] w-32 rounded-field md:h-16 md:w-48" />
        <Skeleton className="h-11 w-36 max-w-full rounded-full" />
      </div>
      <Skeleton className="h-[60px] w-full rounded-card md:h-24" />
      <SkeletonChips count={7} />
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
