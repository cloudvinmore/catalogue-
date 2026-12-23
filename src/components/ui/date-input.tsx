'use client';

import * as React from 'react';
import { Input } from '@/components/ui/form';
import { cn } from '@/lib/utils';

/**
 * A date field that reads "Select date" while it is empty. Browsers print their own mask there ("dd-----yyyy" in some locales), so the
 * mask is hidden until the field has a date or the keyboard is in it. The whole field opens the calendar. Works controlled,
 * uncontrolled (`defaultValue`) and with React Hook Form's `register`.
 */
export function DateInput({ className, placeholder = 'Select date', ref, onChange, value, defaultValue, ...props }: Omit<React.ComponentProps<'input'>, 'type'>) {
  const [typed, setTyped] = React.useState(Boolean(defaultValue));
  const filled = value !== undefined ? Boolean(value) : typed;
  const setRef = React.useCallback(
    (el: HTMLInputElement | null) => {
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
      // React Hook Form writes its default value through the ref.
      if (el?.value) setTyped(true);
    },
    [ref],
  );
  return (
    <span className="relative block min-w-0">
      <Input
        {...props}
        {...(value !== undefined ? { value } : { defaultValue })}
        ref={setRef}
        type="date"
        data-empty={filled ? undefined : ''}
        onChange={(e) => {
          setTyped(Boolean(e.target.value));
          onChange?.(e);
        }}
        className={cn('date-field peer tabular-nums', className)}
      />
      {filled ? null : (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-base text-muted peer-focus-visible:hidden md:text-[15px]">
          {placeholder}
        </span>
      )}
    </span>
  );
}
