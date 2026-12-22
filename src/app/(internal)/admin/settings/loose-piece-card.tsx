'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { showFlash } from '@/components/flash';
import { Field, Input } from '@/components/ui/form';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { MAX_LOOSE_PCT } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import { saveLoosePieceRule } from './actions';

const INVALID = `Enter a percentage from 0 to ${MAX_LOOSE_PCT}.`;
/** Digits with at most two decimals, inside the range. */
const valid = (s: string) => /^\d+(\.\d{1,2})?$/.test(s.trim()) && Number(s) <= MAX_LOOSE_PCT;

/** Content of a settings dialog: the percentage loose pieces carry on dealer-price quotations (058). */
export function LoosePieceCard({ initial }: { initial: number }) {
  const router = useRouter();
  const { formId, close } = useSettingsDialog();
  const [pct, setPct] = useState(String(initial));
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <>
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setMsg(null);
          if (!valid(pct)) return setMsg({ ok: false, text: INVALID });
          start(async () => {
            const res = await runSafeAction(() => saveLoosePieceRule(Number(pct)));
            if (!res.ok) return setMsg({ ok: false, text: res.error });
            showFlash('Loose-piece surcharge saved');
            router.refresh();
            close();
          });
        }}
      >
        <Field label="Percent of the dealer price" hint="Open drafts show the new figure at once. Issued quotations keep theirs." error={pct !== '' && !valid(pct) ? INVALID : undefined}>
          <Input value={pct} onChange={(e) => setPct(e.target.value)} inputMode="decimal" name="loose-piece-pct" autoComplete="off" disabled={pending} />
        </Field>
      </form>
      <DialogFooterActions pending={pending} message={msg} />
    </>
  );
}
