import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader } from '@/components/ui/skeleton';

export default function StaffMediaLoading() {
  return (
    <LoadingRegion label="Loading staff" className="flex flex-col gap-5 pb-24 lg:pb-10">
      <SkeletonHeader wide />
      <SkeletonChips />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="h-56 rounded-2xl" />
        ))}
      </div>
    </LoadingRegion>
  );
}
