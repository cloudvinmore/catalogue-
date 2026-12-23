'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { showFlash } from '@/components/flash';
import { Switch } from '@/components/ui/switch';
import { DialogFooterActions, useSettingsDialog } from '@/components/ui/settings-dialog';
import { runSafeAction } from '@/lib/net-action';
import { saveMediaPrintCardDetails } from './actions';

/** Owner-only switch: allow Digital Marketing to export DOJ, blood group & emergency phone when printing physical PVC cards (061). */
export function MediaPrintDetailsCard({ initial }: { initial: boolean }) {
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
            const res = await runSafeAction(() => saveMediaPrintCardDetails(on));
            if (!res.ok) return setMsg({ ok: false, text: res.error });
            showFlash(on ? 'Media print access enabled (audited)' : 'Media print access restricted to owner');
            router.refresh();
            close();
          });
        }}
      >
        <div className="flex flex-col gap-3">
          <div className="flex min-h-11 items-center justify-between gap-4">
            <span id="media-print-details-label" className="min-w-0 text-sm text-pretty text-ink">
              Allow Digital Marketing to include DOJ, blood group &amp; emergency phone in PVC print exports.
            </span>
            <Switch checked={on} onCheckedChange={setOn} disabled={pending} aria-labelledby="media-print-details-label" />
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Off by default. Hidden personal mobile numbers are never exported either way, and every bulk export is recorded in Admin &rarr; Permanent ID cards &rarr; Export log.
          </p>
        </div>
      </form>
      <DialogFooterActions pending={pending} message={msg} submitDisabled={on === initial} />
    </>
  );
}
