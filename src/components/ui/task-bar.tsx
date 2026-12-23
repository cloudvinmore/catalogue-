import { cn } from '@/lib/utils';

/**
 * One floating bar per screen. A screen with one job to finish (a form, a draft, a product on a phone) pins its own actions to the
 * bottom edge and marks them with `data-task-bar`; the dock and the shortlist bar carry `DOCK_ASIDE` and step aside while it is there.
 * `always` = at every size; `phone` = under 768px only, where the actions are pinned (from 768px they sit in the page).
 */
export const DOCK_ASIDE = '[body:has([data-task-bar=always])_&]:hidden max-md:[body:has([data-task-bar])_&]:hidden';

/** For a skeleton of a screen that will have the bar, so the dock does not show first and vanish. */
export const TaskBarPending = () => <span hidden data-task-bar="always" />;

const EDGE = 'border-t border-line bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-float';

/**
 * The bar of a form: full width on the bottom edge. Buttons are laid out right to left, so pass the primary one FIRST (it is also the
 * one Enter presses) and Cancel, in full words, last. `status` is the line above the buttons. The shell leaves room for the bar at the
 * end of the page, so nothing ends up behind it.
 */
export function TaskBar({ status, width = 'max-w-5xl', children }: { status?: React.ReactNode; /** The page's own column, so the buttons line up with it. */ width?: string; children: React.ReactNode }) {
  return (
    <div data-task-bar="always" className={cn('fixed inset-x-0 bottom-0 z-30 md:px-8 lg:px-12', EDGE)}>
      <div className={cn('mx-auto flex w-full flex-col gap-2', width)}>
        <div aria-live="polite" className="max-h-28 overflow-y-auto text-sm empty:hidden">
          {status}
        </div>
        <div className="flex flex-row-reverse flex-wrap items-center gap-2">{children}</div>
      </div>
    </div>
  );
}

/** A second button that does not fit beside the primary one and Cancel on a phone: it takes the row above them there. */
export const BAR_SECOND = 'max-sm:order-first max-sm:w-full';

/** The same bar for actions that sit in the page from 768px (a product, a draft). Give the element `data-task-bar="phone"`. */
export const PINNED_ON_PHONE =
  'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:border-line max-md:bg-surface max-md:px-4 max-md:pt-3 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:shadow-float';
