import { LoadingRegion, Skeleton, SkeletonHeader } from '@/components/ui/skeleton';

/** My claims: header + Log claim, then claim cards. */
export default function ClaimsLoading() {
  return (
    <LoadingRegion label="Loading claims" className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SkeletonHeader wide />
        <Skeleton className="h-11 w-32 rounded-full" />
      </div>
      <div className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2.5 p-4 sm:p-5">
            <div className="flex justify-between gap-3">
              <Skeleton className="h-4 w-40 rounded-tag" />
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
            <Skeleton className="h-3 w-2/3 rounded-tag" />
            <Skeleton className="h-3 w-1/3 rounded-tag opacity-80" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
