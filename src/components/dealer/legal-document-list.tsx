import Link from 'next/link';
import { LEGAL_DOCUMENTS, legalPath, type LegalSlug } from '@/lib/dealer/legal-documents';
import { cn } from '@/lib/utils';

/**
 * The three full documents, one row each. `onOpen` (the consent screen) reads them in place, so nothing on that screen is
 * lost; without it each row opens the document's own page, with `from` naming the way back.
 */
export function LegalDocumentList({ onOpen, from, className }: { onOpen?: (slug: LegalSlug) => void; from?: 'terms' | 'account'; className?: string }) {
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {LEGAL_DOCUMENTS.map((doc) => (
        <li key={doc.slug}>
          <Link
            href={legalPath(doc.slug, from)}
            prefetch={false}
            aria-haspopup={onOpen ? 'dialog' : undefined}
            onClick={
              onOpen
                ? (e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    onOpen(doc.slug);
                  }
                : undefined
            }
            className="group flex min-h-14 flex-col justify-center gap-0.5 py-3"
          >
            <span className="text-sm leading-snug font-semibold text-ink underline decoration-line-strong underline-offset-4 group-hover:decoration-ink">{doc.title}</span>
            <span className="text-[13px] text-muted tabular-nums">
              {doc.sections.length} Sections · Read full document <span aria-hidden>→</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
