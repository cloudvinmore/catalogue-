'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A compact card that floats centred over the page at every screen size (a native modal <dialog>, so focus stays inside, Escape
 * closes it and the browser returns focus to the control that opened it). Use it for a short form; `Sheet` stays for long content
 * and bottom sheets on phones. Motion is CSS (`.modal-dialog` in globals.css): 220ms pop-in (fade, 0.96 to 1, 12px up), the
 * backdrop fades with it, 160ms out; reduced motion keeps only the fades. The page behind does not scroll while it is open.
 * `busy` keeps it open (Escape, backdrop and the × are refused) while something is being saved. The content stays mounted for the
 * 160ms exit so the card leaves whole.
 */
export function FloatingDialog({
  open,
  onClose,
  title,
  note,
  children,
  busy = false,
  focusSelector = 'input',
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: string;
  children: React.ReactNode;
  busy?: boolean;
  /** CSS selector of the control focused on open (the first input by default). */
  focusSelector?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (open) return setLeaving(false);
    setLeaving(true);
    const t = setTimeout(() => setLeaving(false), 200);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true }); // showModal would otherwise pick the close button
    } else if (!open && dialog.open) dialog.close();
  }, [open, focusSelector]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={note ? noteId : undefined}
      onCancel={(e) => {
        // Escape: ours to answer (a save in flight cannot be dismissed).
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClose={(e) => {
        if (e.target === e.currentTarget && open) onClose(); // closed by the browser some other way
      }}
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) onClose(); // a tap on the backdrop
      }}
      className={cn(
        'modal-dialog fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-gallery border border-line bg-surface p-0 text-left text-ink shadow-float',
        className,
      )}
    >
      {open || leaving ? (
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="font-display text-2xl font-bold tracking-[-0.02em]">
                {title}
              </h2>
              {note ? (
                <p id={noteId} className="mt-1 text-sm text-pretty text-muted">
                  {note}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => !busy && onClose()}
              disabled={busy}
              className="press-sm -mt-1 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink disabled:opacity-45"
            >
              <X className="size-[18px]" aria-hidden />
            </button>
          </div>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
