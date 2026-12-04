'use client';

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from '@/components/ui/form';
import { cn } from '@/lib/utils';

/**
 * Password field with a show / hide toggle on the right (44px target). The toggle is `type="button"` so it never submits,
 * keeps focus in the field, and only changes how the text is drawn: the value, name and autocomplete stay the same.
 * `revealed` / `onRevealedChange` let a form share one toggle state across "new" and "again" fields.
 */
export function PasswordInput({
  className,
  revealed,
  onRevealedChange,
  ref,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & { revealed?: boolean; onRevealedChange?: (v: boolean) => void }) {
  const [own, setOwn] = React.useState(false);
  const shown = revealed ?? own;
  const inner = React.useRef<HTMLInputElement | null>(null);
  const setRefs = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as React.RefObject<HTMLInputElement | null>).current = el;
  };
  function toggle() {
    const next = !shown;
    if (onRevealedChange) onRevealedChange(next);
    else setOwn(next);
    inner.current?.focus({ preventScroll: true });
  }
  return (
    <div className="relative">
      <Input ref={setRefs} type={shown ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" autoCorrect="off" className={cn('pr-12', className)} {...props} />
      <button
        type="button"
        onClick={toggle}
        onMouseDown={(e) => e.preventDefault()}
        aria-label={shown ? 'Hide password' : 'Show password'}
        aria-pressed={shown}
        disabled={props.disabled}
        className="hit-44 absolute top-1/2 right-1 flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink disabled:opacity-50"
      >
        {shown ? <EyeOff className="size-[18px]" strokeWidth={1.8} aria-hidden /> : <Eye className="size-[18px]" strokeWidth={1.8} aria-hidden />}
      </button>
    </div>
  );
}
