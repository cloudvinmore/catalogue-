'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { EyeOff } from 'lucide-react';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Input, Textarea } from '@/components/ui/form';
import type { ComplaintDetail } from '@/lib/complaints/internal';
import {
  CHARGE_MODES,
  CHARGE_MODE_LABEL,
  COMPLAINT_DECISIONS,
  DECISION_LABEL,
  PRIORITIES,
  PRIORITY_LABEL,
  RECOMMENDATIONS,
  RECOMMENDATION_LABEL,
  SERVICE_LOCATIONS,
  SERVICE_LOCATION_HINT,
  SERVICE_LOCATION_LABEL,
  SERVICE_MODES,
  SERVICE_MODE_LABEL,
  type ChargeMode,
  type ComplaintDecision,
  type Priority,
  type ServiceLocation,
  type ServiceMode,
} from '@/lib/complaints/shared';
import { formatINR } from '@/lib/money';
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
          {pending ? 'Saving…' : 'I’m on it'}
        </Button>
      </div>
      <Err text={error} />
    </div>
  );
}

/** '' is an empty box, null when it is not a number. */
function parseCost(raw: string): { ok: true; value: number | null } | { ok: false } {
  const s = raw.trim().replace(/,/g, '');
  if (!s) return { ok: true, value: null };
  return /^\d+(\.\d{1,2})?$/.test(s) ? { ok: true, value: Number(s) } : { ok: false };
}

export function InspectionForm({ id }: { id: string }) {
  const router = useRouter();
  const [recommendation, setRecommendation] = useState<(typeof RECOMMENDATIONS)[number] | ''>('');
  const [priority, setPriority] = useState<Priority>('NORMAL');
  const [location, setLocation] = useState<ServiceLocation | ''>('');
  const [estimate, setEstimate] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!recommendation) return setError('Pick a recommendation.');
    if (!location) return setError('Pick Dealer Point or Customer Point.');
    const cost = parseCost(estimate);
    if (!cost.ok) return setError('Enter the estimated cost in rupees, or leave it empty.');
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
      const r = await submitInspection({ id, recommendation, notes, photos: paths, priority, serviceLocation: location, estimatedCost: cost.value });
      if (!r.ok) {
        await removeComplaintFiles(paths);
        return setError(r.error);
      }
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-4">
      <Choices legend="Recommendation" name="recommendation" options={RECOMMENDATIONS} labels={RECOMMENDATION_LABEL} value={recommendation} onChange={setRecommendation} disabled={pending} />
      <Choices legend="Priority" name="priority" options={PRIORITIES} labels={PRIORITY_LABEL} value={priority} onChange={setPriority} disabled={pending} />
      <Choices legend="Location" hint={SERVICE_LOCATION_HINT} name="service-location" options={SERVICE_LOCATIONS} labels={SERVICE_LOCATION_LABEL} value={location} onChange={setLocation} disabled={pending} />
      <Field label="Estimated cost (₹)" hint="Optional. Only the office and you see this.">
        <Input value={estimate} onChange={(e) => setEstimate(e.target.value)} inputMode="decimal" autoComplete="off" name="estimated-cost" maxLength={12} disabled={pending} />
      </Field>
      <Field label="Assessment notes" hint="What you found.">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={2000} disabled={pending} className="rounded-field py-3" />
      </Field>
      <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} label="Add assessment photo" />
      <Err text={error} />
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : 'Submit assessment'}
        </Button>
      </div>
    </form>
  );
}

/** The six answers: the five ways to approve, and not approving. */
type Answer = ComplaintDecision | 'REJECT';

const AFTER_APPROVAL: Record<(typeof COMPLAINT_DECISIONS)[number], string> = {
  RETURN: 'The dealer gets a pickup QR. Dispatch collects it, and the warehouse is told.',
  REPLACEMENT: 'The dealer gets a pickup QR. Dispatch collects the old piece and delivers the new one, and the warehouse is told.',
  REPAIR_SERVICE: 'The service team owns the job. Dispatch sees it to plan a vehicle.',
  TECHNICAL_GUIDANCE: 'The service team gets the job. Nothing is collected.',
  SPARE_SUPPLY: 'The service team identifies the part and dispatch delivers it.',
};

export function DecisionPanel({ id, inspection }: { id: string; inspection: ComplaintDetail['inspection'] }) {
  const router = useRouter();
  const suggested = inspection?.recommendation ?? null;
  const [answer, setAnswer] = useState<Answer | ''>(suggested && (RECOMMENDATIONS as readonly string[]).includes(suggested) ? suggested : '');
  const [serviceMode, setServiceMode] = useState<ServiceMode | ''>('');
  const [chargeMode, setChargeMode] = useState<ChargeMode | ''>('');
  const [priority, setPriority] = useState<Priority>(inspection?.priority ?? 'NORMAL');
  const [location, setLocation] = useState<ServiceLocation | ''>(inspection?.service_location ?? '');
  const [approvedCost, setApprovedCost] = useState('');
  // Null until the office touches it: a return needs a credit note unless they say otherwise.
  const [credit, setCredit] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // A decision cannot be taken back, so it is asked once more before anything is sent.
  const [asking, setAsking] = useState(false);

  const rejecting = answer === 'REJECT';
  const needsMode = answer === 'REPAIR_SERVICE';
  const needsCharge = answer === 'REPAIR_SERVICE' || answer === 'SPARE_SUPPLY';
  const creditRequired = credit ?? answer === 'RETURN';
  const cost = parseCost(approvedCost);

  function ask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!answer) return setError('Pick a decision.');
    if (needsMode && !serviceMode) return setError('Pick On-site or Off-site.');
    if (needsCharge && !chargeMode) return setError('Pick FOC (Free of Charge) or Paid.');
    if (!rejecting && !cost.ok) return setError('Enter the approved cost in rupees, or leave it empty.');
    setAsking(true);
  }

  function run() {
    setAsking(false);
    const shared = { id, message, priority, serviceLocation: location || null, officeNote: note };
    start(async () => {
      const r = await decideComplaint(
        rejecting
          ? { ...shared, outcome: 'REJECT' }
          : {
              ...shared,
              outcome: 'APPROVE',
              decision: answer as (typeof COMPLAINT_DECISIONS)[number],
              serviceMode: needsMode ? serviceMode || null : null,
              chargeMode: needsCharge ? chargeMode || null : null,
              approvedCost: cost.ok ? cost.value : null,
              creditRequired,
            },
      );
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <form onSubmit={ask} noValidate className="flex flex-col gap-5">
      <Choices
        legend="Decision"
        hint={answer && answer !== 'REJECT' ? AFTER_APPROVAL[answer as (typeof COMPLAINT_DECISIONS)[number]] : undefined}
        name="decision"
        options={RECOMMENDATIONS}
        labels={RECOMMENDATION_LABEL}
        value={answer}
        onChange={setAnswer}
        disabled={pending}
      />
      {needsMode ? <Choices legend="Where the work is done" name="service-mode" options={SERVICE_MODES} labels={SERVICE_MODE_LABEL} value={serviceMode} onChange={setServiceMode} disabled={pending} /> : null}
      {needsCharge ? <Choices legend="Charge to the dealer" hint="The dealer sees FOC or Paid, without an amount." name="charge-mode" options={CHARGE_MODES} labels={CHARGE_MODE_LABEL} value={chargeMode} onChange={setChargeMode} disabled={pending} /> : null}
      <Field label="Message to the dealer" hint="Optional. The dealer reads this.">
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={500} disabled={pending} className="rounded-field py-3" />
      </Field>

      <div role="group" aria-labelledby="cmp-internal-fields" className="flex flex-col gap-4 rounded-field bg-tint p-3.5">
        <p id="cmp-internal-fields" className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
          <EyeOff className="size-3.5" aria-hidden /> Internal only · Hidden from dealer
        </p>
        <Choices legend="Priority" name="office-priority" options={PRIORITIES} labels={PRIORITY_LABEL} value={priority} onChange={setPriority} disabled={pending} />
        <Choices legend="Location" name="office-location" options={SERVICE_LOCATIONS} labels={SERVICE_LOCATION_LABEL} value={location} onChange={setLocation} disabled={pending} />
        {rejecting ? null : (
          <>
            <Field label="Approved cost (₹)" hint={inspection?.estimated_cost != null ? `Sales estimated ${formatINR(inspection.estimated_cost)}. Optional.` : 'Optional.'}>
              <Input value={approvedCost} onChange={(e) => setApprovedCost(e.target.value)} inputMode="decimal" autoComplete="off" name="approved-cost" maxLength={12} disabled={pending} />
            </Field>
            <Checkbox checked={creditRequired} onChange={(e) => setCredit(e.target.checked)} disabled={pending} label="A credit note is needed" />
          </>
        )}
        <Field label="Office note" hint="Optional. Not sent to the dealer or the Team app.">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} disabled={pending} className="rounded-field bg-surface py-3" />
        </Field>
      </div>

      <Err text={error} />
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Saving…' : 'Review decision'}
        </Button>
      </div>
      <Sheet
        open={asking}
        onClose={() => setAsking(false)}
        title={rejecting ? 'Do not approve this complaint?' : 'Approve this complaint?'}
        note="The dealer sees the result at once. It cannot be changed afterwards."
        focusField={false}
      >
        {answer && answer !== 'REJECT' ? (
          <p className="text-sm">
            <span className="font-semibold">{DECISION_LABEL[answer]}</span>
            {needsMode && serviceMode ? `, ${SERVICE_MODE_LABEL[serviceMode]}` : ''}
            {needsCharge && chargeMode ? `, ${CHARGE_MODE_LABEL[chargeMode]}` : ''}. {AFTER_APPROVAL[answer as (typeof COMPLAINT_DECISIONS)[number]]}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="lg" onClick={run}>
            {rejecting ? 'Yes, do not approve' : 'Yes, approve'}
          </Button>
          <Button type="button" size="lg" variant="outline" onClick={() => setAsking(false)}>
            Go back
          </Button>
        </div>
      </Sheet>
    </form>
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
