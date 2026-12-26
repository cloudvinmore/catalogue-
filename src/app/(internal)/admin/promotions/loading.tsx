import { LoadingRegion, Skeleton, SkeletonRows } from '@/components/ui/skeleton';

/** Promotions & stock loading shape: title row, the one-line figure strip, search with the filter rail, stock rows. */
export default function PromotionsAdminLoading() {
  return (
    <LoadingRegion label="Loading Promotions & stock" className="flex flex-col gap-2 sm:gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-7 w-52 rounded-panel" />
          <Skeleton className="h-4 w-32 rounded-tag" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-11 w-20 rounded-full sm:w-44" />
          <Skeleton className="size-11 rounded-full" />
        </div>
      </div>
      <Skeleton className="h-12.5 w-full rounded-card" />
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <Skeleton className="h-11 w-full rounded-full md:w-72" />
        <Skeleton className="h-9 w-64 rounded-full" />
      </div>
      <SkeletonRows count={5} className="rounded-card border border-line bg-surface" />
    </LoadingRegion>
  );
}
