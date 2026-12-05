'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Inbox } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { cn } from '@/lib/utils';

const PendingTotal = createContext(0);
const EVERY = 60_000;
const REFRESH_EVENT = 'indfurn:pending-refresh';

/** Ask every mounted live Pending badge to re-read `/api/pending/counts` right away. */
export function refreshPendingCounts() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REFRESH_EVENT));
}

/**
 * One live number for the dock badge and the top-bar button. It starts from the server render (`initial`; null = this person has
 * no Pending list) and is asked again on each page change, when the tab comes back, and every minute while it is visible.
 */
export function PendingCountProvider({ initial, children }: { initial: number | null; children: React.ReactNode }) {
  const enabled = initial !== null;
  const [total, setTotal] = useState(initial ?? 0);
  const pathname = usePathname();
  const first = useRef(true);
  const load = useRef<() => void>(() => {});

  useEffect(() => setTotal(initial ?? 0), [initial]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    load.current = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      try {
        const res = await fetch('/api/pending/counts', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { total?: number };
        if (alive) setTotal(data.total ?? 0);
      } catch {
        // offline for a moment: keep the last number
      }
    };
    const again = () => load.current();
    const timer = setInterval(again, EVERY);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    window.addEventListener(REFRESH_EVENT, again);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
      window.removeEventListener(REFRESH_EVENT, again);
    };
  }, [enabled]);

  useEffect(() => {
    // The first render already carries the server's number.
    if (first.current) first.current = false;
    else load.current();
  }, [pathname]);

  return <PendingTotal.Provider value={total}>{children}</PendingTotal.Provider>;
}

export function usePendingTotal(): number {
  return useContext(PendingTotal);
}

/** The top bar's way to the queue for everyone who has one: an icon with its count on phones, a labelled pill from 640px. */
export function PendingButton() {
  const total = usePendingTotal();
  const active = usePathname().startsWith('/pending');
  return (
    <Link
      href="/pending"
      aria-current={active ? 'page' : undefined}
      aria-label={total ? `Pending, ${total} waiting` : 'Pending'}
      className={cn(
        'press-sm relative flex size-11 shrink-0 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors sm:w-auto sm:border sm:px-3.5',
        active ? 'text-ink sm:border-primary/40 sm:bg-surface' : 'text-ink-2 hover:text-ink sm:border-line sm:bg-surface/70 sm:hover:border-line-strong',
      )}
    >
      <Inbox className={cn('size-[18px]', active && 'text-primary')} strokeWidth={1.8} aria-hidden />
      <span className="hidden sm:inline">Pending</span>
      {total ? (
        <span aria-hidden className="absolute top-0.5 right-0 flex sm:static">
          <CountBadge n={total} className="ring-2 ring-surface sm:ring-0" />
        </span>
      ) : null}
    </Link>
  );
}
