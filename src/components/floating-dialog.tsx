'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | 'studio';

const SIZE_CLASS: Record<DialogSize, string> = {
  sm: 'w-[calc(100%-2rem)] max-w-sm max-h-[calc(100dvh-2rem)]',
  md: 'w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)]',
  lg: 'w-[calc(100%-2rem)] max-w-xl max-h-[calc(100dvh-2rem)]',
  xl: 'w-[calc(100%-2rem)] max-w-4xl max-h-[calc(100dvh-2rem)]',
  // A studio keeps a visible margin of the dimmed page even on a 375px phone.
  studio: 'w-[calc(100%-1.25rem)] sm:w-[calc(100%-2rem)] max-w-3xl max-h-[calc(100dvh-1.25rem)] sm:max-h-[calc(100dvh-2rem)]',
};

/**
 * A compact card that floats centred over the page at every screen size (or fills phones edge-to-edge below 640px with
 * `mobileFullScreen`), as a native modal <dialog>, so focus stays inside, Escape closes it and the browser returns focus to the
 * control that opened it. Use it for a short form, a rich picker or a confirmation; `Sheet` stays for the tall drawers. Motion is
 * CSS (`.modal-dialog` in globals.css): 220ms pop-in (fade, 0.96 to 1, 12px up; 24px sheet rise on phones when `mobileFullScreen`),
 * the backdrop fades with it, 160ms out; reduced motion keeps only the fades. The page behind does not scroll while it is open.
 *
 * Three parts: a pinned header (title, note, ×), a body that scrolls on its own, and an optional pinned `footer` (use
 * `DialogActions` for its buttons). A footer sits outside any <form> the body holds, so its submit button needs
 * `form={formId}` (never an `onClick` that re-implements submit).
 *
 * `busy` keeps it open (Escape, backdrop and the × are refused) while something is being saved. The content stays mounted for
 * the 160ms exit so the card leaves whole.
 */
export function FloatingDialog({
  open,
  onClose,
  title,
  note,
  children,
  footer,
  size = 'md',
  mobileFullScreen = false,
  busy = false,
  closeOnBackdrop = true,
  focusSelector = 'input',
  bodyClassName,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
  /** Pinned under the body (buttons). */
  footer?: React.ReactNode;
  /** sm 24rem, md 28rem (default), lg 36rem, xl 56rem, studio 48rem. */
  size?: DialogSize;
  /** Edge-to-edge full screen below 640px with safe-area padding and a sheet rise; floats centred with `shadow-modal` from `sm` up. */
  mobileFullScreen?: boolean;
  busy?: boolean;
  /** false for a dialog people drag inside (the photo cropper): a drag that ends on the backdrop must not throw the work away. Escape and × still work unless `busy`. */
  closeOnBackdrop?: boolean;
  /** CSS selector of the control focused on open (the first input by default). null focuses nothing editable (no phone keyboard): the title takes focus instead. */
  focusSelector?: string | null;
  /** Extra classes for the scrolling body (a studio passes `p-0`). */
  bodyClassName?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const noteId = useId();
  const [leaving, setLeaving] = useState(false);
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
      // showModal would otherwise pick the close button
      if (focusSelector === null) titleRef.current?.focus({ preventScroll: true });
      else dialog.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
    } else if (!open && dialog.open) dialog.close();
  }, [open, focusSelector]);

  return (
    <dialog
      ref={ref}
      data-full={mobileFullScreen ? '' : undefined}
      aria-labelledby={titleId}
      aria-describedby={note ? noteId : undefined}
      onCancel={(e) => {
        // Escape: ours to answer (a save in flight cannot be dismissed). React bubbles `cancel` from a dialog opened inside this one
        // (the portrait cropper over a staff-media dialog): ignore it, so Escape closes only the top one.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClose={(e) => {
        if (e.target === e.currentTarget && open) onClose(); // closed by the browser some other way
      }}
      onClick={(e) => {
        if (closeOnBackdrop && !busy && e.target === e.currentTarget) onClose(); // a tap on the backdrop
      }}
      // `open:flex`, never plain `flex`: an author `display` would beat the browser's `dialog:not([open]) { display: none }`.
      className={cn(
        'modal-dialog fixed inset-0 m-auto h-fit flex-col overflow-hidden rounded-gallery border border-line bg-surface p-0 text-left text-ink shadow-modal open:flex',
        SIZE_CLASS[size],
        mobileFullScreen && 'max-sm:inset-0 max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:border-0',
        className,
      )}
    >
      {open || leaving ? (
        <>
          <div className={cn('flex shrink-0 items-start justify-between gap-3 px-5 pt-5 pb-4 sm:px-6 sm:pt-6', mobileFullScreen && 'max-sm:pt-[calc(1.25rem+env(safe-area-inset-top))]')}>
            <div className="min-w-0">
              <h2 ref={titleRef} id={titleId} tabIndex={-1} data-brand-theme="default" className="font-display text-2xl leading-[1.1] outline-none">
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
              className="press-sm -mt-[9px] -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink disabled:opacity-45"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div
            // A focused field scrolls into view inside the body: iOS does not shrink dvh for the keyboard.
            onFocus={(e) => {
              const t = e.target;
              if (t instanceof HTMLElement && t.matches('input, textarea, select, [contenteditable="true"]')) t.scrollIntoView({ block: 'nearest' });
            }}
            className={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pb-8 sm:px-6 sm:pb-8', bodyClassName)}
          >
            {children}
          </div>
          {footer ? (
            <div className="shrink-0 border-t border-line bg-surface px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:px-6">{footer}</div>
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}

/**
 * For a dialog whose form state lives in a child component (a per-person editor, say): pass `slot` as the dialog's `footer`, hand
 * `el` to the child and render its buttons with `createPortal(buttons, el)`. The buttons stay in the child's React tree (same state,
 * same handlers) while sitting in the dialog's pinned footer; a submit button then needs `form={formId}`.
 */
export function useFooterSlot() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  return { slot: <div ref={setEl} />, el };
}

/** The buttons of a `FloatingDialog` footer: one row at every size, sharing the width on a phone, right-aligned from `sm`. List Cancel first, the main action last: words too long for one row put the main action on top. */
export function DialogActions({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap-reverse gap-2 sm:flex-nowrap sm:justify-end [&>*]:max-sm:grow', className)}>{children}</div>;
}
