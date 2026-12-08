'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Inbox } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { cn } from '@/lib/utils';

export type LiveCounts = { total: number; stockPings: number };
const NONE: LiveCounts = { total: 0, stockPings: 0 };
const Counts = createContext<LiveCounts>(NONE);
const EVERY = 60_000;
/** Warehouse and the owner answer a waiting buyer: their number is asked more often. */
const EVERY_FOR_PINGS = 20_000;
/** Coming back to the tab asks again only if the number is older than this. */
const STALE_AFTER = 30_000;
const REFRESH_EVENT = 'indfurn:pending-refresh';

/** Ask every mounted live Pending badge to re-read `/api/pending/counts` right away. */
export function refreshPendingCounts() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REFRESH_EVENT));
}

/**
 * The live numbers for the dock badges and the top-bar button. It starts from the server render (`initial`; null = this person has
 * no Pending list) and is asked again only when something says it changed (refreshPendingCounts, or a server action that
 * re-renders the layout), when the tab comes back after 30 s, and every minute while it is visible (every 20 s for people who
 * answer stock pings). Page changes ask nothing.
 */
export function PendingCountProvider({ initial, answersPings, children }: { initial: LiveCounts | null; answersPings: boolean; children: React.ReactNode }) {
  const enabled = initial !== null;
  const [counts, setCounts] = useState(initial ?? NONE);
  const startTotal = initial?.total ?? 0;
  const startPings = initial?.stockPings ?? 0;

  useEffect(() => setCounts({ total: startTotal, stockPings: startPings }), [startTotal, startPings]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let asked = Date.now(); // the server render has just counted
    const load = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      asked = Date.now();
      try {
        const res = await fetch('/api/pending/counts', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as Partial<LiveCounts>;
        if (alive) setCounts({ total: data.total ?? 0, stockPings: data.stockPings ?? 0 });
      } catch {
        // offline for a moment: keep the last number
      }
    };
    const back = () => {
      if (Date.now() - asked > STALE_AFTER) void load();
    };
    const timer = setInterval(load, answersPings ? EVERY_FOR_PINGS : EVERY);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    window.addEventListener(REFRESH_EVENT, load);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
      window.removeEventListener(REFRESH_EVENT, load);
    };
  }, [enabled, answersPings]);

  return <Counts.Provider value={counts}>{children}</Counts.Provider>;
}

export function usePendingTotal(): number {
  return useContext(Counts).total;
}

/** Stock pings waiting for an answer: always 0 unless this person answers them. */
export function useStockPingCount(): number {
  return useContext(Counts).stockPings;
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
