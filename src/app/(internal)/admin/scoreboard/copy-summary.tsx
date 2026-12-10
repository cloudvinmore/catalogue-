'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IconSwap } from '@/components/motion/icon-swap';
import { Button } from '@/components/ui/button';

/** Copies the day's summary (built on the server) to paste anywhere. "Copied" shows only when the clipboard took it. */
export function CopySummary({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), 3000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed'); // no permission, or not a secure address
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="status" className="text-xs font-medium text-danger">
        {state === 'failed' ? 'Could not copy. Open this page over https and try again.' : ''}
      </p>
      <Button type="button" variant="outline" onClick={() => void copy()}>
        <IconSwap swapKey={state === 'copied' ? 'done' : 'copy'}>{state === 'copied' ? <Check /> : <Copy />}</IconSwap>
        {state === 'copied' ? 'Copied' : label}
      </Button>
    </div>
  );
}
