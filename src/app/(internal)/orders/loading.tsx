import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader, SkeletonListPanel } from '@/components/ui/skeleton';

/** Orders: header + actions, status tabs, the list panel. No figures, so nothing to leak. */
export default function OrdersLoading() {
  return (
    <LoadingRegion label="Loading quotations" className="flex flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SkeletonHeader />
        <Skeleton className="h-11 w-32 rounded-full" />
      </div>
      <SkeletonChips count={5} />
      <SkeletonListPanel rows={6} />
    </LoadingRegion>
  );
}
