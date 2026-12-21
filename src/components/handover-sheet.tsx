'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { handOverVisit, listHandoverTargets, type HandoverTarget } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';

/** "Handover customer": pick a colleague, confirm, and the visit moves to their screen. `className` styles the trigger for its place. */
export function HandoverSheet({ customerName, className }: { customerName: string; className: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState<HandoverTarget[] | null>(null);
  const [chosen, setChosen] = useState<HandoverTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function show() {
    setOpen(true);
    setChosen(null);
    setTargets(null);
    setError(null);
    start(async () => {
      const res = await listHandoverTargets().catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
      if (res.ok) setTargets(res.data);
      else setError(res.error);
    });
  }

  function confirm() {
    if (!chosen) return;
    setError(null);
    start(async () => {
      const res = await handOverVisit(chosen.id).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
      if (!res.ok) return setError(res.error);
      setOpen(false);
      showFlash(`Handed to ${chosen.full_name}`);
      router.push('/');
    });
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={show} className={className}>
        Handover<span className="hidden sm:inline">&nbsp;customer</span>
      </button>
      <FloatingDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Handover customer"
        busy={pending && !!chosen}
        focusSelector={null}
        footer={
          chosen ? (
            <div className="flex flex-col gap-2">
              {error ? (
                <p role="alert" className="text-sm font-normal text-danger">
                  {error}
                </p>
              ) : null}
              <DialogActions>
                <Button variant="ghost" onClick={() => setChosen(null)} disabled={pending}>
                  Choose someone else
                </Button>
                <Button onClick={confirm} disabled={pending}>
                  {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Hand over
                </Button>
              </DialogActions>
            </div>
          ) : undefined
        }
      >
        {chosen ? (
          <p className="text-sm font-normal text-ink">
            Hand {customerName} to {chosen.full_name}? Your screen will end this visit.
          </p>
        ) : targets === null ? (
          error ? null : (
            <p className="flex items-center gap-2 text-sm font-normal text-muted">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Loading colleagues…
            </p>
          )
        ) : targets.length === 0 ? (
          <p className="text-sm font-normal text-muted">No colleague can attend customers right now. Ask the owner to switch on “Customers and visits” for them.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {targets.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setChosen(t)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-card border border-line px-4 py-2.5 text-left transition-colors hover:bg-tint">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{t.full_name}</span>
                    {t.designation ? <span className="block truncate text-xs font-normal text-muted">{t.designation}</span> : null}
                  </span>
                  {t.can_quote ? null : <span className="shrink-0 rounded-full border border-line bg-tint px-2.5 py-0.5 text-xs font-medium text-ink-2">Visit only</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && !chosen ? (
          <p role="alert" className="text-sm font-normal text-danger">
            {error}
          </p>
        ) : null}
      </FloatingDialog>
    </>
  );
}
