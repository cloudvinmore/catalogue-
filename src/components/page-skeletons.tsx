import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader, SkeletonListPanel } from '@/components/ui/skeleton';
import { TaskBarPending } from '@/components/ui/task-bar';
import { cn } from '@/lib/utils';

/*
 * Route loading screens. Each `loading.tsx` picks one, so a tap changes the screen at once while the server reads from Cloud.
 * Shapes only: nothing here knows who is signed in or what they may see.
 */

/** Title, filter pills and one list panel: queues, team, leads. */
export function ListPageSkeleton({ label, narrow = false, thumb = false }: { label: string; narrow?: boolean; thumb?: boolean }) {
  return (
    <LoadingRegion label={label} className={cn('flex flex-col gap-4 pb-24 lg:pb-10', narrow && 'mx-auto w-full max-w-3xl')}>
      <SkeletonHeader />
      <SkeletonChips count={4} />
      <SkeletonListPanel rows={5} thumb={thumb} />
    </LoadingRegion>
  );
}

/** Title and a few stacked cards: account, settings, scan. */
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
export function FormPageSkeleton({ label, bar = false }: { label: string; /** The screen pins its own action bar: the dock is gone from the first frame. */ bar?: boolean }) {
  return (
    <LoadingRegion label={label} className="mx-auto flex w-full max-w-2xl flex-col gap-5 pb-24 lg:pb-10">
      {bar ? <TaskBarPending /> : null}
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

/** Customers and Quotations: title and action, search, the metric strip, filters, then cards. No figures, so nothing to leak. */
export function CardListSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-40 rounded-field" />
        <Skeleton className="h-11 w-36 rounded-full" />
      </div>
      <Skeleton className="h-12 w-full rounded-full" />
      <SkeletonChips count={4} />
      <div className="grid gap-3 xl:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-60 w-full rounded-panel sm:h-48" />
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Product detail screen: back link, square gallery photo, colour dots, title and action buttons. Zero prices or text. */
export function ProductDetailSkeleton({ label = 'Loading product' }: { label?: string }) {
  return (
    <LoadingRegion label={label} className="mx-auto flex max-w-6xl flex-col gap-6 pb-24 lg:pb-10">
      <Skeleton className="h-6 w-28 rounded-tag" />
      <div className="grid gap-6 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] md:gap-10">
        <div className="flex flex-col gap-3">
          <Skeleton className="aspect-square w-full rounded-gallery" />
          <div className="hidden gap-2 sm:flex">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="size-14 shrink-0 rounded-field" />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-4 w-24 rounded-tag" />
          <Skeleton className="h-9 w-4/5 rounded-panel" />
          <Skeleton className="h-6 w-36 rounded-tag" />
          <SkeletonChips count={4} />
          <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
            <Skeleton className="h-11 w-full rounded-full sm:w-44" />
            <Skeleton className="h-11 w-full rounded-full sm:w-44" />
          </div>
          <Skeleton className="mt-4 h-36 w-full rounded-card" />
        </div>
      </div>
    </LoadingRegion>
  );
}
