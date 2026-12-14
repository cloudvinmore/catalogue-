'use client';

import { useEffect, useRef } from 'react';
import { ChevronLeft } from 'lucide-react';
import { LegalContents } from '@/components/dealer/legal-contents';
import { AgreementBody, agreementContents } from '@/components/dealer/legal-document-view';
import { PARTNER_AGREEMENT } from '@/lib/dealer/legal-documents';

/**
 * The full agreement over the consent screen: full screen on a phone, a slide-over from 1024px. A native modal <dialog>,
 * so nothing underneath unmounts (the tick and the step survive), and Escape, the close button or Android's back closes it.
 */
export function LegalReader({ open, onClose, returnLabel }: { open: boolean; onClose: () => void; returnLabel: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Always from the top, and only once shown: a hidden box cannot be scrolled.
      scroller.current?.scrollTo({ top: 0 });
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={PARTNER_AGREEMENT.title}
      // Escape and Android's back arrive here. The event is queued, so ignore one that lands after a reopen.
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
      className="sheet-dialog fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col border-0 bg-surface p-0 text-left text-ink open:flex lg:left-auto lg:w-[48rem] lg:border-l lg:border-line lg:shadow-float"
    >
      <div className="shrink-0 border-b border-line px-3 pt-[env(safe-area-inset-top)]">
        <button type="button" onClick={onClose} className="press-sm my-1.5 flex min-h-11 items-center gap-1 rounded-full pr-4 pl-2 text-sm font-semibold text-ink-2 hover:bg-tint hover:text-ink">
          <ChevronLeft className="size-4" strokeWidth={1.75} aria-hidden /> {returnLabel}
        </button>
      </div>
      <div ref={scroller} tabIndex={0} role="region" aria-label="Agreement text" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:px-8">
        <AgreementBody heading="h2" idPrefix="reader-" contents={<LegalContents variant="menu" items={agreementContents('reader-')} />} />
      </div>
    </dialog>
  );
}
