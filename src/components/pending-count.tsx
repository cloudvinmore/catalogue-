'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { BellState } from '@/lib/notifications/shared';

const Count = createContext(0);
const NO_BELL: BellState = { due: 0, unread: 0 };
const Bell = createContext<BellState>(NO_BELL);
const WorkspaceCounts = createContext<Record<string, number>>({});
const EMPTY_COUNTS: Record<string, number> = {};
type Setters = {
  total: (n: number) => void;
  bell: React.Dispatch<React.SetStateAction<BellState>>;
  workspace: (next: Record<string, number>) => void;
};
const Setter = createContext<Setters | null>(null);
const EVERY = 180_000;
/** Coming back to the tab asks again only if the number is older than this. */
const STALE_AFTER = 30_000;
/** Never two reads closer than this, unless something says the number changed (refreshPendingCounts). */
const COOLDOWN = 15_000;
const REFRESH_EVENT = 'indfurn:pending-refresh';

/** Ask every mounted live Pending badge (and the Bell) to re-read `/api/pending/counts` right away. */
export function refreshPendingCounts() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REFRESH_EVENT));
}

/**
 * The live numbers for the dock's Pending badge and the Bell. Both start from the server render (`PendingSeed`). With a Pending
 * list (`initial` not null) they are asked again only when something says they changed (refreshPendingCounts, or a server action
 * that re-renders the layout), when the tab comes back after 30 s, and every minute while it is visible. Page changes ask
 * nothing. Without one (and in the dealer app) nothing is ever polled: the Bell follows later server renders, which
 * NotificationBridge asks for. Mounted once per layout; one read at a time.
 */
export function PendingCountProvider({ initial, children }: { initial: number | null; children: React.ReactNode }) {
  const enabled = initial !== null;
  const [total, setTotal] = useState(initial ?? 0);
  const [bell, setBell] = useState<BellState>(NO_BELL);
  const [workspace, setWorkspace] = useState<Record<string, number>>(EMPTY_COUNTS);
  const [setters] = useState<Setters>(() => ({ total: setTotal, bell: setBell, workspace: setWorkspace }));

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
        const data = (await res.json()) as { total?: number; bell?: BellState };
        if (!alive) return;
        setTotal(data.total ?? 0);
        if (data.bell !== undefined) setBell(data.bell);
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
    <Setter.Provider value={setters}>
      <Count.Provider value={total}>
        <Bell.Provider value={bell}>
          <WorkspaceCounts.Provider value={workspace}>{children}</WorkspaceCounts.Provider>
        </Bell.Provider>
      </Count.Provider>
    </Setter.Provider>
  );
}

/**
 * The server's numbers, streamed in after the shell has painted (the layout does not wait for those queries). Renders nothing.
 * `at` is the render's own time: a later server render replaces the numbers even when they equal the last ones it sent, since the
 * browser may have changed them since (alerts read).
 */
export function PendingSeed({ total, bell, workspace, at }: { total?: number; bell: BellState; workspace?: Record<string, number>; at: number }) {
  const set = useContext(Setter);
  const { due, unread } = bell;
  useEffect(() => {
    if (total !== undefined) set?.total(total);
    set?.bell({ due, unread });
    if (workspace) set?.workspace(workspace);
  }, [set, total, due, unread, workspace, at]);
  return null;
}

export function usePendingTotal(): number {
  return useContext(Count);
}

/** Real waiting counts for Workspace dialog tiles, keyed by destination href. */
export function useWorkspaceCounts(): Record<string, number> {
  return useContext(WorkspaceCounts);
}

/** The Bell's face, and the way to change it after alerts were read (no-op outside the provider). */
export function useBell(): { bell: BellState; setBell: (next: React.SetStateAction<BellState>) => void } {
  const set = useContext(Setter);
  return { bell: useContext(Bell), setBell: set?.bell ?? noop };
}

function noop() {}
