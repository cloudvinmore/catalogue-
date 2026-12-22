'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { creditNoteRefProblem } from '@/lib/ops/credit-note';
import { recordCreditNote } from '../../actions';
import { OFFLINE_ERROR } from '@/lib/net-action';

/** Accounts enters the credit note's number and nothing else: there is no amount field on purpose (047). */
export function CreditNoteForm({ complaintId }: { complaintId: string }) {
  const router = useRouter();
  const [ref, setRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const problem = creditNoteRefProblem(ref);
    if (problem) return setError(problem);
    start(async () => {
      const r = await recordCreditNote({ complaintId, reference: ref }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} noValidate aria-labelledby="credit-note" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <h2 id="credit-note" className="font-display text-xl font-bold tracking-[-0.02em]">
        Credit note
      </h2>
      <Field label="Credit note number" hint="The number only, no amount. The dealer sees it on their complaint.">
        <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} autoComplete="off" autoCapitalize="characters" spellCheck={false} name="credit-note-ref" placeholder="CN/2026-27/0142…" disabled={pending} />
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : 'Record credit note and close'}
        </Button>
      </div>
    </form>
  );
}
