'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

/**
 * Two taps for actions that cannot be undone: the first arms it (and says what happens), the second does it.
 * Disarms itself after 6 seconds. Quieter than a modal and keyboard friendly.
 */
export function ConfirmButton({
  children,
  confirmLabel,
  onConfirm,
  busy,
  ...props
}: Omit<ButtonProps, 'onClick'> & { confirmLabel: string; onConfirm: () => void | Promise<void>; busy?: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 6000);
    return () => clearTimeout(t);
  }, [armed]);

  return (
    <Button
      {...props}
      disabled={props.disabled || busy}
      onClick={async () => {
        if (!armed) return setArmed(true);
        setArmed(false);
        await onConfirm();
      }}
      aria-live="polite"
    >
      {busy ? <Loader2 className="animate-spin" /> : null}
      {armed ? confirmLabel : children}
    </Button>
  );
}
