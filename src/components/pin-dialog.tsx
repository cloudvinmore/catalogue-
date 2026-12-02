'use client';

import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

/**
 * Bottom sheet on phones and tablets, centred card from 1024px. A native modal <dialog>: focus stays inside, Escape closes it
 * and focus returns to the control that opened it.
 */
export function PinDialog({ open, onClose, title, note, children }: { open: boolean; onClose: () => void; title: string; note: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const noteId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector('input')?.focus(); // showModal would otherwise pick the Close button
    }
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={noteId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // a tap on the backdrop
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none overscroll-contain rounded-t-[20px] border border-line bg-surface p-0 text-ink shadow-float backdrop:bg-scrim/55 lg:inset-0 lg:m-auto lg:h-fit lg:w-[24rem] lg:rounded-[20px]"
    >
      {open ? (
        <div className="flex flex-col gap-4 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={titleId} className="font-display text-xl font-bold tracking-[-0.02em]">
                {title}
              </h2>
              <p id={noteId} className="mt-1 text-sm text-muted">
                {note}
              </p>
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

/** Four digits, masked (the customer may be looking). */
export function PinField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        {label}
      </label>
      <input
        id={id}
        name="pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
        className="h-12 w-full rounded-xl border border-field bg-paper text-center text-xl font-semibold tracking-[0.6em] text-ink tabular-nums focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none"
      />
    </div>
  );
}
