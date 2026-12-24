'use client';

import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';

/** Asks once before an action that cannot be taken back. Safe inside a <form>: it has no form and submits nothing itself. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  confirmLabel,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  confirmLabel: string;
  /** What will happen. */
  children: React.ReactNode;
}) {
  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      focusSelector={null}
      footer={
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose}>
            Back
          </Button>
          <Button type="button" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogActions>
      }
    >
      <div className="flex flex-col gap-2 text-sm text-pretty text-ink-2">{children}</div>
    </FloatingDialog>
  );
}
