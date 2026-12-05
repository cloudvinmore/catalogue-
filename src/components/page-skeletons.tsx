import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader, SkeletonListPanel } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/*
 * Route loading screens. Each `loading.tsx` picks one, so a tap changes the screen at once while the server reads from Cloud.
 * Shapes only: nothing here knows who is signed in or what they may see.
 */

/** Title, filter pills and one list panel: queues, team, claims review, leads. */
export function ListPageSkeleton({ label, narrow = false, thumb = false }: { label: string; narrow?: boolean; thumb?: boolean }) {
  return (
    <LoadingRegion label={label} className={cn('flex flex-col gap-4 pb-24 lg:pb-10', narrow && 'mx-auto w-full max-w-3xl')}>
      <SkeletonHeader />
      <SkeletonChips count={4} />
      <SkeletonListPanel rows={5} thumb={thumb} />
    </LoadingRegion>
  );
}

/** Title and a few stacked cards: account, despatch, gate, settings, scan. */
export function CardPageSkeleton({ label, cards = 3 }: { label: string; cards?: number }) {
  return (
    <LoadingRegion label={label} className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <SkeletonHeader wide />
      {Array.from({ length: cards }, (_, i) => (
        <Skeleton key={i} className="h-36 w-full rounded-card" />
      ))}
    </LoadingRegion>
  );
}

/** Title and a column of fields: product editor, import, new customer. */
export function FormPageSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion label={label} className="mx-auto flex w-full max-w-2xl flex-col gap-5 pb-24 lg:pb-10">
      <SkeletonHeader />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-28 rounded-tag" />
          <Skeleton className="h-11 w-full" />
        </div>
      ))}
    </LoadingRegion>
  );
}

/** Title and a product grid: compare, lookbook, banners. */
export function GridPageSkeleton({ label, tiles = 8 }: { label: string; tiles?: number }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-5 pb-24 lg:pb-10">
      <SkeletonHeader wide />
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: tiles }, (_, i) => (
          <div key={i} className="flex flex-col gap-3">
            <Skeleton className="aspect-square rounded-panel" />
            <Skeleton className="h-4 w-3/4 rounded-tag" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
