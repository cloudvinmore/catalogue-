import { STAGE_PHONE } from '@/lib/gallery-stage';
import { LoadingRegion, Skeleton, SkeletonChips, SkeletonHeader, SkeletonListPanel } from '@/components/ui/skeleton';
import { TaskBarPending } from '@/components/ui/task-bar';
import { cn } from '@/lib/utils';

/*
 * Route loading screens. Each `loading.tsx` picks one, so a tap changes the screen at once while the server reads from Cloud.
 * Shapes only: nothing here knows who is signed in or what they may see. The dock and the product tiles
 * fetch these ahead of a tap (`nav-links.tsx`, `tap-link.tsx`), so never read data or name a customer, a price or a brand here.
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

/**
 * The page's own name, on screen from the first frame. Only for a title that is the same for everyone who can open the page. Hidden
 * from screen readers: the region already says "Loading …", and the page brings the real heading.
 */
function SkeletonTitle({ children }: { children: string }) {
  return (
    <p aria-hidden className="page-title min-w-0">
      {children}
    </p>
  );
}

/** Customers and Quotations: title and action, search, (tabs,) filters, then cards. No figures, so nothing to leak. */
export function CardListSkeleton({ label, title, tabs = false }: { label: string; title: string; tabs?: boolean }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-4 pb-24 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <SkeletonTitle>{title}</SkeletonTitle>
        <Skeleton className="h-11 w-36 rounded-full" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-12 min-w-0 flex-1 rounded-full" />
        <Skeleton className="h-12 w-12 shrink-0 rounded-full sm:w-28" />
      </div>
      {tabs ? (
        <div className="flex min-h-12 items-center border-b border-line-strong sm:gap-6 sm:px-6">
          {[0, 1].map((i) => (
            <span key={i} className="flex flex-1 justify-center sm:flex-none">
              <Skeleton className="h-4 w-24 rounded-tag" />
            </span>
          ))}
        </div>
      ) : null}
      <SkeletonChips count={4} />
      <div className="grid gap-2.5 md:grid-cols-2 md:gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-36 w-full rounded-card" />
        ))}
      </div>
    </LoadingRegion>
  );
}

/** Pending: its title and the two groups of queues. */
export function PendingSkeleton() {
  return (
    <LoadingRegion label="Loading pending items" className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-5 pb-24 lg:pb-10">
      <SkeletonTitle>Pending</SkeletonTitle>
      <div className="grid items-start gap-6 md:grid-cols-2">
        <SkeletonListPanel rows={4} />
        <SkeletonListPanel rows={3} />
      </div>
    </LoadingRegion>
  );
}

/** Product detail screen, spaced like `ProductShowcase` so nothing jumps when it arrives. Zero prices or text. */
export function ProductDetailSkeleton({ label = 'Loading product' }: { label?: string }) {
  return (
    <LoadingRegion label={label} className="mx-auto flex max-w-6xl flex-col gap-8">
      <div className="-mt-3 -mb-5 flex min-h-11 items-center md:m-0">
        <Skeleton className="h-5 w-28 rounded-tag" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 md:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)] md:gap-8 lg:gap-10 xl:gap-14">
        <div className="flex flex-col gap-2 md:gap-3">
          <Skeleton className={cn('rounded-gallery', STAGE_PHONE)} />
          <div className="hidden gap-2 sm:flex max-md:[@media(max-height:40rem)]:hidden">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="size-12 shrink-0 rounded-card md:size-16" />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2.5 md:gap-6 md:pt-1">
          <div className="flex flex-col gap-1 md:gap-2.5">
            <Skeleton className="h-4 w-32 rounded-tag md:h-5" />
            <Skeleton className="h-7 w-4/5 rounded-field sm:h-10 lg:h-11" />
          </div>
          <div className="border-y border-line py-2.5 md:py-4">
            <Skeleton className="h-6 w-40 rounded-tag md:h-8" />
          </div>
          <div className="flex flex-col gap-1.5 md:gap-3">
            <Skeleton className="h-5 w-28 rounded-tag" />
            <div className="-m-1 flex gap-x-1.5 p-1">
              {Array.from({ length: 3 }, (_, i) => (
                <span key={i} className="flex size-11 items-center justify-center">
                  <Skeleton className="size-8 rounded-tag" />
                </span>
              ))}
            </div>
          </div>
          {/* On a phone the actions are the bar on the bottom edge, not in the page. */}
          <div className="hidden gap-2.5 md:flex">
            <Skeleton className="h-12 w-40 rounded-full" />
            <Skeleton className="h-12 w-40 rounded-full" />
          </div>
        </div>
      </div>
    </LoadingRegion>
  );
}
