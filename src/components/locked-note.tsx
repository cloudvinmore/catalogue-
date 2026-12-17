'use client';

import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { DRAFT_KEPT_MESSAGE, LOCK_MESSAGE, type ExitReason } from '@/lib/idle';
import { DRAFT_FLAG, anyDraft } from '@/lib/form-draft';
import { PUSH_SAVED_KEY } from '@/lib/notifications/shared';
import { clearRecentlyViewed } from '@/lib/recently-viewed-storage';
import { clearShortlist } from '@/lib/shortlist-storage';

/**
 * On both sign-in doors: forgets old activity times (so a fresh sign-in starts a fresh clock), the last person's shortlist and their recently viewed products, says why the screen locked,
 * and when a form draft was kept on this device, that it will come back for the same person. Drafts themselves are NOT read
 * or purged here: the app shell purges other people's drafts once the next person is signed in (src/lib/form-draft.ts).
 */
export function LockedNote({ reason }: { reason: ExitReason | null }) {
  const [kept, setKept] = useState(false);
  useEffect(() => {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('indfurn_last_active:')) sessionStorage.removeItem(key);
    if (reason && sessionStorage.getItem(DRAFT_FLAG) && anyDraft(sessionStorage)) setKept(true);
    sessionStorage.removeItem(DRAFT_FLAG);
    sessionStorage.removeItem(PUSH_SAVED_KEY); // the next sign-in saves this browser's alerts again
    clearShortlist();
    clearRecentlyViewed();
  }, [reason]);
  if (!reason) return null;
  return (
    <div role="status" className="mb-4 flex items-start gap-2.5 rounded-card border border-gold/40 bg-gold-soft/50 p-3.5 text-sm text-ink">
      <Lock className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
      <div>
        <p>{LOCK_MESSAGE[reason]}</p>
        {kept ? <p className="mt-1 text-[13px] text-ink-2">{DRAFT_KEPT_MESSAGE}</p> : null}
      </div>
    </div>
  );
}

/** "Lock now" for handing a shared tablet to someone else; IdleLock does the work. */
export function LockNowButton({ className, children, label }: { className: string; children: React.ReactNode; label?: string }) {
  return (
    <button type="button" aria-label={label} title={label} data-idle-keep onClick={() => window.dispatchEvent(new Event('indfurn:lock'))} className={className}>
      {children}
    </button>
  );
}
