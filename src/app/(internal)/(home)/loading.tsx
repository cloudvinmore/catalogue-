import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Home: unified top panel (greeting, search, today), actions, single-focus brand showcase, new arrivals. */
export default function HomeLoading() {
  return (
    <LoadingRegion label="Loading home" className="flex flex-col gap-4 pb-24 sm:gap-5 lg:gap-7 lg:pb-10">
      <div className="rounded-panel border border-line bg-surface shadow-contact">
        <div className="flex flex-col xl:grid xl:grid-cols-2 xl:divide-x xl:divide-line">
          <div className="px-5 py-3 sm:px-6 sm:py-5 xl:px-7 xl:py-6">
            <Skeleton className="h-9 w-56 rounded-tag" />
          </div>
          <div className="border-t border-line px-4 py-3 sm:px-6 sm:py-3.5 xl:border-t-0 xl:px-7 xl:py-5">
            <Skeleton className="h-12 w-full rounded-full" />
          </div>
        </div>
        <div className="border-t border-line px-4 py-3.5 sm:px-6 xl:px-7">
          <div className="flex items-center gap-6">
            <Skeleton className="h-6 w-24 rounded-tag" />
            <Skeleton className="h-6 w-28 rounded-tag" />
            <Skeleton className="hidden h-6 w-24 rounded-tag sm:block" />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Skeleton className="h-[72px] rounded-card sm:h-14" />
        <Skeleton className="h-[72px] rounded-card sm:h-14" />
        <Skeleton className="h-[72px] rounded-card sm:h-14" />
      </div>
      <Skeleton className="h-[calc(3rem+56.25vw)] w-full rounded-gallery md:aspect-[5/2] md:h-auto md:max-h-[510px]" />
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
