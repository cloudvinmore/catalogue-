'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { endCustomerSessionWithFollowup } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { choiceChip, FollowupFields, followupPayload, newFollowupDraft, useFollowupDraft } from '@/components/followup-fields';
import { SendLookbook } from '@/components/send-lookbook';
import { useShortlist } from '@/components/shortlist';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import { VISIT_OUTCOMES, type VisitOutcome } from '@/lib/followups-shared';

/**
 * Finishing with a customer: the shortlist that will be saved (and sent as a lookbook), how the visit went, and the follow-up. The
 * follow-up is on to begin with, at 2 days when there is a shortlist to follow up on, else tomorrow. One tap closes without it.
 */
export function EndVisitSheet({ open, onClose, customerName }: { open: boolean; onClose: () => void; customerName?: string | null }) {
  const router = useRouter();
  const shortlist = useShortlist();
  const items = shortlist?.items ?? [];
  const productIds = items.map((i) => i.id);
  const count = items.length;
  const [outcome, setOutcome] = useState<VisitOutcome | null>(null);
  const [scheduling, setScheduling] = useState(true);
  const { draft, setDraft, patch } = useFollowupDraft(newFollowupDraft);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const formId = useId();
  const switchId = useId();

  // Only on opening, never over a choice made in the dialog.
  useEffect(() => {
    if (!open) return;
    setDraft(newFollowupDraft(count > 0 ? 2 : 1));
    setScheduling(true);
    setOutcome(null);
    setError(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function finish(withFollowup: boolean) {
    setError(null);
    if (withFollowup && !draft.note.trim()) return setError('Add a reason for the follow-up, or finish without one.');
    start(async () => {
      const res = await runSafeAction(() => endCustomerSessionWithFollowup(withFollowup ? followupPayload(draft) : undefined, productIds, outcome ?? undefined));
      if (!res.ok) return setError(res.error);
      shortlist?.clear();
      onClose();
      showFlash(`Finished with ${customerName ?? 'the customer'}${withFollowup ? '. Follow-up scheduled.' : ''}`);
      router.refresh();
    });
  }

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      focusSelector={null}
      busy={pending}
      mobileFullScreen
      title={`Finish with ${customerName ?? 'this customer'}`}
      footer={
        <div className="flex flex-col gap-2">
          {error ? <Alert tone="error">{error}</Alert> : null}
          <DialogActions className="sm:flex-col-reverse sm:[&>*]:w-full">
            {scheduling ? (
              <Button type="button" variant="ghost" onClick={() => finish(false)} disabled={pending}>
                Finish without follow-up
              </Button>
            ) : null}
            <Button type="submit" form={formId} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {scheduling ? 'Schedule & finish' : 'Finish'}
            </Button>
          </DialogActions>
        </div>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          finish(scheduling);
        }}
        className="flex flex-col gap-6"
      >
        {open && count > 0 ? (
          <section aria-label="Shortlisted products" className="flex flex-col gap-3 rounded-card border border-line p-3">
            <div className="flex items-center gap-3">
              <span aria-hidden className="flex shrink-0 -space-x-2">
                {items.slice(0, 3).map((it) => (
                  <span key={it.id} className="size-11 overflow-hidden rounded-tag border-2 border-surface bg-tint">
                    {it.heroUrl ? <img src={it.heroUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover object-[50%_80%]" /> : null}
                  </span>
                ))}
              </span>
              <p className="min-w-0 text-sm leading-snug text-ink-2">
                <span className="block font-semibold text-ink tabular-nums">
                  {count} shortlisted {count === 1 ? 'product' : 'products'}
                </span>
                Saved to their record when you finish.
              </p>
            </div>
            <SendLookbook productIds={productIds} customerName={customerName ?? null} label="Share lookbook on WhatsApp" auto />
          </section>
        ) : null}

        <fieldset>
          <legend className="mb-2.5 text-sm font-semibold text-ink">Outcome (optional)</legend>
          <div className="grid grid-cols-2 gap-2">
            {VISIT_OUTCOMES.map((o) => (
              <button key={o} type="button" aria-pressed={outcome === o} onClick={() => setOutcome(outcome === o ? null : o)} className={choiceChip(outcome === o)}>
                {o}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-4 border-t border-line pt-4">
          <div className="flex min-h-11 items-center justify-between gap-4">
            <label htmlFor={switchId} className="flex-1 text-sm font-semibold text-ink">
              Schedule follow-up
            </label>
            <Switch id={switchId} checked={scheduling} onCheckedChange={setScheduling} />
          </div>
          {scheduling ? <FollowupFields draft={draft} patch={patch} /> : null}
        </div>
      </form>
    </FloatingDialog>
  );
}
