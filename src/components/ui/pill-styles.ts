/**
 * How a choice looks, so the filled dark button stays the one primary action on a screen (DESIGN.md, one control per job).
 * Filters: a soft tint of the palette with a firm edge. A switch between views: a sunken tray with one raised pill.
 */
export const FILTER_ON = 'border-primary/45 bg-primary/[0.1] font-semibold text-ink';
/** The same look for a gliding fill behind the pill's text. */
export const FILTER_FILL = 'absolute inset-0 -z-10 rounded-full bg-primary/[0.1] ring-1 ring-inset ring-primary/45';
export const TRAY = 'rounded-full border border-line bg-tint/80 p-1';
export const TRAY_FILL = 'absolute inset-0 -z-10 rounded-full bg-surface shadow-sm ring-1 ring-line-strong/70';
