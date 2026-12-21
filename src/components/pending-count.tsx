'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { Inbox } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { cn } from '@/lib/utils';

const Count = createContext(0);
const SetCount = createContext<((n: number) => void) | null>(null);
const EVERY = 60_000;
/** Coming back to the tab asks again only if the number is older than this. */
const STALE_AFTER = 30_000;
/** Never two reads closer than this, unless something says the number changed (refreshPendingCounts). */
const COOLDOWN = 15_000;
const REFRESH_EVENT = 'indfurn:pending-refresh';

/** Ask every mounted live Pending badge to re-read `/api/pending/counts` right away. */
export function refreshPendingCounts() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REFRESH_EVENT));
}

/**
 * The live number for the dock badge and the top-bar button. It starts from the server render (`initial`; null = this person has
 * no Pending list) and is asked again only when something says it changed (refreshPendingCounts, or a server action that
 * re-renders the layout), when the tab comes back after 30 s, and every minute while it is visible. Page changes ask nothing.
 * Mounted once per layout; one read at a time.
 */
export function PendingCountProvider({ initial, children }: { initial: number | null; children: React.ReactNode }) {
  const enabled = initial !== null;
  const [total, setTotal] = useState(initial ?? 0);

  // A later server render with another number replaces it. Not on mount: a streamed PendingSeed (a child) may already have set the
  // number, and a parent's mount effect runs after its children's.
  const seen = useRef(initial);
  useEffect(() => {
    if (seen.current === initial) return;
    seen.current = initial;
    setTotal(initial ?? 0);
  }, [initial]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let asked = Date.now(); // the server render has just counted
    let reading = false;
    let changedMeanwhile = false; // forced while a read was running: its answer may be from before the change
    const load = async (forced = false) => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      if (reading) {
        changedMeanwhile ||= forced;
        return;
      }
      if (!forced && Date.now() - asked < COOLDOWN) return;
      reading = true;
      asked = Date.now();
      try {
        const res = await fetch('/api/pending/counts', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { total?: number };
        if (alive) setTotal(data.total ?? 0);
      } catch {
        // offline for a moment: keep the last number
      } finally {
        reading = false;
        if (changedMeanwhile && alive) {
          changedMeanwhile = false;
          void load(true);
        }
      }
    };
    const back = () => {
      if (Date.now() - asked > STALE_AFTER) void load();
    };
    const changed = () => void load(true);
    const timer = setInterval(() => void load(), EVERY);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    window.addEventListener(REFRESH_EVENT, changed);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
      window.removeEventListener(REFRESH_EVENT, changed);
    };
  }, [enabled]);

  return (
    <SetCount.Provider value={setTotal}>
      <Count.Provider value={total}>{children}</Count.Provider>
    </SetCount.Provider>
  );
}

/**
 * The server's count, streamed in after the shell has painted (the layout no longer waits for the Pending queries). Renders
 * nothing; a new number from a later server render (a server action that re-rendered the layout) replaces the old one.
 */
export function PendingSeed({ total }: { total: number }) {
  const set = useContext(SetCount);
  useEffect(() => set?.(total), [set, total]);
  return null;
}

export function usePendingTotal(): number {
  return useContext(Count);
}

/**
 * The top bar's way to the queue for everyone who has one: an icon with its count on phones, a labelled pill from 640px.
 * `hideWhenEmpty` (a salesperson's own dealers) shows it only while something waits.
 */
/**
 * `stacked`: Complaints shares the bar, so on tablets (768 to 1023px) the label sits under the icon and the full pill waits for 1024px.
 * `dockHasIt`: the dock already has a Pending tab with the same count, so phones (below 640px) drop this duplicate.
 */
export function PendingButton({ hideWhenEmpty = false, stacked = false, dockHasIt = false }: { hideWhenEmpty?: boolean; stacked?: boolean; dockHasIt?: boolean }) {
  const total = usePendingTotal();
  const active = usePathname().startsWith('/pending');
  if (hideWhenEmpty && !total) return null;
  return (
    <Link
      data-pending
      data-pending-dock={dockHasIt ? '' : undefined}
      href="/pending"
      aria-current={active ? 'page' : undefined}
      aria-label={total ? `Pending, ${total} waiting` : 'Pending'}
      title="Pending"
      className={cn(
        'press-sm relative flex size-11 shrink-0 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors',
        dockHasIt && 'max-sm:hidden',
        stacked
          ? 'md:max-lg:w-auto md:max-lg:min-w-11 md:max-lg:flex-col md:max-lg:gap-0.5 md:max-lg:px-1 lg:w-auto lg:border lg:px-3.5'
          : 'sm:w-auto sm:border sm:px-3.5',
        active
          ? cn('text-ink', stacked ? 'lg:border-primary/40 lg:bg-surface' : 'sm:border-primary/40 sm:bg-surface')
          : cn('text-ink-2 hover:text-ink', stacked ? 'lg:border-line lg:bg-surface/70 lg:hover:border-line-strong' : 'sm:border-line sm:bg-surface/70 sm:hover:border-line-strong'),
      )}
    >
      <Inbox className={cn('size-[18px]', active && 'text-primary')} strokeWidth={1.8} aria-hidden />
      <span className={cn('hidden', stacked ? 'text-[10px] leading-none font-medium md:inline lg:text-sm lg:leading-5 lg:font-semibold' : 'sm:inline')}>Pending</span>
      {total ? (
        <span aria-hidden className={cn('absolute -top-0.5 -right-1 flex', stacked ? 'lg:static' : 'sm:static')}>
          <CountBadge n={total} className={cn('ring-2 ring-surface', stacked ? 'lg:ring-0' : 'sm:ring-0')} />
        </span>
      ) : null}
    </Link>
  );
}
