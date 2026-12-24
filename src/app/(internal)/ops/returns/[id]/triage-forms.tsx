'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/form';
import { TaskBar } from '@/components/ui/task-bar';
import { BUCKET_LABEL, TRIAGE_BUCKETS, type TriageBucket } from '@/lib/ops/triage';
import { confirmTriage, recommendTriage } from '../../actions';
import { OFFLINE_ERROR } from '@/lib/net-action';

/**
 * Receiving recommends one of the four buckets; the warehouse manager confirms one, the recommended one already picked.
 * Same form for both: only the wording and the action differ. `bar`: it is the only form on the page, so its button is the page's bar.
 */
export function TriageForm({ complaintId, mode, initial, initialNote, bar }: { bar: boolean; complaintId: string; mode: 'recommend' | 'confirm'; initial: TriageBucket | null; initialNote: string | null }) {
  const router = useRouter();
  const [bucket, setBucket] = useState<TriageBucket | null>(initial);
  const [note, setNote] = useState(initialNote ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const confirm = mode === 'confirm';
  const [asking, setAsking] = useState(false);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (!bucket) return setError(confirm ? 'Select the outcome.' : 'Select the recommended outcome.');
    // The warehouse manager's answer is final, so it is asked once more. A recommendation can still be changed.
    if (confirm) return setAsking(true);
    save();
  }

  function save() {
    setAsking(false);
    if (!bucket) return;
    start(async () => {
      const r = await (confirm ? confirmTriage : recommendTriage)({ complaintId, bucket, note }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!r.ok) return setError(r.error);
      setSaved(true);
      router.refresh();
    });
  }

  const status = error ? (
    <p role="alert" className="text-danger">
      {error}
    </p>
  ) : saved && !pending ? (
    <p className="text-muted">Saved.</p>
  ) : null;
  const button = (
    <Button type="submit" size="lg" disabled={pending} className={bar ? 'max-sm:flex-1' : undefined}>
      {pending ? 'Saving…' : confirm ? 'Confirm' : 'Send to warehouse manager'}
    </Button>
  );

  return (
    <form onSubmit={submit} noValidate aria-labelledby={`triage-${mode}`} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div>
        <h2 id={`triage-${mode}`} className="text-lg font-semibold">
          {confirm ? 'Confirm outcome' : 'Check in return'}
        </h2>
        <p className="mt-1 text-sm text-pretty text-muted">
          {confirm ? 'This is final. The dealer is shown only that the item was received.' : 'Inspect the item and recommend an outcome for the warehouse manager.'}
        </p>
      </div>
      <fieldset disabled={pending} className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">{confirm ? 'Outcome' : 'Recommended outcome'}</legend>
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
      <Field label="Note (optional)" hint={confirm ? 'Why, if you changed the recommendation.' : 'Condition of the item, missing parts.'}>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} disabled={pending} name={`note-${mode}`} className="rounded-field py-3" />
      </Field>
      {bar ? (
        <TaskBar width="max-w-2xl" status={status}>
          {button}
        </TaskBar>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <div aria-live="polite" className="text-sm empty:hidden">
            {status}
          </div>
          {button}
        </div>
      )}
      {confirm ? (
        <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={save} title="Confirm this outcome?" confirmLabel="Confirm">
          <p className="font-semibold text-ink">{bucket ? BUCKET_LABEL[bucket].label : ''}</p>
          <p>This is final. The return is recorded as received.</p>
        </ConfirmDialog>
      ) : null}
    </form>
  );
}
