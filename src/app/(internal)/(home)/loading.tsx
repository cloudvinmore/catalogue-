import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Home: greeting, search, today and actions, brand panel, new arrivals. Scoped to Home only by the (home) route group. */
export default function HomeLoading() {
  return (
    <LoadingRegion label="Loading home" className="flex flex-col gap-5 pb-24 lg:gap-7 lg:pb-10">
      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)] xl:gap-x-8">
        <Skeleton className="h-9 w-64 rounded-panel" />
        <Skeleton className="h-12 w-full rounded-full" />
      </div>
      <div className="grid gap-3 md:grid-cols-[3fr_2fr] xl:grid-cols-[2fr_1fr]">
        <Skeleton className="h-[88px] rounded-card" />
        <Skeleton className="h-[88px] rounded-card" />
      </div>
      <Skeleton className="aspect-[4/3] w-full rounded-gallery sm:aspect-[16/7]" />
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
