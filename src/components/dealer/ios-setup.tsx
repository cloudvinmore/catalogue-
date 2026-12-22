'use client';

import { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CopyButton } from '@/components/copy-button';
import { cn } from '@/lib/utils';

/**
 * iPhone and iPad only, and only in the browser: a Home Screen app cannot receive the invite link and does not share the
 * browser's registration, so the app has to be added BEFORE registering, with the invite code typed inside it.
 */
export function IosSetup({ code }: { code: string }) {
  const [show, setShow] = useState(false);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setShow(ios && !standalone);
  }, []);
  if (!show) return null;
  const shown = `${code.slice(0, 5)}-${code.slice(5)}`;

  return (
    <div className="mt-4 text-center">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} className="inline-flex min-h-11 items-center gap-1.5 rounded-field px-2 text-[13px] font-semibold text-ink-2">
        Using an iPhone or iPad? Read this first
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="fade-in mt-2 rounded-card border border-line bg-surface p-4 text-left text-sm text-ink-2">
          <p className="text-pretty">To use INDFURN from your Home Screen, set it up before you register:</p>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5">
            <li>Tap Share, then Add to Home Screen.</li>
            <li>Open INDFURN there and tap “Have an invitation code?”.</li>
            <li>Enter your invitation code.</li>
          </ol>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-base font-semibold tracking-[0.14em] text-ink tabular-nums select-all" translate="no">
              {shown}
            </span>
            <CopyButton text={shown} label="Copy code" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
