'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { EyeOff, TriangleAlert } from 'lucide-react';
import { EASE_ARCH } from '@/components/motion/presets';
import { ConfirmDialog } from '@/components/confirm-dialog';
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
            className="press-sm relative inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink-2 hover:border-line-strong has-[:checked]:border-primary/45 has-[:checked]:bg-primary/[0.1] has-[:checked]:font-semibold has-[:checked]:text-ink has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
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
          {pending ? 'Saving…' : 'Accept complaint'}
        </Button>
      </div>
      <Err text={error} />
    </div>
  );
}

/**
 * The Assessment card body. REGISTERED: only the "Accept complaint" button (no form yet). AWAITING_INSPECTION: a button that opens
 * the form in a floating dialog. `defaultOpen` (the page saw `?assess=1`, set right after "Accept complaint") opens the dialog at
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
        <p className="text-sm text-ink-2">This shows the dealer you are handling it. The form opens next.</p>
        <AcknowledgeButton id={id} />
      </>
    );
  }
  return (
    <>
      <p className="text-sm text-ink-2">See the product, then record what you found.</p>
      <div>
        <Button onClick={() => setOpen(true)}>Record what you found</Button>
      </div>
      <FloatingDialog open={open} onClose={() => setOpen(false)} title="What did you find?" busy={busy} focusSelector="[data-no-autofocus]">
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
    if (!recommendation) return setError('Select a recommendation.');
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
      <Field label="Estimated cost (₹)" hint="Optional. Visible only to you and management.">
        <Input value={estimate} onChange={(e) => setEstimate(e.target.value)} inputMode="decimal" autoComplete="off" name="estimated-cost" maxLength={12} disabled={pending} />
      </Field>
      <Field label="Assessment notes" hint="Observations">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={2000} disabled={pending} className="rounded-field py-3" />
      </Field>
      <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} label="Add assessment photo" onBusyChange={setCompressing} />
      <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-col gap-2 border-t border-line bg-surface px-5 pt-3 pb-5 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6">
        <Err text={error} />
        {pending && ticker ? <SubmitTicker steps={ticker.steps} index={ticker.index} done={ticker.done} /> : null}
        <Button type="submit" size="lg" disabled={pending || compressing} className="w-full">
          {compressing ? 'Preparing photos…' : pending ? 'Saving…' : 'Complete assessment'}
        </Button>
      </div>
    </form>
  );
}

/** The six answers: the five ways to approve, and not approving. */
type Answer = ComplaintDecision | 'REJECT';

const AFTER_APPROVAL: Record<(typeof COMPLAINT_DECISIONS)[number], string> = {
  RETURN: 'The dealer receives a pickup QR. Dispatch arranges collection and the warehouse is notified.',
  REPLACEMENT: 'The dealer receives a pickup QR. Dispatch collects the old piece, delivers the new one, and the warehouse is notified.',
  REPAIR_SERVICE: 'Assigned to Service. Dispatch is informed for vehicle planning.',
  TECHNICAL_GUIDANCE: 'Assigned to Service. No collection required.',
  SPARE_SUPPLY: 'Assigned to Service to identify the part. Dispatch delivers it.',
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
  const chargedAndCredited = paid && creditRequired;
  const cost = parseCost(approvedCost);

  function ask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!answer) return setError('Select a decision.');
    if (needsMode && !serviceMode) return setError('Select On-site or Off-site.');
    if (needsCharge && !chargeMode) return setError('Select Chargeable or Free of charge.');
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
      {needsMode ? <Choices legend="Service type" name="service-mode" options={SERVICE_MODES} labels={SERVICE_MODE_LABEL} value={serviceMode} onChange={setServiceMode} disabled={pending} /> : null}
      {needsCharge ? (
        <Choices
          legend="Charges"
          hint="The dealer sees this choice, never the amount."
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
              <Field label="Charge to the dealer (₹)" hint="Required. Amount payable by the dealer.">
                <Input value={approvedCost} onChange={(e) => setApprovedCost(e.target.value)} inputMode="decimal" autoComplete="off" name="charge-amount" maxLength={12} disabled={pending} aria-required />
              </Field>
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
      <Field label="Message to the dealer" hint="Optional. Visible to the dealer.">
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
            {chargedAndCredited ? (
              <p role="status" className="flex items-start gap-2 text-sm text-pretty text-gold-ink">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                The dealer is charged for this and also gets a credit note. Untick it unless both are right.
              </p>
            ) : null}
          </>
        )}
        <Field label="Management note" hint="Optional. Visible only to management.">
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
        title={rejecting ? 'Decline this complaint?' : 'Approve this complaint?'}
        note="The dealer is notified immediately. This decision is final."
        size="sm"
        busy={pending}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
              Back
            </Button>
            <Button type="button" variant={rejecting ? 'destructive' : 'default'} onClick={run}>
              {rejecting ? 'Decline complaint' : 'Approve complaint'}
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
        {!rejecting && creditRequired ? (
          chargedAndCredited ? (
            <p className="mt-3 flex items-start gap-2 text-sm font-medium text-pretty text-gold-ink">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              Chargeable, and a credit note too: Accounts will be asked to record one.
            </p>
          ) : (
            <p className="mt-3 text-sm text-ink-2">Accounts will be asked to record a credit note.</p>
          )
        ) : null}
      </FloatingDialog>
    </form>
  );
}

export function CloseButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const close = () => {
    setAsking(false);
    setError(null);
    start(async () => {
      const r = await runSafeAction(() => closeComplaint({ id }));
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button disabled={pending} onClick={() => setAsking(true)}>
          {pending ? 'Closing…' : 'Close complaint'}
        </Button>
      </div>
      <Err text={error} />
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={close} title="Close this complaint?" confirmLabel="Close complaint">
        <p>Closing is final. The complaint cannot be reopened.</p>
      </ConfirmDialog>
    </div>
  );
}
