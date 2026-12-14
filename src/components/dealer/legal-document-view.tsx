import Link from 'next/link';
import { LEGAL_DOCUMENTS, LEGAL_ENTITY, LEGAL_VERSION, legalPath, type LegalDocument, type LegalNotice, type LegalSlug } from '@/lib/dealer/legal-documents';
import { cn } from '@/lib/utils';

/*
 * One legal document set as a printed agreement: masthead, control block, numbered sections and clauses. The same body is
 * used by the full page (/dealer/legal/<slug>) and by the reader over the consent screen.
 */

export const legalSectionId = (prefix: string, index: number) => `${prefix}section-${index + 1}`;

export function LegalDocumentBody({
  doc,
  heading: Title = 'h1',
  idPrefix = '',
  contents,
}: {
  doc: LegalDocument;
  heading?: 'h1' | 'h2';
  idPrefix?: string;
  /** "Jump to section", placed after the control block. */
  contents?: React.ReactNode;
}) {
  return (
    <article className="text-ink">
      <header className="pt-6">
        <p className="micro text-muted">INDFURN · Legal &amp; compliance</p>
        <Title className="mt-3 font-display text-[34px] leading-[1.1] font-semibold text-balance sm:text-[44px]">{doc.title}</Title>
        <dl className="mt-6 border-y border-line-strong">
          {doc.control.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 border-t border-line py-2.5 first:border-t-0 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="text-[13px] leading-6 text-muted">{label}</dt>
              <dd className="text-[13px] leading-6 font-semibold break-words tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </header>

      {contents}

      <div className="mt-6 flex flex-col gap-4">
        {doc.preamble.map((p) => (
          <p key={p} className="max-w-[68ch] text-[15px] leading-[1.75] text-ink-2">
            {p}
          </p>
        ))}
      </div>
      {doc.notice ? <Notice notice={doc.notice} /> : null}

      {doc.sections.map((section, i) => (
        <section key={section.title} aria-labelledby={legalSectionId(idPrefix, i)} className="mt-10 border-t border-line pt-6 print:mt-6 print:pt-4">
          {/* The numeral and its heading never part company on paper. */}
          <div className="print:break-inside-avoid print:break-after-avoid">
            <p className="micro text-muted tabular-nums">Section {String(i + 1).padStart(2, '0')}</p>
            {/* Focusable so "Jump to section" can move the reader there. */}
            <h2 id={legalSectionId(idPrefix, i)} tabIndex={-1} className="mt-2 scroll-mt-24 font-display text-[26px] leading-tight font-semibold text-balance focus:outline-none">
              {section.title}
            </h2>
          </div>
          {section.notice ? <Notice notice={section.notice} /> : null}
          <ol className="mt-4 flex flex-col gap-4">
            {section.clauses.map((clause, j) => (
              <li key={clause.title ?? j} className="grid grid-cols-[2.5rem_minmax(0,1fr)] text-[15px] leading-[1.75] print:break-inside-avoid">
                <span className="font-semibold text-muted tabular-nums">
                  {i + 1}.{j + 1}
                </span>
                <div className="max-w-[68ch] text-ink-2">
                  <p>
                    {clause.title ? <strong className="font-semibold text-ink">{clause.title}. </strong> : null}
                    {clause.text}
                  </p>
                  {clause.items ? (
                    <ol className="mt-2 flex flex-col gap-1.5">
                      {clause.items.map((item, k) => (
                        <li key={item} className="grid grid-cols-[2rem_minmax(0,1fr)]">
                          <span className="tabular-nums">({String.fromCharCode(97 + k)})</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}

      <p className="mt-10 border-t border-line-strong pt-4 text-[13px] text-muted tabular-nums">
        End of document. {doc.documentId}, version {LEGAL_VERSION}, {LEGAL_ENTITY.registeredName}.
      </p>
    </article>
  );
}

function Notice({ notice }: { notice: LegalNotice }) {
  return (
    <div role="note" className="mt-5 border-l-2 border-line-strong bg-tint/60 px-4 py-3 print:break-inside-avoid">
      <p className="text-sm font-bold text-ink">{notice.title}</p>
      <p className="mt-1 max-w-[68ch] text-sm leading-[1.7] text-ink-2">{notice.text}</p>
    </div>
  );
}

/**
 * The switch between the three documents. On a page they are links (replacing history, so Back still returns to where the
 * reader came from); in the reader `onSelect` swaps the document without navigating.
 */
export function LegalTabs({ current, from, onSelect, className }: { current: LegalSlug; from?: string; onSelect?: (slug: LegalSlug) => void; className?: string }) {
  return (
    <nav aria-label="Legal documents" className={cn('grid grid-cols-3 border-b border-line print:hidden', className)}>
      {LEGAL_DOCUMENTS.map((d) => (
        <Link
          key={d.slug}
          href={legalPath(d.slug, from)}
          replace
          aria-current={d.slug === current ? 'page' : undefined}
          onClick={
            onSelect
              ? (e) => {
                  e.preventDefault();
                  onSelect(d.slug);
                }
              : undefined
          }
          className={cn(
            '-mb-px flex min-h-12 items-center justify-center border-b-2 px-1.5 py-2 text-center text-[13px] leading-snug font-semibold text-balance transition-colors',
            d.slug === current ? 'border-primary text-ink' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {d.short}
        </Link>
      ))}
    </nav>
  );
}
