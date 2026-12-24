'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { TaskBar } from '@/components/ui/task-bar';
import { creditNoteRefProblem } from '@/lib/ops/credit-note';
import { recordCreditNote } from '../../actions';
import { OFFLINE_ERROR } from '@/lib/net-action';

/** Accounts enters the credit note's number and nothing else: there is no amount field on purpose (047). */
export function CreditNoteForm({ complaintId, stillOpen }: { complaintId: string; /** Teams with other work on the ticket; null when that is not known. */ stillOpen: string | null }) {
  const router = useRouter();
  const [ref, setRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);

  function ask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const problem = creditNoteRefProblem(ref);
    if (problem) return setError(problem);
    setAsking(true);
  }

  function save() {
    setAsking(false);
    start(async () => {
      const r = await recordCreditNote({ complaintId, reference: ref }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <form onSubmit={ask} noValidate aria-labelledby="credit-note" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div>
        <h2 id="credit-note" className="text-lg font-semibold">
          Credit note
        </h2>
        <p className="mt-1 text-sm text-pretty text-muted">Ask the person who approved it for the amount. It is not shown here.</p>
      </div>
      <Field label="Credit note number" hint="For example CN/2026-27/0142. The number only, no amount. The dealer sees it on their complaint.">
        <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} autoComplete="off" autoCapitalize="characters" spellCheck={false} name="credit-note-ref" disabled={pending} />
      </Field>
      <TaskBar
        width="max-w-2xl"
        status={
          error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null
        }
      >
        <Button type="submit" size="lg" disabled={pending} className="max-sm:flex-1">
          {pending ? 'Saving…' : 'Record credit note'}
        </Button>
      </TaskBar>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={save} title="Record this credit note?" confirmLabel="Record credit note">
        <p>
          <span className="font-semibold break-all text-ink" translate="no">{ref.trim()}</span>
        </p>
        <p>
          The dealer is told at once.{' '}
          {stillOpen === null ? 'The complaint closes unless other work on it is still open.' : stillOpen ? `The complaint stays open until ${stillOpen} finishes.` : 'This closes the complaint.'}
        </p>
      </ConfirmDialog>
    </form>
  );
}
