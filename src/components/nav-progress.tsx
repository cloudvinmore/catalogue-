'use client';

import { startTransition, Suspense, useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { endNavProgress, NAV_START_EVENT } from '@/lib/nav-progress';

/** Finishes the bar when the address has changed. It starts in src/instrumentation-client.ts, on every link and router.push. */
function Finish() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => endNavProgress(), [pathname, search]);
  return null;
}

/** Milliseconds between nudges; the last one repeats until the bar ends (`endNavProgress` gives up after 15 s). */
const NUDGES = [250, 350, 500, 800, 1200];

/**
 * React sometimes misses the signal that the next page has arrived (a filter or tab on the same screen, mostly): the page is
 * loaded, yet the old one stays until anything else on screen changes. While a page change is under way this makes that change:
 * an update of its own empty state, which makes React look again. Inside a transition, so it never interrupts a render.
 */
function Nudge() {
  const [, setTick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const plan = (i: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.documentElement.dataset.nav !== 'loading') return;
        startTransition(() => setTick((n) => n + 1));
        plan(i + 1);
      }, NUDGES[Math.min(i, NUDGES.length - 1)]);
    };
    const begin = () => plan(0);
    window.addEventListener(NAV_START_EVENT, begin);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(NAV_START_EVENT, begin);
    };
  }, []);
  return null;
}

export function NavProgress() {
  return (
    <>
      <div className="nav-progress bg-primary" aria-hidden />
      <Nudge />
      <Suspense fallback={null}>
        <Finish />
      </Suspense>
    </>
  );
}
