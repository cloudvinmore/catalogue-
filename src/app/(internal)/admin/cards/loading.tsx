import { SkeletonRows } from '@/components/ui/skeleton';

export default function CardsLoading() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 pb-24 lg:pb-10">
      <div className="h-8 w-56 rounded-full bg-tint" />
      <div className="overflow-hidden rounded-panel border border-line bg-surface">
        <SkeletonRows count={6} thumb={false} label="Loading permanent ID cards" />
      </div>
    </div>
  );
}
