'use client';

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { DialogActions, FloatingDialog, useFooterSlot, type DialogSize } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { SettingsRow } from '@/components/ui/settings-list';
import { cn } from '@/lib/utils';

type Ctx = { formId: string; footerEl: HTMLElement | null; setBusy: (busy: boolean) => void; close: () => void };
const DialogContext = createContext<Ctx | null>(null);

/** For the content of a `SettingsDialogRow`: the form id the footer's submit button points at, the footer to draw into, and the close handle. */
export function useSettingsDialog(): Ctx {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useSettingsDialog must be used inside a SettingsDialogRow');
  return ctx;
}

/** Same, for a component that may also render outside a dialog (null there). */
export function useOptionalSettingsDialog(): Ctx | null {
  return useContext(DialogContext);
}

/**
 * A settings row that opens its detail in a `FloatingDialog` (pinned header and footer, the body scrolls). The content is mounted
 * only while the dialog is open, so it starts from the saved values every time. Content that saves renders its form with
 * `id={formId}` and its buttons through `DialogFooterActions` (portalled into the pinned footer, so a submit button needs `form=`).
 */
export function SettingsDialogRow({
  icon,
  label,
  value,
  badge,
  title,
  note,
  size = 'md',
  footer = true,
  focusSelector = null,
  bodyClassName,
  trigger,
  children,
}: {
  icon?: React.ReactNode;
  label: string;
  value?: React.ReactNode;
  badge?: React.ReactNode;
  /** The dialog's title; the row's label by default. */
  title?: string;
  /** One line under the title. */
  note?: string;
  size?: DialogSize;
  /** false for content with no buttons of its own (the dialog then has only the ×). */
  footer?: boolean;
  /** What takes focus on open; nothing by default, so no phone keyboard opens by itself. */
  focusSelector?: string | null;
  bodyClassName?: string;
  /** Opens the same dialog from something other than a settings row. */
  trigger?: (open: () => void) => React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const { slot, el } = useFooterSlot();
  const close = useCallback(() => {
    setBusy(false);
    setOpen(false);
  }, []);
  const ctx = useMemo<Ctx>(() => ({ formId, footerEl: el, setBusy, close }), [formId, el, close]);

  return (
    // One wrapper per row, so the group's hairlines count rows, not the dialog element.
    <div>
      {trigger ? trigger(() => setOpen(true)) : <SettingsRow icon={icon} label={label} value={value} badge={badge} aria-expanded={open} onClick={() => setOpen(true)} />}
      <FloatingDialog open={open} onClose={close} title={title ?? label} note={note} size={size} busy={busy} focusSelector={focusSelector} footer={footer ? slot : undefined} bodyClassName={bodyClassName}>
        <DialogContext.Provider value={ctx}>{children}</DialogContext.Provider>
      </FloatingDialog>
    </div>
  );
}

/**
 * The pinned footer's buttons and its one status line (`role="status"`: green for a saved change, red for a refusal). Locks the
 * dialog (`busy`) while `pending`. `noSubmit` leaves a single "Done" button, for content that changes things as it goes.
 */
export function DialogFooterActions({
  pending = false,
  message,
  submitLabel = 'Save',
  cancelLabel = 'Cancel',
  submitDisabled = false,
  noSubmit = false,
}: {
  pending?: boolean;
  message?: { ok: boolean; text: string } | null;
  submitLabel?: string;
  cancelLabel?: string;
  submitDisabled?: boolean;
  noSubmit?: boolean;
}) {
  const { footerEl, formId, setBusy, close } = useSettingsDialog();
  useEffect(() => setBusy(pending), [pending, setBusy]);
  if (!footerEl) return null;
  return createPortal(
    <div className="flex flex-col gap-2">
      <p role="status" className={cn('text-sm empty:hidden', message?.ok === false ? 'text-danger' : 'text-ok')}>
        {message?.text}
      </p>
      <DialogActions>
        <Button variant={noSubmit ? 'default' : 'ghost'} onClick={close} disabled={pending}>
          {cancelLabel}
        </Button>
        {noSubmit ? null : (
          <Button type="submit" form={formId} disabled={pending || submitDisabled}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {submitLabel}
          </Button>
        )}
      </DialogActions>
    </div>,
    footerEl,
  );
}
