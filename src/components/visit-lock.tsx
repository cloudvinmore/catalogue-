'use client';

import { OFFLINE_ERROR } from '@/lib/net-action';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Lock } from 'lucide-react';
import { endActiveVisit } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { visitLockLabel, visitLockNote, type VisitLock } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

/** "Attended by <Name>" / "Open on your other device". */
export function VisitLockPill({ lock, className }: { lock: VisitLock; className?: string }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent/35 bg-accent/[0.08] px-2.5 py-0.5 text-xs font-semibold text-ink', className)}>
      <Lock className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{visitLockLabel(lock)}</span>
    </span>
  );
}

/** The pill and what to do about it, in place of the start action. */
export function VisitLockNotice({ lock, className, children }: { lock: VisitLock; className?: string; children?: React.ReactNode }) {
  return (
    <div role="status" className={cn('flex flex-col items-start gap-2 rounded-card border border-line-strong bg-surface p-4', className)}>
      <VisitLockPill lock={lock} />
      <p className="text-sm text-ink-2">{visitLockNote(lock)}</p>
      {children}
    </div>
  );
}

/** Owner and team manager only (the page decides who sees it, the database who may): frees a customer left open. */
export function EndActiveVisitButton({ lock, customerId, customerName }: { lock: VisitLock; customerId: string; customerName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function confirm() {
    setError(null);
    start(async () => {
      const res = await endActiveVisit(lock.visitId, customerId).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!res.ok) return setError(res.error);
      setOpen(false);
      showFlash(`Released ${customerName}`);
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="hit-44 inline-flex min-h-10 items-center text-sm font-medium text-muted underline underline-offset-4 transition-colors hover:text-danger"
      >
        Release customer
      </button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Release this customer?"
        size="sm"
        busy={pending}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirm} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Release
            </Button>
          </DialogActions>
        }
      >
        <p className="text-sm text-ink">
          {lock.own
            ? `${customerName} is open on your other device. Release them so they can be attended here?`
            : `${lock.handlerName} is attending ${customerName}. Release them so someone else can?`}{' '}
          Use this only if they were left open in error.
        </p>
        {error ? <Alert tone="error">{error}</Alert> : null}
      </FloatingDialog>
    </>
  );
}
