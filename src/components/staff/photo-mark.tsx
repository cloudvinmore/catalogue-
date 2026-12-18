import { cn } from '@/lib/utils';

/**
 * The forensic mark inside one product photo frame (staff catalogue tiles and the product page gallery). It draws nothing of its own:
 * the tile is the CSS variable `--staff-wm-photo`, set once on the page's `<main>` by the layout (`staffWatermarkVars`), so a grid of
 * tiles carries one shared string instead of one per card. One empty rotated sheet per photo, no text node, never takes a touch.
 * Put it inside a `relative` frame; the frame's own clipping rounds it, or pass the frame's radius as `className`.
 */
export function PhotoMark({ className }: { className?: string }) {
  return (
    <span aria-hidden data-staff-wm="photo" className={cn('pointer-events-none absolute inset-0 overflow-hidden select-none', className)}>
      {/* 170% of the frame covers it at any ratio once the sheet is turned. */}
      <span className="staff-wm-sheet absolute top-1/2 left-1/2 size-[170%] -translate-x-1/2 -translate-y-1/2 -rotate-[28deg]" />
    </span>
  );
}
