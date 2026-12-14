import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader, SkeletonListPanel } from '@/components/ui/skeleton';

/** Customers: header + New customer, search, filter chips, the one list panel. */
export default function CustomersLoading() {
  return (
    <LoadingRegion label="Loading customers" className="flex flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SkeletonHeader />
        <Skeleton className="h-11 w-36 rounded-full" />
      </div>
      <Skeleton className="h-52 w-full rounded-panel sm:h-44 lg:h-32" />
      <Skeleton className="h-11 w-full rounded-full" />
      <SkeletonChips count={4} />
      <SkeletonListPanel rows={6} />
    </LoadingRegion>
  );
}
