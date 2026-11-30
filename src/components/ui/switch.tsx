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
        'relative h-7 w-12 shrink-0 rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-45',
        checked ? 'border-ink bg-ink' : 'border-line-strong bg-paper',
        className,
      )}
      {...props}
    >
      <span className={cn('absolute top-0.5 left-0.5 size-5.5 rounded-full shadow-sm transition-transform', checked ? 'translate-x-5 bg-white' : 'translate-x-0 bg-line-strong')} />
    </button>
  );
}
