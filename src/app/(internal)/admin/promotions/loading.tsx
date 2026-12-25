import { LoadingRegion, Skeleton, SkeletonRows } from '@/components/ui/skeleton';

/** Promotions & stock manager loading skeleton: header, 4-cell KPI strip, search, and stock board rows. */
export default function PromotionsAdminLoading() {
  return (
    <LoadingRegion label="Loading Promotions & stock" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-56 rounded-panel" />
          <Skeleton className="h-4 w-44 rounded-tag" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-11 w-24 rounded-full" />
          <Skeleton className="h-11 w-40 rounded-full" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 bg-surface p-4">
            <Skeleton className="h-7 w-14 rounded-tag" />
            <Skeleton className="h-3.5 w-20 rounded-tag opacity-80" />
          </div>
        ))}
      </div>
      <Skeleton className="h-12 w-full rounded-full" />
      <SkeletonRows count={5} className="rounded-card border border-line bg-surface" />
    </LoadingRegion>
  );
}
