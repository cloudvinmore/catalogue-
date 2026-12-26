import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Home: greeting and search, actions beside today's figures, the banner band, new arrivals. Same rows and heights as the page. */
export default function HomeLoading() {
  return (
    <LoadingRegion label="Loading home" className="flex flex-col gap-3 pb-24 md:gap-4 lg:gap-6 lg:pb-10">
      <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:items-center md:gap-4 lg:gap-6">
        <Skeleton className="h-[30px] w-56 rounded-tag" />
        <Skeleton className="h-12 w-full rounded-full" />
      </div>
      <div className="grid gap-3 md:grid-cols-2 md:gap-4 lg:gap-6">
        <div className="grid grid-cols-3 gap-2">
          <Skeleton className="h-16 rounded-card" />
          <Skeleton className="h-16 rounded-card" />
          <Skeleton className="h-16 rounded-card" />
        </div>
        <Skeleton className="h-[46px] rounded-card md:h-16" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Skeleton className="my-3 h-5 w-64 rounded-tag" />
        <Skeleton className="h-[168px] w-full rounded-gallery md:h-[232px] xl:h-[min(66svh,600px,calc(100svh-264px))]" />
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
