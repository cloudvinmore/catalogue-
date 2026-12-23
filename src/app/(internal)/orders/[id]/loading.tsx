import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Order: back link, document title + status, line items, then the summary cards. */
export default function OrderLoading() {
  return (
    <LoadingRegion label="Loading quotation" className="flex flex-col gap-6 pb-24 lg:pb-10">
      <Skeleton className="h-5 w-20 rounded-full" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-2.5">
          <Skeleton className="h-9 w-52 rounded-panel" />
          <Skeleton className="h-4 w-44 rounded-tag" />
        </div>
        <Skeleton className="h-7 w-24 rounded-full" />
      </div>
      <div className="grid gap-6 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex gap-4 p-4 sm:p-5">
              <Skeleton className="size-16 shrink-0 rounded-card" />
              <div className="flex min-w-0 flex-1 flex-col gap-2.5">
                <Skeleton className="h-4 w-2/3 rounded-tag" />
                <Skeleton className="h-3 w-1/3 rounded-tag" />
                <Skeleton className="h-3 w-1/4 rounded-tag opacity-80" />
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 sm:p-6">
          <Skeleton className="h-6 w-28 rounded-tag" />
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex justify-between">
              <Skeleton className="h-4 w-24 rounded-tag" />
              <Skeleton className="h-4 w-16 rounded-tag" />
            </div>
          ))}
          <Skeleton className="mt-2 h-12 w-full rounded-full" />
        </div>
      </div>
    </LoadingRegion>
  );
}
