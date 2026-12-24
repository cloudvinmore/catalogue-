'use client';

import { useState } from 'react';
import { ClipboardPaste } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/form';
import { parseCustomerPaste, type PastedDetails } from '@/lib/customer-paste';
import { SEGMENT_LABEL } from '@/lib/customer-shared';

export type PasteOutcome = { filled: string[]; kept: string[] };

const list = (items: string[]) => items.join(', ');

/** "Paste from a message": a forwarded WhatsApp message fills the empty boxes of the form. Read on this device only. */
export function PasteDetails({
  onApply,
  offerGstin,
  onUseGstin,
}: {
  onApply: (details: PastedDetails) => PasteOutcome;
  /** A GSTIN was read but the chosen customer type does not use one yet. */
  offerGstin: boolean;
  onUseGstin: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [result, setResult] = useState<(PasteOutcome & { badGstin: string | null }) | null>(null);
  const [nothing, setNothing] = useState(false);

  function fill() {
    const details = parseCustomerPaste(text);
    const outcome = onApply(details);
    if (!outcome.filled.length && !outcome.kept.length && !details.badGstin) return setNothing(true);
    setResult({ ...outcome, badGstin: details.badGstin });
    setText('');
    setOpen(false);
  }

  return (
    <div className="-mb-2.5 flex flex-col gap-2.5 sm:col-span-2">
      {open ? (
        <>
          <Field label="Pasted message" hint="Name, firm, mobile, address and GSTIN are detected automatically." error={nothing ? 'No details found in that text.' : undefined}>
            <Textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNothing(false);
              }}
              rows={5}
              autoFocus
              spellCheck={false}
              className="text-base"
            />
          </Field>
          <div className="flex gap-2">
            <Button onClick={fill} disabled={!text.trim()}>
              Fill form
            </Button>
            {/* Not "Cancel": the form below has its own, which leaves the page. */}
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false);
                setText('');
                setNothing(false);
              }}
            >
              Close
            </Button>
          </div>
        </>
      ) : (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <p className="text-base font-semibold text-ink">Contact</p>
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink underline underline-offset-4"
            onClick={() => {
              setOpen(true);
              setResult(null);
            }}
          >
            <ClipboardPaste aria-hidden className="size-4" /> Paste from a message
          </button>
        </div>
      )}

      <div role="status" className="flex flex-col gap-1 text-[13px] text-pretty text-ink-2 empty:hidden">
        {result?.filled.length ? <p>Filled {list(result.filled)}. Check before saving.</p> : null}
        {result?.kept.length ? <p>Existing entries for {list(result.kept)} were kept.</p> : null}
        {result?.badGstin ? (
          <p className="text-danger">
            <span className="break-all tabular-nums" translate="no">
              {result.badGstin}
            </span>{' '}
            is not a valid GSTIN. Please confirm it with the customer.
          </p>
        ) : null}
      </div>
      {offerGstin && result ? (
        <Button variant="outline" className="h-auto min-h-11 self-start py-2 whitespace-normal" onClick={onUseGstin}>
          Use the GSTIN: set type to {SEGMENT_LABEL.B2B_REGISTERED}
        </Button>
      ) : null}
    </div>
  );
}
