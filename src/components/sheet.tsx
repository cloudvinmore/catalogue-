'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Bottom sheet on phones and tablets, centred card from 1024px: the tall drawers (shortlist, scan log, screenshot inspector, QR
 * and trace lookups). Short forms and confirmations use `FloatingDialog`. A native modal <dialog>: focus stays inside, Escape
 * closes it and focus returns to the control that opened it. The first text field is focused on open.
 * Three parts: a pinned header, a body that scrolls on its own and an optional pinned `footer` (a footer sits outside any <form>
 * the body holds, so its submit button needs `form={formId}`).
 * Motion is CSS (`.sheet-dialog` in globals.css): slides up / settles in over 320ms, closes in 180ms. The content stays mounted
 * for those 180ms so the sheet leaves with its contents instead of emptying first. The page behind does not scroll while it is open.
 * `busy` keeps it open (Escape, backdrop and the × are refused) while something is being saved.
 */
export function Sheet({
  open,
  onClose,
  title,
  note,
  children,
  footer,
  busy = false,
  focusField = true,
  closeOnBackdrop = true,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: string;
  children: React.ReactNode;
  /** Pinned under the body (buttons). */
  footer?: React.ReactNode;
  busy?: boolean;
  /** false when typing is not the main job, so a phone does not open its keyboard over the sheet. */
  focusField?: boolean;
  /** false for a sheet people drag inside: a drag that ends on the backdrop must not throw the work away. Escape and Close still work. */
  closeOnBackdrop?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();
  const [leaving, setLeaving] = useState(false); // the 180ms close, while the content is still shown
  const wasOpen = useRef(open);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return setLeaving(false);
    }
    if (!wasOpen.current) return; // first mount while closed: nothing is leaving
    wasOpen.current = false;
    setLeaving(true);
    const t = setTimeout(() => setLeaving(false), 200);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      if (focusField) dialog.querySelector('input')?.focus(); // showModal would otherwise pick the Close button
    } else if (!open && dialog.open) dialog.close();
  }, [open, focusField]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={note ? noteId : undefined}
      onCancel={(e) => {
        // Escape: ours to answer (a save in flight cannot be dismissed). React bubbles `cancel` from a dialog opened inside this one: ignore it.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClose={(e) => {
        if (e.target === e.currentTarget && open) onClose(); // not a sheet opened from inside this one (React bubbles `close`)
      }}
      onClick={(e) => {
        if (closeOnBackdrop && !busy && e.target === e.currentTarget) onClose(); // a tap on the backdrop
      }}
      // `open:flex`, never plain `flex`: an author `display` would beat the browser's `dialog:not([open]) { display: none }`.
      className={cn(
        'sheet-dialog fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none flex-col overflow-hidden rounded-t-gallery border border-line bg-surface p-0 text-left text-ink shadow-modal open:flex lg:inset-0 lg:m-auto lg:h-fit lg:w-[26rem] lg:rounded-gallery',
        className,
      )}
    >
      {open || leaving ? (
        <>
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line/60 px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} data-brand-theme="default" className="font-display text-2xl leading-[1.1]">
                {title}
              </h2>
              {note ? (
                <p id={noteId} className="mt-1 text-sm font-normal text-muted">
                  {note}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => !busy && onClose()}
              disabled={busy}
              className="press-sm -mt-[9px] -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink disabled:opacity-45"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div
            className={cn(
              'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4',
              !footer && 'pb-[calc(1.25rem+env(safe-area-inset-bottom))]',
            )}
          >
            {children}
          </div>
          {footer ? (
            <div className="shrink-0 border-t border-line bg-surface px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">{footer}</div>
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}
