'use client';

import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Bottom sheet on phones and tablets, centred card from 1024px. A native modal <dialog>: focus stays inside, Escape closes it
 * and focus returns to the control that opened it. The first text field is focused on open.
 */
export function Sheet({
  open,
  onClose,
  title,
  note,
  children,
  focusField = true,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: string;
  children: React.ReactNode;
  /** false when typing is not the main job, so a phone does not open its keyboard over the sheet. */
  focusField?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();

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
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // a tap on the backdrop
      }}
      className={cn('fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-[20px] border border-line bg-surface p-0 text-left text-ink shadow-float backdrop:bg-scrim/55 lg:inset-0 lg:m-auto lg:h-fit lg:w-[26rem] lg:rounded-[20px]', className)}
    >
      {open ? (
        <div className="flex flex-col gap-4 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="font-display text-xl font-bold tracking-[-0.02em]">
                {title}
              </h2>
              {note ? (
                <p id={noteId} className="mt-1 text-sm font-normal text-muted">
                  {note}
                </p>
              ) : null}
            </div>
            <button type="button" aria-label="Close" onClick={onClose} className="press -mt-1 -mr-1 flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
