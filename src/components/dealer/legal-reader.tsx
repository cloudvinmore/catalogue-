'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { LegalContents } from '@/components/dealer/legal-contents';
import { LegalDocumentBody, LegalTabs, legalSectionId } from '@/components/dealer/legal-document-view';
import { legalDocument, type LegalSlug } from '@/lib/dealer/legal-documents';

/**
 * A full document over the consent screen: full screen on a phone, a slide-over from 1024px. A native modal <dialog>, so
 * nothing underneath unmounts (the tick and the step survive), and Escape, the close button or Android's back closes it.
 */
export function LegalReader({ slug, onSelect, onClose, returnLabel }: { slug: LegalSlug | null; onSelect: (slug: LegalSlug) => void; onClose: () => void; returnLabel: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Kept while the dialog closes, so it does not leave empty.
  const [shown, setShown] = useState<LegalSlug>('terms');
  if (slug && slug !== shown) setShown(slug);
  const doc = legalDocument(slug ?? shown)!;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (slug && !dialog.open) dialog.showModal();
    else if (!slug && dialog.open) dialog.close();
    scroller.current?.scrollTo({ top: 0 });
  }, [slug]);

  return (
    <dialog
      ref={ref}
      aria-label={doc.title}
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
      <LegalTabs current={doc.slug} onSelect={onSelect} className="shrink-0 px-3" />
      <div ref={scroller} tabIndex={0} role="region" aria-label="Document text" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:px-8">
        <LegalDocumentBody
          key={doc.slug}
          doc={doc}
          heading="h2"
          idPrefix="reader-"
          contents={<LegalContents variant="menu" items={doc.sections.map((s, i) => ({ id: legalSectionId('reader-', i), title: s.title }))} />}
        />
      </div>
    </dialog>
  );
}
