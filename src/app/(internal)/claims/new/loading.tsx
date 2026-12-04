import { LoadingRegion, Skeleton, SkeletonRows } from '@/components/ui/skeleton';

/** New claim: back link, title, the delivered-order search and its first results. */
export default function NewClaimLoading() {
  return (
    <LoadingRegion label="Loading claim form" className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <Skeleton className="h-5 w-24 rounded-full" />
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-9 w-3/4 rounded-panel" />
        <Skeleton className="h-4 w-2/3 rounded-tag" />
      </div>
      <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5">
        <Skeleton className="h-11 w-full rounded-full" />
        <div className="flex gap-2">
          <Skeleton className="h-10 w-28 rounded-full" />
          <Skeleton className="h-10 w-28 rounded-full" />
        </div>
        <SkeletonRows count={3} thumb={false} label="Loading delivered orders" className="-mx-4" />
      </div>
    </LoadingRegion>
  );
}
