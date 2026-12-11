'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/form';
import { COMPLAINT_DECISIONS, DECISION_LABEL, RECOMMENDATIONS, RECOMMENDATION_LABEL, needsPickup, type ComplaintDecision, type Recommendation } from '@/lib/complaints/shared';
import { removeComplaintFiles, uploadComplaintFile } from '@/lib/complaints/upload';
import { acknowledgeComplaint, closeComplaint, decideComplaint, submitInspection } from '../actions';

function Err({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm text-danger">
      {text}
    </p>
  ) : null;
}

/** One choice out of a few, all visible: native radios drawn as pills. */
function Choices<T extends string>({ legend, hint, name, options, labels, value, onChange, disabled }: { legend: string; hint?: string; name: string; options: readonly T[]; labels: Record<T, string>; value: T | ''; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-[13px] font-semibold text-ink-2">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o}
            className="press-sm relative inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink-2 hover:border-line-strong has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-on-primary has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
          >
            <input type="radio" name={name} value={o} checked={value === o} onChange={() => onChange(o)} className="sr-only" />
            {labels[o]}
          </label>
        ))}
      </div>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </fieldset>
  );
}

export function AcknowledgeButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await acknowledgeComplaint(id);
              if (!r.ok) return setError(r.error);
              router.refresh();
            })
          }
        >
          {pending ? 'Saving…' : 'Start inspection'}
        </Button>
      </div>
      <Err text={error} />
    </div>
  );
}

export function InspectionForm({ id, initial }: { id: string; initial?: { recommendation: Recommendation; notes: string | null } }) {
  const router = useRouter();
  const [recommendation, setRecommendation] = useState<Recommendation | ''>(initial?.recommendation ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!recommendation) return setError('Pick a recommendation.');
    setError(null);
    start(async () => {
      const paths: string[] = [];
      for (const p of photos) {
        const up = await uploadComplaintFile('inspections', p.blob, 'webp', 'image/webp');
        if (!up.ok) {
          await removeComplaintFiles(paths);
          return setError(up.error);
        }
        paths.push(up.path);
      }
      const r = await submitInspection({ id, recommendation, notes, photos: paths });
      if (!r.ok) {
        await removeComplaintFiles(paths);
        return setError(r.error);
      }
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <Choices legend="Recommendation" name="recommendation" options={RECOMMENDATIONS} labels={RECOMMENDATION_LABEL} value={recommendation} onChange={setRecommendation} disabled={pending} />
      <Field label="Inspection notes" hint="What you found.">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={2000} className="rounded-field py-3" />
      </Field>
      <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} label="Add inspection photo" />
      <Err text={error} />
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : 'Submit inspection'}
        </Button>
      </div>
    </form>
  );
}

export function DecisionPanel({ id, suggested }: { id: string; suggested: Recommendation | null }) {
  const router = useRouter();
  const [decision, setDecision] = useState<ComplaintDecision | ''>(suggested && suggested !== 'REJECT' ? suggested : '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // A decision cannot be taken back, so it is asked once more before anything is sent.
  const [asking, setAsking] = useState<'APPROVE' | 'REJECT' | null>(null);

  function ask(outcome: 'APPROVE' | 'REJECT') {
    setError(null);
    if (outcome === 'APPROVE' && !decision) return setError('Pick a decision first.');
    setAsking(outcome);
  }

  function run(outcome: 'APPROVE' | 'REJECT') {
    setAsking(null);
    start(async () => {
      const r = await decideComplaint(outcome === 'APPROVE' ? { id, outcome, decision: decision as ComplaintDecision, message } : { id, outcome, message });
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Choices
        legend="Decision"
        hint={decision && needsPickup(decision) ? 'The dealer gets a pickup QR for the collector.' : undefined}
        name="decision"
        options={COMPLAINT_DECISIONS}
        labels={DECISION_LABEL}
        value={decision}
        onChange={setDecision}
        disabled={pending}
      />
      <Field label="Message to the dealer" hint="Optional. The dealer reads this.">
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={500} className="rounded-field py-3" />
      </Field>
      <Err text={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={pending} onClick={() => ask('APPROVE')}>
          {pending ? 'Saving…' : 'Approve'}
        </Button>
        <Button size="lg" variant="outline" disabled={pending} onClick={() => ask('REJECT')}>
          Do not approve
        </Button>
      </div>
      <Sheet
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking === 'REJECT' ? 'Do not approve this complaint?' : 'Approve this complaint?'}
        note="The dealer sees the result at once. It cannot be changed afterwards."
        focusField={false}
      >
        {asking === 'APPROVE' && decision ? (
          <p className="text-sm">
            Decision: <span className="font-semibold">{DECISION_LABEL[decision]}</span>
            {needsPickup(decision) ? '. The dealer gets a pickup QR.' : ''}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => asking && run(asking)}>
            {asking === 'REJECT' ? 'Yes, do not approve' : 'Yes, approve'}
          </Button>
          <Button size="lg" variant="outline" onClick={() => setAsking(null)}>
            Go back
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

export function CloseButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await closeComplaint({ id });
              if (!r.ok) return setError(r.error);
              router.refresh();
            })
          }
        >
          {pending ? 'Closing…' : 'Close complaint'}
        </Button>
      </div>
      <Err text={error} />
    </div>
  );
}
