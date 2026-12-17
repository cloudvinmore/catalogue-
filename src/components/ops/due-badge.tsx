'use client';

import { useEffect, useState } from 'react';
import { complaintStamp } from '@/lib/complaints/shared';
import { isOverdue } from '@/lib/ops/triage';
import { cn } from '@/lib/utils';

/** "Due 18 Dec, 4:30 pm" until the time has passed, then "Overdue". Re-checked every minute while the screen is open. */
export function DueBadge({ dueAt, now: rendered, className }: { dueAt: string | null; now: number; className?: string }) {
  const [now, setNow] = useState(rendered);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  if (!dueAt) return null;
  return isOverdue(dueAt, now) ? (
    <span className={cn('shrink-0 rounded-full border border-danger/30 px-2.5 py-1 text-[11px] leading-none font-semibold text-danger', className)}>Overdue</span>
  ) : (
    <span className={cn('shrink-0 text-xs text-muted tabular-nums', className)}>Due {complaintStamp(dueAt)}</span>
  );
}
