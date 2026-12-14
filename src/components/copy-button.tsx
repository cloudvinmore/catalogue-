'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IconSwap } from '@/components/motion/icon-swap';
import { Button, type ButtonProps } from '@/components/ui/button';

/** Copies a value and says so for two seconds. "Copied" shows only when the clipboard really took it. */
export function CopyButton({ text, label, ...props }: Omit<ButtonProps, 'onClick' | 'children'> & { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 2400);
    return () => clearTimeout(t);
  }, [state]);

  return (
    <Button
      variant="outline"
      {...props}
      onClick={() => {
        // No clipboard on a plain-http address.
        if (!navigator.clipboard) return setState('failed');
        navigator.clipboard.writeText(text).then(
          () => setState('copied'),
          () => setState('failed'),
        );
      }}
    >
      <IconSwap swapKey={state === 'copied' ? 'done' : 'copy'}>{state === 'copied' ? <Check /> : <Copy />}</IconSwap>
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Press and hold to copy' : label}</span>
    </Button>
  );
}
