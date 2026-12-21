'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { showFlash } from '@/components/flash';
import { Switch } from '@/components/ui/switch';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { runSafeAction } from '@/lib/net-action';
import { saveSalespersonDealerApproval } from './actions';

/** Content of a settings dialog (owner only): whether salespeople approve the dealers they invited, MRP only (043). Saved with the footer button. */
export function SalespersonApprovalCard({ initial }: { initial: boolean }) {
  const router = useRouter();
  const { formId, close } = useSettingsDialog();
  const [on, setOn] = useState(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <>
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          setMsg(null);
          start(async () => {
            const res = await runSafeAction(() => saveSalespersonDealerApproval(on));
            if (!res.ok) return setMsg({ ok: false, text: res.error });
            showFlash(on ? 'Salesperson approvals on' : 'Salesperson approvals off');
            router.refresh();
            close();
          });
        }}
      >
        <div className="flex min-h-11 items-center justify-between gap-4">
          <span id="sales-approval-label" className="min-w-0 text-sm text-pretty text-ink">
            Salespeople approve the dealers they invited, MRP only.
          </span>
          <Switch checked={on} onCheckedChange={setOn} disabled={pending} aria-labelledby="sales-approval-label" />
        </div>
      </form>
      <DialogFooterActions pending={pending} message={msg} submitDisabled={on === initial} />
    </>
  );
}
