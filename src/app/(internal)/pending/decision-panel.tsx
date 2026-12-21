'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { PencilLine } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { refreshPendingCounts } from '@/components/pending-count';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import type { ActionResult } from '@/lib/utils';
import { GST_RATES, productChangesSchema, type ProductChangesInput } from '@/lib/validation/product';
import { approveSubmission, approveUpdateRequest, rejectSubmission, rejectUpdateRequest, requestSubmissionChanges } from '../admin/products/actions';
import { marginWarning } from '../admin/products/price-warning';

type Props = {
  /** The figures as they would be published (for a change request: what was asked for). */
  mrp: number;
  dp: number;
  gst: number;
} & (
  | { kind: 'product'; id: string; seen: string; name: string; description: string }
  | { kind: 'update'; id: string }
);

/** Approve (with an optional quick correction), send back or reject. A Manager or the owner only. */
export function DecisionPanel(props: Props) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [editing, setEditing] = useState(false);
  // `asking` keeps its value while the dialog fades out, so the card does not change its words on the way out.
  const [asking, setAsking] = useState<'back' | 'reject'>('back');
  const [askOpen, setAskOpen] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const isProduct = props.kind === 'product';
  const [values, setValues] = useState({
    name: props.kind === 'product' ? props.name : '',
    description: props.kind === 'product' ? props.description : '',
    mrp: String(props.mrp),
    dp: String(props.dp),
    gst: String(props.gst),
  });
  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues((v) => ({ ...v, [key]: e.target.value }));
  const gstOptions = [...new Set([...GST_RATES, props.gst])].sort((a, b) => a - b);

  function run(action: () => Promise<ActionResult>, done: string) {
    setError(null);
    start(async () => {
      try {
        const res = await action();
        if (!res.ok) return setError(res.error);
        showFlash(done);
        refreshPendingCounts();
        router.push('/pending?tab=approvals');
      } catch {
        setError('That did not save. Check the connection and try again.');
      }
    });
  }

  /** Only what the reviewer actually changed. */
  function corrections(): ProductChangesInput | undefined {
    if (!editing) return undefined;
    const out: ProductChangesInput = {};
    if (props.kind === 'product') {
      if (values.name.trim() !== props.name) out.name = values.name;
      if (values.description.trim() !== props.description.trim()) out.description = values.description;
    }
    if (Number(values.mrp) !== props.mrp) out.mrp_price = Number(values.mrp);
    if (Number(values.dp) !== props.dp) out.dp_price = Number(values.dp);
    if (Number(values.gst) !== props.gst) out.gst_rate = Number(values.gst);
    return Object.keys(out).length ? out : undefined;
  }

  function approve() {
    const edits = corrections();
    if (edits) {
      const checked = productChangesSchema.safeParse(edits);
      if (!checked.success) return setError(checked.error.issues[0]?.message ?? 'Check the prices.');
    }
    if (editing && Number(values.dp) > Number(values.mrp)) return setError('DP cannot be above MRP.');
    run(
      () => (props.kind === 'product' ? approveSubmission({ id: props.id, seen: props.seen, edits }) : approveUpdateRequest({ id: props.id, overrides: edits })),
      isProduct ? 'Approved. Live in the catalogue.' : 'Approved. The live product is updated.',
    );
  }

  function decline() {
    if (asking === 'back') {
      if (!note.trim()) return setError('Say what needs changing.');
      return run(() => requestSubmissionChanges({ id: props.id, note }), 'Sent back for changes');
    }
    run(() => (isProduct ? rejectSubmission({ id: props.id, note }) : rejectUpdateRequest({ id: props.id, note })), 'Rejected');
  }

  return (
    <div className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-4 md:p-6">
      {editing ? (
        <div className="flex flex-col gap-3">
          {isProduct ? (
            <Field label="Product name" htmlFor="fix-name">
              <Input id="fix-name" maxLength={200} value={values.name} onChange={set('name')} />
            </Field>
          ) : null}
          <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3">
            <Field label="MRP ₹ (incl. GST)" htmlFor="fix-mrp">
              <Input id="fix-mrp" type="number" inputMode="decimal" step="0.01" min="0" className="px-3 tabular-nums" value={values.mrp} onChange={set('mrp')} />
            </Field>
            <Field label="DP ₹ (+ GST)" htmlFor="fix-dp">
              <Input id="fix-dp" type="number" inputMode="decimal" step="0.01" min="0" className="px-3 tabular-nums" value={values.dp} onChange={set('dp')} />
            </Field>
            <Field label="GST %" htmlFor="fix-gst">
              <Select id="fix-gst" className="px-3 tabular-nums" value={values.gst} onChange={set('gst')}>
                {gstOptions.map((r) => (
                  <option key={r} value={r}>
                    {r}%
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <p role="status" className="text-[13px] text-danger empty:hidden">
            {marginWarning(values.mrp === '' ? undefined : Number(values.mrp), values.dp === '' ? undefined : Number(values.dp), Number(values.gst))}
          </p>
          {isProduct ? (
            <Field label="Description" htmlFor="fix-description">
              <Textarea id="fix-description" rows={3} maxLength={4000} value={values.description} onChange={set('description')} />
            </Field>
          ) : null}
        </div>
      ) : null}

      {error && !askOpen ? <Alert tone="error">{error}</Alert> : null}

      <div className="flex flex-wrap gap-2">
        <Button size="lg" className="max-sm:w-full" disabled={busy} onClick={approve}>
          {editing ? 'Approve with my edits' : 'Approve & Publish'}
        </Button>
        <Button variant="outline" size="lg" className="max-sm:w-full" disabled={busy} aria-pressed={editing} onClick={() => setEditing((v) => !v)}>
          <PencilLine aria-hidden /> {editing ? 'Discard my edits' : 'Edit before approving'}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        {isProduct ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setError(null);
              setAsking('back');
              setAskOpen(true);
            }}
          >
            Send Back for Changes
          </Button>
        ) : null}
        <Button
          variant="ghost"
          className="text-danger"
          disabled={busy}
          onClick={() => {
            setError(null);
            setAsking('reject');
            setAskOpen(true);
          }}
        >
          Reject
        </Button>
      </div>

      <FloatingDialog
        open={askOpen}
        onClose={() => {
          setAskOpen(false);
          setError(null);
        }}
        title={asking === 'back' ? 'Send back for changes' : isProduct ? 'Reject this product' : 'Reject this change'}
        note="The person who sent it sees your note."
        size="sm"
        busy={busy}
        footer={
          <div className="flex flex-col gap-2">
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <DialogActions>
              <Button variant="ghost" disabled={busy} onClick={() => setAskOpen(false)}>
                Cancel
              </Button>
              <Button variant={asking === 'back' ? 'default' : 'destructive'} disabled={busy} onClick={decline}>
                {busy ? 'Sending…' : asking === 'back' ? 'Send back' : 'Reject'}
              </Button>
            </DialogActions>
          </div>
        }
      >
        <Field label={asking === 'back' ? 'What needs changing?' : 'Why is it rejected? (optional)'} htmlFor="decision-note">
          <Textarea id="decision-note" rows={3} maxLength={500} placeholder={asking === 'back' ? 'Check DP price' : undefined} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </FloatingDialog>
    </div>
  );
}
