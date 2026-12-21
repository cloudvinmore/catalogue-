'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { EyeOff } from 'lucide-react';
import { EASE_ARCH } from '@/components/motion/presets';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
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
  SERVICE_MODES,
  SERVICE_MODE_LABEL,
  type ChargeMode,
  type ComplaintDecision,
  type Priority,
  type ServiceMode,
} from '@/lib/complaints/shared';
import { formatINR } from '@/lib/money';
import { SubmitTicker, type Ticker } from '@/components/complaints/submit-ticker';
import { removeComplaintFiles, uploadComplaintFiles } from '@/lib/complaints/upload';
import { runSafeAction } from '@/lib/net-action';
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
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await runSafeAction(() => acknowledgeComplaint(id));
              if (!r.ok) return setError(r.error);
              // The page reloads as AWAITING_INSPECTION and opens the Assessment dialog at once (`?assess=1`, removed again there).
              router.replace(`${pathname}?assess=1`);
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

/**
 * The Assessment card body. REGISTERED: only the "I'm on it" button (no form yet). AWAITING_INSPECTION: a button that opens
 * the form in a floating dialog. `defaultOpen` (the page saw `?assess=1`, set right after "I'm on it") opens the dialog at
 * once and the parameter is removed from the address with `replaceState`.
 */
export function AssessmentPanel({ id, status, defaultOpen = false }: { id: string; status: 'REGISTERED' | 'AWAITING_INSPECTION'; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!defaultOpen) return;
    if (status === 'AWAITING_INSPECTION') setOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.delete('assess');
    window.history.replaceState(window.history.state, '', url);
  }, [defaultOpen, status]);

  if (status === 'REGISTERED') {
    return (
      <>
        <p className="text-sm text-ink-2">Tell the office you have this ticket. The assessment form opens next.</p>
        <AcknowledgeButton id={id} />
      </>
    );
  }
  return (
    <>
      <p className="text-sm text-ink-2">Assessment in progress. Submit the report when you have looked at the item.</p>
      <div>
        <Button onClick={() => setOpen(true)}>Submit assessment</Button>
      </div>
      <FloatingDialog open={open} onClose={() => setOpen(false)} title="Assessment" busy={busy} focusSelector="[data-no-autofocus]">
        <InspectionForm id={id} onDone={() => setOpen(false)} onBusyChange={setBusy} />
      </FloatingDialog>
    </>
  );
}

/** '' is an empty box, null when it is not a number. */
function parseCost(raw: string): { ok: true; value: number | null } | { ok: false } {
  const s = raw.trim().replace(/,/g, '');
  if (!s) return { ok: true, value: null };
  return /^\d+(\.\d{1,2})?$/.test(s) ? { ok: true, value: Number(s) } : { ok: false };
}

/**
 * The assessment form. It sits in a floating dialog: `onBusyChange` tells the dialog a save is under way (so Escape and the
 * backdrop cannot drop a half-uploaded form) and `onDone` closes it before the page refreshes. The Submit button and the
 * step ticker live in a sticky footer that stays in view while the body scrolls.
 */
export function InspectionForm({ id, onDone, onBusyChange }: { id: string; onDone?: () => void; onBusyChange?: (busy: boolean) => void }) {
  const router = useRouter();
  const [recommendation, setRecommendation] = useState<(typeof RECOMMENDATIONS)[number] | ''>('');
  const [priority, setPriority] = useState<Priority>('NORMAL');
  const [estimate, setEstimate] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [ticker, setTicker] = useState<Ticker | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    onBusyChange?.(pending);
  }, [pending, onBusyChange]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (compressing) return;
    if (!recommendation) return setError('Pick a recommendation.');
    const cost = parseCost(estimate);
    if (!cost.ok) return setError('Enter the estimated cost in rupees, or leave it empty.');
    setError(null);
    start(async () => {
      let paths: string[] = [];
      const steps = (n: number, total: number) => (total ? [`Uploading assessment photos (${n}/${total})…`, 'Saving assessment…'] : ['Saving assessment…']);
      setTicker({ steps: steps(0, photos.length), index: 0 });
      if (photos.length) {
        const up = await runSafeAction(() => uploadComplaintFiles(photos.map((p) => ({ folder: 'inspections' as const, blob: p.blob, ext: 'webp' as const, contentType: 'image/webp' })), (n, total) => setTicker({ steps: steps(n, total), index: 0 })));
        if (!up.ok) {
          void runSafeAction(() => removeComplaintFiles('uploaded' in up ? up.uploaded : []));
          setTicker(null);
          return setError(up.error);
        }
        paths = up.paths;
      }
      setTicker({ steps: steps(photos.length, photos.length), index: photos.length ? 1 : 0 });
      const r = await runSafeAction(() => submitInspection({ id, recommendation, notes, photos: paths, priority, estimatedCost: cost.value }));
      if (!r.ok) {
        void runSafeAction(() => removeComplaintFiles(paths));
        setTicker(null);
        return setError(r.error);
      }
      setTicker((t) => (t ? { ...t, done: true } : t));
      onDone?.();
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-4">
      <Choices legend="Recommendation" name="recommendation" options={RECOMMENDATIONS} labels={RECOMMENDATION_LABEL} value={recommendation} onChange={setRecommendation} disabled={pending} />
      <Choices legend="Priority" name="priority" options={PRIORITIES} labels={PRIORITY_LABEL} value={priority} onChange={setPriority} disabled={pending} />
      <Field label="Estimated cost (₹)" hint="Optional. Only the office and you see this.">
        <Input value={estimate} onChange={(e) => setEstimate(e.target.value)} inputMode="decimal" autoComplete="off" name="estimated-cost" maxLength={12} disabled={pending} />
      </Field>
      <Field label="Assessment notes" hint="What you found.">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={2000} disabled={pending} className="rounded-field py-3" />
      </Field>
      <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} label="Add assessment photo" onBusyChange={setCompressing} />
      <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-col gap-2 border-t border-line bg-surface px-5 pt-3 pb-5 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6">
        <Err text={error} />
        {pending && ticker ? <SubmitTicker steps={ticker.steps} index={ticker.index} done={ticker.done} /> : null}
        <Button type="submit" size="lg" disabled={pending || compressing} className="w-full">
          {compressing ? 'Preparing photos…' : pending ? 'Saving…' : 'Submit assessment'}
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
  const paid = needsCharge && chargeMode === 'PAID';
  const cost = parseCost(approvedCost);

  function ask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!answer) return setError('Pick a decision.');
    if (needsMode && !serviceMode) return setError('Pick On-site or Off-site.');
    if (needsCharge && !chargeMode) return setError('Pick FOC (Free of Charge) or Paid.');
    if (paid && (!cost.ok || cost.value === null || cost.value <= 0)) return setError('Enter the charge in rupees.');
    if (!rejecting && !cost.ok) return setError('Enter the approved cost in rupees, or leave it empty.');
    setAsking(true);
  }

  function run() {
    setAsking(false);
    const shared = { id, message, priority, officeNote: note };
    start(async () => {
      const r = await runSafeAction(() =>
        decideComplaint(
          rejecting
            ? { ...shared, outcome: 'REJECT' }
            : {
                ...shared,
                outcome: 'APPROVE',
                decision: answer as (typeof COMPLAINT_DECISIONS)[number],
                serviceMode: needsMode ? serviceMode || null : null,
                chargeMode: needsCharge ? chargeMode || null : null,
                approvedCost: needsCharge && !paid ? null : cost.ok ? cost.value : null,
                creditRequired,
              },
        ),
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
        onChange={(v) => {
          setAnswer(v);
          setApprovedCost(''); // the amount belongs to one decision's field: never carry it to another
        }}
        disabled={pending}
      />
      {needsMode ? <Choices legend="Where the work is done" name="service-mode" options={SERVICE_MODES} labels={SERVICE_MODE_LABEL} value={serviceMode} onChange={setServiceMode} disabled={pending} /> : null}
      {needsCharge ? (
        <Choices
          legend="Charge to the dealer"
          hint="The dealer sees FOC or Paid, without an amount."
          name="charge-mode"
          options={CHARGE_MODES}
          labels={CHARGE_MODE_LABEL}
          value={chargeMode}
          onChange={(v) => {
            setChargeMode(v);
            setApprovedCost(''); // FOC clears the amount; switching to Paid starts the field empty
          }}
          disabled={pending}
        />
      ) : null}
      <AnimatePresence initial={false}>
        {paid ? (
          <m.div
            key="paid-charge"
            initial={{ height: 0, opacity: 0, y: -4 }}
            animate={{ height: 'auto', opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE_ARCH } }}
            exit={{ height: 0, opacity: 0, y: -4, transition: { duration: 0.18, ease: EASE_ARCH } }}
            className="overflow-hidden"
          >
            <div className="p-0.5">
              <Field label="Charge to the dealer (₹)" hint="Required. This is the amount the dealer pays.">
                <Input value={approvedCost} onChange={(e) => setApprovedCost(e.target.value)} inputMode="decimal" autoComplete="off" name="charge-amount" maxLength={12} disabled={pending} aria-required />
              </Field>
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
      <Field label="Message to the dealer" hint="Optional. The dealer reads this.">
        <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={500} disabled={pending} className="rounded-field py-3" />
      </Field>

      <div role="group" aria-labelledby="cmp-internal-fields" className="flex flex-col gap-4 rounded-field bg-tint p-3.5">
        <p id="cmp-internal-fields" className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
          <EyeOff className="size-3.5" aria-hidden /> Internal only · Hidden from dealer
        </p>
        <Choices legend="Priority" name="office-priority" options={PRIORITIES} labels={PRIORITY_LABEL} value={priority} onChange={setPriority} disabled={pending} />
        {rejecting ? null : (
          <>
            {needsCharge ? null : (
              <Field label="Approved cost (₹)" hint={inspection?.estimated_cost != null ? `Sales estimated ${formatINR(inspection.estimated_cost)}. Optional.` : 'Optional.'}>
                <Input value={approvedCost} onChange={(e) => setApprovedCost(e.target.value)} inputMode="decimal" autoComplete="off" name="approved-cost" maxLength={12} disabled={pending} />
              </Field>
            )}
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
      {/* Inside the decision <form> in the DOM: no <form> of its own, buttons are type="button". */}
      <FloatingDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={rejecting ? 'Do not approve this complaint?' : 'Approve this complaint?'}
        note="The dealer sees the result at once. It cannot be changed afterwards."
        size="sm"
        busy={pending}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
              Go back
            </Button>
            <Button type="button" variant={rejecting ? 'destructive' : 'default'} onClick={run}>
              {rejecting ? 'Yes, do not approve' : 'Yes, approve'}
            </Button>
          </DialogActions>
        }
      >
        {answer && answer !== 'REJECT' ? (
          <p className="text-sm">
            <span className="font-semibold">{DECISION_LABEL[answer]}</span>
            {needsMode && serviceMode ? `, ${SERVICE_MODE_LABEL[serviceMode]}` : ''}
            {needsCharge && chargeMode ? `, ${CHARGE_MODE_LABEL[chargeMode]}` : ''}{paid && cost.ok && cost.value ? ` · ${formatINR(cost.value)}` : ''}. {AFTER_APPROVAL[answer as (typeof COMPLAINT_DECISIONS)[number]]}
          </p>
        ) : (
          <p className="text-sm text-ink-2">The complaint is closed to the dealer as not approved.</p>
        )}
      </FloatingDialog>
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
              const r = await runSafeAction(() => closeComplaint({ id }));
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
