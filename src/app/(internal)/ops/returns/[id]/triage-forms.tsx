'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/form';
import { BUCKET_LABEL, TRIAGE_BUCKETS, type TriageBucket } from '@/lib/ops/triage';
import { confirmTriage, recommendTriage } from '../../actions';

/**
 * Receiving recommends one of the four buckets; the warehouse manager confirms one, the recommended one already picked.
 * Same form for both: only the wording and the action differ.
 */
export function TriageForm({ complaintId, mode, initial, initialNote }: { complaintId: string; mode: 'recommend' | 'confirm'; initial: TriageBucket | null; initialNote: string | null }) {
  const router = useRouter();
  const [bucket, setBucket] = useState<TriageBucket | null>(initial);
  const [note, setNote] = useState(initialNote ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const confirm = mode === 'confirm';

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (!bucket) return setError(confirm ? 'Pick what happens to the item.' : 'Pick what should happen to the item.');
    start(async () => {
      const r = await (confirm ? confirmTriage : recommendTriage)({ complaintId, bucket, note }).catch(() => ({ ok: false as const, error: 'No connection. Check the network and try again.' }));
      if (!r.ok) return setError(r.error);
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} noValidate aria-labelledby={`triage-${mode}`} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div>
        <h2 id={`triage-${mode}`} className="font-display text-xl font-bold tracking-[-0.02em]">
          {confirm ? 'Confirm what happens to it' : 'Check it in'}
        </h2>
        <p className="mt-1 text-sm text-pretty text-muted">
          {confirm ? 'This is final. The dealer is shown only that the item was received.' : 'Look at the item, then recommend what should happen to it. The warehouse manager confirms.'}
        </p>
      </div>
      <fieldset disabled={pending} className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">{confirm ? 'What happens to the item' : 'What should happen to the item'}</legend>
        {TRIAGE_BUCKETS.map((b) => (
          <label
            key={b}
            className="press-sm flex min-h-14 cursor-pointer items-start gap-3 rounded-field border border-line bg-surface p-3 transition-colors hover:bg-tint/55 has-checked:border-primary has-checked:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-primary"
          >
            <input type="radio" name={`bucket-${mode}`} value={b} checked={bucket === b} onChange={() => setBucket(b)} className="mt-0.5 size-[18px] shrink-0 accent-[var(--primary)]" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{BUCKET_LABEL[b].label}</span>
              <span className="mt-0.5 block text-xs text-pretty text-ink-2">{BUCKET_LABEL[b].description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field label="Note" hint={confirm ? 'Optional. Why, if you changed the recommendation.' : 'Optional. Condition of the item, missing parts.'}>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} disabled={pending} name={`note-${mode}`} className="rounded-field py-3" />
      </Field>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : confirm ? 'Confirm' : 'Send to warehouse manager'}
        </Button>
        <p role="status" className="text-sm text-muted">
          {saved && !pending ? 'Saved.' : ''}
        </p>
      </div>
    </form>
  );
}
