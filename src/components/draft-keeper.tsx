'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { staffDoorFor } from '@/lib/auth/portal';
import { DRAFT_FLAG, FLUSH_EVENT, clearDraft, loadDraft, purgeOtherUsers, saveDraft } from '@/lib/form-draft';
import { SESSION_ENDED_EVENT } from '@/lib/net';
import { safeNextPath } from '@/lib/utils';

const DraftOwner = createContext<string | null>(null);

/**
 * Mounted once by the internal layout. Purges every other person's drafts DURING the first client render (before any child
 * form's effect can try to restore), then tells forms whose drafts they may read.
 */
export function DraftKeeper({ userId, role, children }: { userId: string; role: string; children: React.ReactNode }) {
  // A 401 from any client request: keep the open forms, then sign in again (the owner at the owner door, never named to staff).
  useEffect(() => {
    let gone = false;
    const ended = () => {
      if (gone) return;
      gone = true;
      flushDrafts();
      const next = safeNextPath(window.location.pathname + window.location.search, '/');
      const door = staffDoorFor(role);
      window.location.assign(role === 'super_admin' ? '/owner/login?expired=1' : next === '/' ? `${door}?expired=1` : `${door}?expired=1&next=${encodeURIComponent(next)}`);
    };
    window.addEventListener(SESSION_ENDED_EVENT, ended);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, ended);
  }, [role]);
  useState(() => {
    if (typeof window !== 'undefined') {
      try {
        purgeOtherUsers(sessionStorage, userId);
      } catch {
        /* storage blocked */
      }
    }
    return null;
  });
  return <DraftOwner.Provider value={userId}>{children}</DraftOwner.Provider>;
}

/** Ask mounted forms to write their latest values now (before a lock or a sign-in redirect), and flag the door note. */
export function flushDrafts() {
  window.dispatchEvent(new Event(FLUSH_EVENT));
  try {
    if (Object.keys(sessionStorage).some((k) => k.startsWith('indfurn_draft:'))) sessionStorage.setItem(DRAFT_FLAG, '1');
  } catch {
    /* ignore */
  }
}

const SAVE_AFTER_MS = 500;

/**
 * Keep a long form's typed values across an idle lock or an ended session, for the SAME person only.
 * `values` = plain text / selections (never passwords, prices or files). `onRestore` runs once on mount when a draft exists.
 * Call `done()` after a successful save so the draft is gone.
 *
 * `values` may be an object (re-read on every render) or a getter. A getter form never re-renders for the draft: it calls
 * `touch()` when something changes (e.g. from react-hook-form's watch callback) and `flush()` on blur. Either way storage is
 * written once the typing pauses, and straight away on lock or when the tab hides.
 */
export function useFormDraft<T extends Record<string, unknown>>(route: string, values: T | (() => T), onRestore: (draft: Partial<T>) => void, enabled = true) {
  const userId = useContext(DraftOwner);
  const [restored, setRestored] = useState(false);
  const latest = useRef(values);
  latest.current = values;
  const lazy = typeof values === 'function';
  const restoreRef = useRef(onRestore);
  restoreRef.current = onRestore;
  const finished = useRef(false);
  const ready = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** A getter form has changes not yet stored. */
  const dirty = useRef(false);

  useEffect(() => {
    if (!userId || !enabled) return;
    const draft = loadDraft(sessionStorage, userId, route);
    if (draft) {
      restoreRef.current(draft as Partial<T>);
      setRestored(true);
    }
    ready.current = true;
  }, [userId, route, enabled]);

  const write = useCallback(() => {
    clearTimeout(timer.current);
    if (!userId || !enabled || finished.current || !ready.current) return;
    const current = latest.current;
    // Untouched getter forms store nothing, so opening a product never leaves a draft behind.
    if (typeof current === 'function') {
      if (!dirty.current) return;
      dirty.current = false;
      saveDraft(sessionStorage, userId, route, current());
    } else saveDraft(sessionStorage, userId, route, current);
  }, [userId, route, enabled]);

  const touch = useCallback(() => {
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(write, SAVE_AFTER_MS);
  }, [write]);

  // Debounced save while typing, plus an immediate one on lock / tab hide.
  const serialized = lazy ? '' : JSON.stringify(values);
  useEffect(() => {
    if (lazy) return;
    const t = setTimeout(write, SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [lazy, serialized, write]);
  // Leaving the page: don't lose the last half second.
  useEffect(
    () => () => {
      if (dirty.current) write();
    },
    [write],
  );
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') write();
    };
    window.addEventListener(FLUSH_EVENT, write);
    window.addEventListener('pagehide', write);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener(FLUSH_EVENT, write);
      window.removeEventListener('pagehide', write);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [write]);

  const discard = useCallback(() => {
    clearTimeout(timer.current);
    dirty.current = false;
    if (userId) clearDraft(sessionStorage, userId, route);
    setRestored(false);
  }, [userId, route]);
  const done = useCallback(() => {
    finished.current = true;
    if (userId) clearDraft(sessionStorage, userId, route);
    setRestored(false);
  }, [userId, route]);

  return { restored, discard, done, touch, flush: write };
}

/** "Restored your unsaved draft" with Discard. `onDiscard` should also reset the form's fields. */
export function DraftRestoredNote({ onDiscard, onDismiss }: { onDiscard: () => void; onDismiss?: () => void }) {
  return (
    <div role="status" className="tick-in flex items-center gap-3 rounded-card border border-line bg-tint/60 py-2 pr-2 pl-4 text-sm text-ink">
      <RotateCcw className="size-4 shrink-0 text-muted" aria-hidden />
      <p className="min-w-0 flex-1">Restored your unsaved draft.</p>
      <button type="button" onClick={onDiscard} className="press hit-44 inline-flex h-9 items-center rounded-full border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-tint">
        Discard draft
      </button>
      {onDismiss ? (
        <button type="button" onClick={onDismiss} aria-label="Keep draft and hide this note" className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink">
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
