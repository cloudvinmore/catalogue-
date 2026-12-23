import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Product: gallery + thumbnails, then name, colour swatches, the price / action card and specs. */
export default function ProductLoading() {
  return (
    <LoadingRegion label="Loading product" className="mx-auto grid max-w-6xl gap-3 md:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)] md:gap-8 lg:gap-10">
      <div className="flex flex-col gap-3">
        <Skeleton className="aspect-square max-h-[max(36svh,15rem)] w-full rounded-gallery md:max-h-none" />
        <div className="flex gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="size-12 rounded-card md:size-16" />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-4 md:pt-1">
        <Skeleton className="h-4 w-32 rounded-full" />
        <Skeleton className="h-10 w-3/4 rounded-panel" />
        <div className="mt-1 flex gap-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="size-11 rounded-field" />
          ))}
        </div>
        <div className="mt-2 flex flex-col gap-4 rounded-panel border border-line bg-surface p-5">
          <Skeleton className="h-8 w-1/3 rounded-card" />
          <div className="grid grid-cols-3 gap-3">
            <Skeleton className="h-11 rounded-panel" />
            <Skeleton className="h-11 rounded-panel" />
            <Skeleton className="h-11 rounded-panel" />
          </div>
          <Skeleton className="h-12 w-full rounded-full" />
        </div>
        <div className="flex flex-col gap-2.5 pt-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-4 rounded-tag" style={{ width: `${80 - i * 10}%` }} />
          ))}
        </div>
      </div>
    </LoadingRegion>
  );
}
