import * as React from 'react';
import { cn } from '@/lib/utils';

/** Accessible on/off switch (role="switch"). Controlled: pass `checked` and `onCheckedChange`. */
export function Switch({
  checked,
  onCheckedChange,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'onChange' | 'role' | 'aria-checked'> & { checked: boolean; onCheckedChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200 after:absolute after:inset-x-0 after:-inset-y-[9px] after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45",
        // Off keeps the `field` ring (3:1 on white, WCAG 1.4.11; the lighter `line-strong` is about 1.8:1). A locked switch reads
        // flatter than an off one: dashed, no thumb shadow, no ring colour.
        checked
          ? 'border-primary bg-primary disabled:border-dashed disabled:opacity-60 disabled:[&>span]:shadow-none'
          : 'border-field bg-tint disabled:border-dashed disabled:border-line disabled:bg-soft disabled:opacity-60 disabled:[&>span]:shadow-none',
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 size-5.5 rounded-full bg-surface shadow-[0_1px_3px_color-mix(in_srgb,var(--shadow-tint)_22%,transparent)] transition-transform duration-200 ease-[var(--ease-out)]',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  );
}
