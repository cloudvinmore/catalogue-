import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

/** Customer detail: back link, name + badges, actions, then the profile and history cards. */
export default function CustomerLoading() {
  return (
    <LoadingRegion label="Loading customer" className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-24 lg:pb-10">
      <Skeleton className="h-5 w-24 rounded-full" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-2/3 rounded-panel" />
        <Skeleton className="h-4 w-40 rounded-tag" />
        <div className="flex gap-2">
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-11 w-40 rounded-full" />
        <Skeleton className="h-11 w-28 rounded-full" />
      </div>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {[3, 5].map((rows, k) => (
        <div key={k} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-6">
          <Skeleton className="h-5 w-32 rounded-tag" />
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex justify-between gap-4">
              <Skeleton className="h-4 w-24 rounded-tag" />
              <Skeleton className="h-4 w-1/3 rounded-tag" />
            </div>
          ))}
        </div>
      ))}
      </div>
    </LoadingRegion>
  );
}
