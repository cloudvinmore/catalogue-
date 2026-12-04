import { LoadingRegion, Skeleton, SkeletonChips } from '@/components/ui/skeleton';

/** Staff: title, filter pills, manager cards. Shown the moment the tab is tapped. */
export default function EmployeesLoading() {
  return (
    <LoadingRegion label="Loading staff" className="flex flex-col gap-4">
      <Skeleton className="h-10 w-40 rounded-panel" />
      <SkeletonChips count={5} />
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-20 rounded-card" />
      ))}
    </LoadingRegion>
  );
}
