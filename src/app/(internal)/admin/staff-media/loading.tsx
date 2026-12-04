import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader } from '@/components/ui/skeleton';

export default function StaffMediaLoading() {
  return (
    <LoadingRegion label="Loading staff" className="flex flex-col gap-5 pb-24 lg:pb-10">
      <SkeletonHeader wide />
      <SkeletonChips />
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4 xl:grid-cols-6">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className={i >= 6 ? 'hidden flex-col gap-2.5 sm:flex' : 'flex flex-col gap-2.5'}>
            <Skeleton className="aspect-[4/5] rounded-panel" />
            <Skeleton className="h-4 w-3/4 rounded-tag" />
            <Skeleton className="h-3 w-1/2 rounded-tag opacity-80" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
