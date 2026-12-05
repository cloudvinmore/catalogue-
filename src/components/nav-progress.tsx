'use client';

import { Suspense, useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { endNavProgress } from '@/lib/nav-progress';

/** Finishes the bar when the address has changed. It starts in src/instrumentation-client.ts, on every link and router.push. */
function Finish() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => endNavProgress(), [pathname, search]);
  return null;
}

export function NavProgress() {
  return (
    <>
      <div className="nav-progress bg-primary" aria-hidden />
      <Suspense fallback={null}>
        <Finish />
      </Suspense>
    </>
  );
}
