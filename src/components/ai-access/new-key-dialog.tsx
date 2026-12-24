'use client';

import { useState } from 'react';
import { SetupSteps } from '@/components/ai-access/setup-steps';
import { CopyButton } from '@/components/copy-button';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import type { McpScope } from '@/lib/mcp/scopes';

export type IssuedKey = { token: string; scope: McpScope };

/** The one time a whole key is on screen, for the owner and for a manager alike. The first attempt to leave by × or Escape only says so. */
export function NewKeyDialog({ issued, onClose }: { issued: IssuedKey | null; onClose: () => void }) {
  const [warned, setWarned] = useState(false);
  const done = () => {
    setWarned(false);
    onClose();
  };
  return (
    <FloatingDialog
      open={issued !== null}
      onClose={() => (warned ? done() : setWarned(true))}
      closeOnBackdrop={false}
      title="Your access key"
      note="Copy it now. It is shown only once."
      size="lg"
      mobileFullScreen
      focusSelector={null}
      footer={
        <DialogActions>
          <Button onClick={done}>I have saved the key</Button>
        </DialogActions>
      }
    >
      {issued ? (
        <>
          {warned ? <Alert tone="error">Have you copied the key? It cannot be shown again. Close once more to leave.</Alert> : null}
          <div className="flex flex-col gap-3 rounded-panel border border-line bg-tint/50 p-4">
            <p className="font-mono text-[13px] leading-relaxed break-all text-ink select-all" translate="no">
              {issued.token}
            </p>
            <CopyButton text={issued.token} label="Copy access key" variant="default" className="self-start max-sm:self-stretch" />
            <p className="text-[13px] text-pretty text-muted">Treat it like a password. Never send it by WhatsApp or email.</p>
          </div>
          <h3 className="mt-1 text-[15px] font-semibold text-ink">Setup steps</h3>
          <SetupSteps token={issued.token} scope={issued.scope} />
        </>
      ) : null}
    </FloatingDialog>
  );
}
